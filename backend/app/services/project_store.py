"""Durable project persistence via Supabase PostgREST + RLS and owner verification.

All queries run under the verified caller's JWT so PostgreSQL Row Level Security
enforces `auth.uid() = owner_id` alongside explicit server-side ownership checks.
Zero Gemini calls are performed in any storage or migration operation.
"""

from __future__ import annotations

import copy
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import json
import math
import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple, Union
import uuid

import httpx

from app.core.config import Settings, get_settings
from app.intelligence.readiness import compute_readiness_assessment
from app.schemas.analysis import (
    DecisionResolutionSummary,
    ReadinessClassification,
    TokenUsageMetadata,
)
from app.schemas.feedback import (
    ComparisonReviewLinkSummary,
    FeedbackAnalyzeResponse,
    FeedbackBatchDetailResponse,
    FeedbackBatchListResponse,
    FeedbackBatchSummary,
    FeedbackProposalListResponse,
    FeedbackProposalRecord,
    FeedbackProposalTriageRequest,
    RevisionCompareResponse,
    RevisionReviewMetadata,
    SourceFeedbackResponseRecord,
    VerifiedFeedbackProposalDraft,
)
from app.schemas.projects import (
    BaselineProjectMetadata,
    CloudProjectRecord,
    CloudProjectSummary,
    PersistedProjectStatePayload,
    ProjectCreateOrUpdateRequest,
    ProjectMigrationItemResult,
    ProjectMigrationResponse,
    ProjectRevisionListResponse,
    ProjectRevisionMutationResponse,
    ProjectRevisionRecord,
    ProjectRevisionSummary,
    UserProfileResponse,
)
from app.schemas.reviews import (
    ClientReviewResponseItem,
    ClientReviewSnapshotPayload,
    CreateReviewLinkRequest,
    CreateReviewLinkResponse,
    OwnerReviewLinkRecord,
    ProjectReviewLinksListResponse,
    PublicClientReviewResponseItem,
    PublicReviewInspectResponse,
    PublicReviewSubmitRequest,
    PublicReviewSubmitResponse,
    ReviewLinkEffectiveStatus,
    ReviewLinkPreviewResponse,
)
from app.services.auth import AuthenticatedUser
from app.services.review_links import (
    build_allowlisted_review_snapshot,
    generate_review_token,
)


class ProjectStoreUnavailableError(Exception):
    """Raised when cloud database storage is unconfigured or unreachable."""


class FeatureMigrationPendingError(Exception):
    """Raised when required database tables, columns, or RPC signatures are missing."""

    def __init__(
        self,
        message: str = "Required database migrations are pending or schema cache is stale.",
        *,
        code: str = "FEATURE_MIGRATION_PENDING",
        diagnostic_code: str = "FEATURE_MIGRATION_PENDING",
    ) -> None:
        super().__init__(message)
        self.code = code
        self.diagnostic_code = diagnostic_code


DEFAULT_FULL_SCHEMA_CAPABILITIES: Dict[str, Any] = {
    "capability_version": 1,
    "probe_available": True,
    "diagnostic_code": "OK",
    "migration_007_revisions": True,
    "migration_008_project_invariants": True,
    "migration_009_feedback_tables": True,
    "migration_010_feedback_lineage": True,
    "migration_011_draft_baselines": True,
    "rpcs_single_canonical_overload": True,
    "grants_and_rls_enforced": True,
    "revisions_ready": True,
    "revision_compare_ready": True,
    "feedback_analysis_ready": True,
    "feedback_draft_ready": True,
    "all_capabilities_ready": True,
    "stages": {
        "migration_007_revisions": True,
        "migration_008_project_invariants": True,
        "migration_009_feedback_tables": True,
        "migration_010_feedback_lineage": True,
        "migration_011_draft_baselines": True,
        "rpcs_single_canonical_overload": True,
        "grants_and_rls_enforced": True,
        "revisions_ready": True,
        "revision_compare_ready": True,
        "feedback_analysis_ready": True,
        "feedback_draft_ready": True,
        "all_capabilities_ready": True,
    },
}


def build_schema_capability_report(
    raw: Optional[Dict[str, Any]] = None,
    *,
    probe_available: bool,
    diagnostic_code: str = "FEATURE_MIGRATION_PENDING",
) -> Dict[str, Any]:
    """Normalize schema capability booleans with fail-closed defaults."""
    stage_keys = (
        "migration_007_revisions",
        "migration_008_project_invariants",
        "migration_009_feedback_tables",
        "migration_010_feedback_lineage",
        "migration_011_draft_baselines",
        "rpcs_single_canonical_overload",
        "grants_and_rls_enforced",
        "revisions_ready",
        "revision_compare_ready",
        "feedback_analysis_ready",
        "feedback_draft_ready",
        "all_capabilities_ready",
    )
    if not probe_available or not isinstance(raw, dict):
        stages = {k: False for k in stage_keys}
        return {
            "capability_version": 0,
            "probe_available": False,
            "diagnostic_code": diagnostic_code,
            **stages,
            "stages": dict(stages),
        }

    stages = {k: (raw.get(k) is True) for k in stage_keys}
    all_ok = stages["all_capabilities_ready"]
    resolved_diag = diagnostic_code
    if all_ok:
        resolved_diag = "OK"
    elif not stages["rpcs_single_canonical_overload"]:
        resolved_diag = "RPC_OVERLOAD_CONFLICT"
    elif not stages["grants_and_rls_enforced"]:
        resolved_diag = "GRANTS_OR_RLS_INCOMPLETE"
    elif not stages["migration_007_revisions"]:
        resolved_diag = "MIGRATION_007_PENDING"
    elif not stages["migration_008_project_invariants"]:
        resolved_diag = "MIGRATION_008_PENDING"
    elif not stages["migration_009_feedback_tables"]:
        resolved_diag = "MIGRATION_009_PENDING"
    elif not stages["migration_010_feedback_lineage"]:
        resolved_diag = "MIGRATION_010_PENDING"
    elif not stages["migration_011_draft_baselines"]:
        resolved_diag = "MIGRATION_011_PENDING"
    else:
        resolved_diag = "FEATURE_MIGRATION_PENDING"

    return {
        "capability_version": int(raw.get("capability_version") or 1),
        "probe_available": True,
        "diagnostic_code": resolved_diag,
        **stages,
        "stages": dict(stages),
    }


_CAPABILITY_CACHE_LOCK = threading.Lock()
_CAPABILITY_CACHE: Dict[tuple[str, str, int], tuple[float, Dict[str, Any]]] = {}


def _detect_missing_schema_error(resp: httpx.Response) -> bool:
    """Detect PostgREST / PostgreSQL missing table, column, or RPC overload errors."""
    if resp.status_code == 404:
        return True
    try:
        body = resp.json()
    except Exception:
        body = None
    if isinstance(body, dict):
        pg_code = str(body.get("code") or "").strip().upper()
        if pg_code in {"PGRST202", "PGRST204", "PGRST205", "42P01", "42703", "42883"}:
            return True
        msg = str(body.get("message") or "").lower()
        if (
            "could not find the function" in msg
            or "in the schema cache" in msg
            or "does not exist" in msg
        ):
            return True
    return False


class ProjectNotFoundError(Exception):
    """Raised when a requested project does not exist."""


class ProjectForbiddenError(Exception):
    """Raised when a user attempts to access or modify another owner's project."""


class ProjectVersionConflictError(Exception):
    """Raised on optimistic concurrency version mismatch."""

    def __init__(
        self,
        message: str,
        *,
        server_project: Optional[CloudProjectRecord] = None,
        code: str = "VERSION_CONFLICT",
    ) -> None:
        super().__init__(message)
        self.server_project = server_project
        self.code = code


class RevisionNotFoundError(Exception):
    """Raised when a requested project revision does not exist."""


class RevisionConflictError(ProjectVersionConflictError):
    """Raised on stale draft base, open-draft collision, or revision concurrency mismatch."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "STALE_DRAFT",
        server_project: Optional[CloudProjectRecord] = None,
    ) -> None:
        super().__init__(message, server_project=server_project, code=code)


class RevisionValidationError(Exception):
    """Raised when a revision transition or invariant request is invalid."""

    def __init__(self, message: str, *, code: str = "INVALID_REVISION_STATE") -> None:
        super().__init__(message)
        self.code = code


class ReviewNotFoundError(Exception):
    """Raised when an owner-managed review link or response does not exist."""


class ReviewUnavailableError(Exception):
    """Raised on invalid, expired, or revoked public review links (anti-enumeration)."""


class ReviewValidationError(Exception):
    """Raised on invalid client review submission inputs."""

    def __init__(self, message: str, *, code: str = "INVALID_REVIEW_INPUT") -> None:
        super().__init__(message)
        self.code = code


class ReviewIdempotencyConflictError(Exception):
    """Raised when a submission_key is replayed with altered payload contents."""

    def __init__(self, message: str, *, code: str = "IDEMPOTENCY_KEY_MISMATCH") -> None:
        super().__init__(message)
        self.code = code


class FeedbackNotFoundError(Exception):
    """Raised when a feedback analysis batch or proposal is missing."""


class FeedbackValidationError(Exception):
    """Raised when feedback selection or proposal triage input violates provenance rules."""

    def __init__(self, message: str, *, code: str = "INVALID_FEEDBACK_REQUEST") -> None:
        super().__init__(message)
        self.code = code


def _parse_iso_utc(raw: Any) -> datetime:
    text = str(raw or "").strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _compute_effective_status(row: Dict[str, Any]) -> ReviewLinkEffectiveStatus:
    if row.get("revoked_at"):
        return "revoked"
    try:
        if _parse_iso_utc(row.get("expires_at")) <= datetime.now(timezone.utc):
            return "expired"
    except Exception:
        return "expired"
    status_val = str(row.get("status") or "pending")
    if status_val in ("pending", "approved", "changes_requested", "commented"):
        return status_val  # type: ignore[return-value]
    return "pending"


def _row_to_owner_response(row: Dict[str, Any]) -> ClientReviewResponseItem:
    return ClientReviewResponseItem(
        id=str(row["id"]),
        review_link_id=str(row["review_link_id"]),
        snapshot_hash=str(row["snapshot_hash"]),
        response_type=row["response_type"],
        client_display_name=str(row.get("client_display_name") or ""),
        comment=str(row.get("comment") or ""),
        target_item_type=row.get("target_item_type") or "overall",
        target_item_id=row.get("target_item_id"),
        applied_to_ledger=bool(row.get("applied_to_ledger", False)),
        applied_at=str(row["applied_at"]) if row.get("applied_at") else None,
        created_at=str(row.get("created_at") or _utc_now_iso()),
    )


def _row_to_owner_review_record(
    row: Dict[str, Any],
    *,
    current_project_version: int,
    responses: List[ClientReviewResponseItem],
) -> OwnerReviewLinkRecord:
    snapshot_version = int(row.get("snapshot_version") or 1)
    return OwnerReviewLinkRecord(
        id=str(row["id"]),
        project_id=str(row["project_id"]),
        snapshot_version=snapshot_version,
        snapshot_hash=str(row["snapshot_hash"]),
        snapshot_is_latest=(snapshot_version == current_project_version),
        status=row.get("status") or "pending",
        effective_status=_compute_effective_status(row),
        expires_at=str(row["expires_at"]),
        revoked_at=str(row["revoked_at"]) if row.get("revoked_at") else None,
        replaced_by_id=str(row["replaced_by_id"]) if row.get("replaced_by_id") else None,
        latest_response_at=(
            str(row["latest_response_at"]) if row.get("latest_response_at") else None
        ),
        created_at=str(row.get("created_at") or _utc_now_iso()),
        updated_at=str(row.get("updated_at") or _utc_now_iso()),
        snapshot_payload=ClientReviewSnapshotPayload.model_validate(
            row["snapshot_payload"]
        ),
        responses=responses,
    )


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _derive_metadata(state: PersistedProjectStatePayload, explicit_name: Optional[str]) -> Dict[str, Any]:
    """Compute indexed relational summary metadata directly from validated state."""
    analysis = state.analysis
    project_name = (
        (explicit_name or "").strip()
        or (state.projectTitle or "").strip()
        or analysis.project_type.strip()
        or "Untitled Scoping Project"
    )[:200]
    snippet = analysis.original_request.strip()[:72]

    decisions = []
    for raw in state.decisionLedger:
        try:
            decisions.append(
                DecisionResolutionSummary(
                    id=str(raw.get("id") or "DEC"),
                    title=str(raw.get("title") or "Decision"),
                    status=raw.get("status") or "Unresolved",
                    client_response=str(raw.get("clientResponse") or ""),
                    decision_summary=str(raw.get("decisionSummary") or ""),
                    category=str(raw.get("category") or "Scope"),
                    impact=raw.get("impact") or "MEDIUM",
                    linked_missing_decision_id=raw.get("linkedMissingDecisionId"),
                    linked_question_id=raw.get("linkedQuestionId"),
                    linked_contradiction_id=raw.get("linkedContradictionId"),
                    linked_requirement_ids=list(raw.get("linkedRequirementIds") or []),
                )
            )
        except Exception:
            # Guard malformed local ledger entries safely without raising 500
            continue

    readiness = compute_readiness_assessment(
        requirements=analysis.requirements,
        vague_terms=analysis.vague_terms,
        contradictions=analysis.contradictions,
        dependencies=analysis.dependencies,
        checklist=state.checklist or analysis.deliverables_checklist,
        decisions=decisions,
        brief=state.editableBrief or analysis.generated_brief,
    )

    return {
        "project_name": project_name,
        "project_type": analysis.project_type,
        "snippet": snippet,
        "readiness_score": readiness.overall_score,
        "readiness_classification": readiness.classification,
        "unresolved_decisions": readiness.unresolved_decisions_count,
        "total_decisions": len(state.decisionLedger),
    }


_SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")

_PG_JSON_ESCAPES: Dict[str, str] = {
    '"': '\\"',
    "\\": "\\\\",
    "\b": "\\b",
    "\f": "\\f",
    "\n": "\\n",
    "\r": "\\r",
    "\t": "\\t",
}


def _escape_pg_json_string(value: str) -> str:
    """Escape a JSON string identically to PostgreSQL `escape_json` / `jsonb::text`."""
    out: List[str] = ['"']
    for ch in value:
        mapped = _PG_JSON_ESCAPES.get(ch)
        if mapped is not None:
            out.append(mapped)
        elif ord(ch) < 0x20:
            out.append(f"\\u{ord(ch):04x}")
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def _format_pg_jsonb_number(value: Union[int, float, Decimal]) -> str:
    """Format a JSON number identically to PostgreSQL `numeric_out` / `jsonb::text`."""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("Non-finite float values are invalid in canonical JSONB.")
        dec = Decimal(str(value))
    elif isinstance(value, Decimal):
        if not value.is_finite():
            raise ValueError("Non-finite Decimal values are invalid in canonical JSONB.")
        dec = value
    else:
        raise TypeError(f"Unsupported canonical numeric type: {type(value)!r}")

    # Normalize negative zero (-0 / -0.0) while preserving decimal scale
    normalized = +dec if dec == 0 else dec
    rendered = str(normalized)
    if "e" in rendered.lower():
        rendered = format(normalized, "f")
    return rendered


def _pg_jsonb_key_sort_key(item: Tuple[str, Any]) -> Tuple[int, bytes]:
    """Match PostgreSQL JSONB object key ordering: UTF-8 byte length ASC, then UTF-8 bytes ASC."""
    encoded_key = str(item[0]).encode("utf-8")
    return (len(encoded_key), encoded_key)


def _serialize_pg_jsonb_canonical(value: Any) -> str:
    """Serialize Python JSON data identically to PostgreSQL `jsonb::text`.

    Both Python and PostgreSQL `public.compute_project_state_hash` produce the same
    canonical UTF-8 byte stream: UTF-8 length-first key order, `": "` and `", "` separators,
    preserved array order, raw UTF-8 strings with PostgreSQL control-char escaping, and
    exact PostgreSQL numeric formatting.
    """
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float, Decimal)):
        return _format_pg_jsonb_number(value)
    if isinstance(value, str):
        return _escape_pg_json_string(value)
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(_serialize_pg_jsonb_canonical(item) for item in value) + "]"
    if isinstance(value, dict):
        items = sorted(value.items(), key=_pg_jsonb_key_sort_key)
        return (
            "{"
            + ", ".join(
                f"{_escape_pg_json_string(str(key))}: {_serialize_pg_jsonb_canonical(val)}"
                for key, val in items
            )
            + "}"
        )
    raise TypeError(f"Unsupported type for canonical JSONB hashing: {type(value)!r}")


def _compute_canonical_state_hash(
    schema_version: int, state: Dict[str, Any]
) -> str:
    """Compute canonical SHA-256 hex digest matching PostgreSQL `public.compute_project_state_hash`."""
    envelope = {
        "hash_format_version": 1,
        "schema_version": int(schema_version),
        "state": state if state is not None else {},
    }
    encoded = _serialize_pg_jsonb_canonical(envelope).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _parse_json_with_exact_numbers(resp: httpx.Response) -> Tuple[Any, Any]:
    """Decode PostgREST JSON alongside a numeric-exact copy preserving decimal scale (`parse_float=Decimal`)."""
    standard = resp.json()
    raw_bytes = getattr(resp, "content", None)
    if isinstance(raw_bytes, (bytes, bytearray)) and raw_bytes:
        try:
            exact = json.loads(raw_bytes.decode("utf-8"), parse_float=Decimal)
            return standard, exact
        except Exception:
            pass
    return standard, standard


def _parse_rpc_error_detail(resp: httpx.Response) -> tuple[str, str]:
    """Extract safe BRIEFREADY_<CODE> prefix and message without leaking SQL details."""
    try:
        body = resp.json()
    except Exception:
        return "", ""
    if not isinstance(body, dict):
        return "", ""
    raw_msg = str(body.get("message") or "")
    for prefix in (
        "BRIEFREADY_VERSION_CONFLICT",
        "BRIEFREADY_STALE_DRAFT",
        "BRIEFREADY_OPEN_DRAFT_EXISTS",
        "BRIEFREADY_NOT_FOUND",
        "BRIEFREADY_FORBIDDEN",
        "BRIEFREADY_INVALID_STATE",
        "PROJECT_METADATA_CONFLICT",
        "PROJECT_SCHEMA_UNSUPPORTED",
        "PROJECT_COLUMN_IMMUTABLE",
        "PROJECT_VERSION_TAMPERED",
    ):
        if raw_msg.startswith(prefix):
            clean = raw_msg.split(":", 1)[1].strip() if ":" in raw_msg else raw_msg
            return prefix, clean
    return str(body.get("code") or ""), raw_msg


def _row_to_revision_summary(row: Dict[str, Any]) -> ProjectRevisionSummary:
    return ProjectRevisionSummary(
        id=str(row["id"]),
        project_id=str(row["project_id"]),
        owner_id=str(row["owner_id"]),
        revision_number=int(row["revision_number"]),
        revision_kind=row["revision_kind"],
        status=row["status"],
        label=str(row.get("label") or ""),
        snapshot_project_name=(
            str(row["snapshot_project_name"])
            if row.get("snapshot_project_name")
            else None
        ),
        snapshot_project_type=str(row.get("snapshot_project_type") or ""),
        snapshot_snippet=str(row.get("snapshot_snippet") or ""),
        snapshot_readiness_score=int(row.get("snapshot_readiness_score") or 0),
        snapshot_readiness_classification=(
            row.get("snapshot_readiness_classification") or "Not Ready"  # type: ignore[arg-type]
        ),
        snapshot_unresolved_decisions=int(row.get("snapshot_unresolved_decisions") or 0),
        snapshot_total_decisions=int(row.get("snapshot_total_decisions") or 0),
        parent_revision_id=(
            str(row["parent_revision_id"]) if row.get("parent_revision_id") else None
        ),
        restored_from_revision_id=(
            str(row["restored_from_revision_id"])
            if row.get("restored_from_revision_id")
            else None
        ),
        base_project_version=int(row["base_project_version"]),
        base_state_hash=str(row["base_state_hash"]),
        snapshot_schema_version=int(row.get("snapshot_schema_version") or 1),
        snapshot_hash=str(row["snapshot_hash"]),
        created_at=str(row.get("created_at") or _utc_now_iso()),
        approved_at=str(row["approved_at"]) if row.get("approved_at") else None,
        approved_by=str(row["approved_by"]) if row.get("approved_by") else None,
        discarded_at=str(row["discarded_at"]) if row.get("discarded_at") else None,
        discarded_by=str(row["discarded_by"]) if row.get("discarded_by") else None,
    )


def _row_to_revision_record(
    row: Dict[str, Any],
    *,
    raw_row: Optional[Dict[str, Any]] = None,
) -> ProjectRevisionRecord:
    summary = _row_to_revision_summary(row)
    state_obj = PersistedProjectStatePayload.model_validate(row["snapshot_state"])
    raw_base_state = row.get("base_snapshot_state")
    base_state_obj = (
        PersistedProjectStatePayload.model_validate(raw_base_state)
        if isinstance(raw_base_state, dict)
        else None
    )
    raw_meta = row.get("base_project_metadata")
    base_meta_obj = (
        BaselineProjectMetadata.model_validate(raw_meta)
        if isinstance(raw_meta, dict)
        else None
    )
    raw_review_meta = row.get("review_metadata")
    review_meta_dict = raw_review_meta if isinstance(raw_review_meta, dict) else {}
    raw_base_schema = row.get("base_snapshot_schema_version")
    record = ProjectRevisionRecord(
        **summary.model_dump(),
        snapshot_state=state_obj,
        base_snapshot_schema_version=(
            int(raw_base_schema) if raw_base_schema is not None else None
        ),
        base_snapshot_state=base_state_obj,
        base_project_metadata=base_meta_obj,
        review_metadata=review_meta_dict,
    )
    exact_source = raw_row if isinstance(raw_row, dict) else row
    exact_snapshot = exact_source.get("snapshot_state")
    exact_base_snapshot = exact_source.get("base_snapshot_state")
    record._raw_snapshot_state = (
        exact_snapshot if isinstance(exact_snapshot, dict) else None
    )
    record._raw_base_snapshot_state = (
        exact_base_snapshot if isinstance(exact_base_snapshot, dict) else None
    )
    return record


def _baseline_meta_from_project_dict(
    project: Dict[str, Any], *, state_hash: str
) -> Dict[str, Any]:
    return {
        "project_name": str(project["project_name"]),
        "project_type": str(project.get("project_type") or ""),
        "snippet": str(project.get("snippet") or ""),
        "version": int(project["version"]),
        "state_hash": state_hash,
        "current_revision_id": (
            str(project["current_revision_id"])
            if project.get("current_revision_id")
            else None
        ),
        "readiness_score": int(project.get("readiness_score") or 0),
        "readiness_classification": str(
            project.get("readiness_classification") or "Not Ready"
        ),
        "unresolved_decisions": int(project.get("unresolved_decisions") or 0),
        "total_decisions": int(project.get("total_decisions") or 0),
        "is_example": bool(project.get("is_example", False)),
        "schema_version": int(project.get("schema_version") or 1),
    }


def _build_revision_compare_response(
    *,
    project: CloudProjectRecord,
    revision: ProjectRevisionRecord,
    parent_revision: Optional[ProjectRevisionRecord],
    lineage_proposal_ids: List[str],
    proposals_by_id: Dict[str, FeedbackProposalRecord],
    responses_by_id: Dict[str, SourceFeedbackResponseRecord],
    review_links_by_id: Dict[str, ComparisonReviewLinkSummary],
) -> RevisionCompareResponse:
    baseline_available = False
    baseline_exact = False
    baseline_source: str = "unavailable"
    baseline_unavailable_reason: Optional[str] = None
    baseline_state: Optional[PersistedProjectStatePayload] = None
    baseline_meta: Optional[BaselineProjectMetadata] = None

    base_hash_valid = bool(_SHA256_HEX_RE.match(revision.base_state_hash or ""))

    if not base_hash_valid:
        baseline_unavailable_reason = (
            "Revision base_state_hash is missing or malformed."
        )
    elif revision.base_snapshot_state is not None:
        base_schema = int(revision.base_snapshot_schema_version or 1)
        raw_base_for_hash = (
            revision._raw_base_snapshot_state
            if isinstance(revision._raw_base_snapshot_state, dict)
            else revision.base_snapshot_state.model_dump(mode="json")
        )
        try:
            computed_base_hash = _compute_canonical_state_hash(
                base_schema, raw_base_for_hash
            )
        except (TypeError, ValueError):
            computed_base_hash = ""
        if computed_base_hash == revision.base_state_hash:
            baseline_available = True
            baseline_exact = True
            baseline_source = "revision_baseline"
            baseline_state = revision.base_snapshot_state
            baseline_meta = revision.base_project_metadata or BaselineProjectMetadata(
                project_name=revision.snapshot_project_name or project.project_name,
                project_type=revision.snapshot_project_type,
                snippet=revision.snapshot_snippet,
                version=revision.base_project_version,
                state_hash=revision.base_state_hash,
                current_revision_id=revision.parent_revision_id,
                readiness_score=0,
                readiness_classification="Not Ready",
                unresolved_decisions=0,
                total_decisions=0,
                is_example=project.is_example,
                schema_version=base_schema,
            )
        else:
            baseline_unavailable_reason = (
                "Stored baseline snapshot failed canonical hash verification against base_state_hash."
            )
    elif parent_revision is not None:
        raw_parent_for_hash = (
            parent_revision._raw_snapshot_state
            if isinstance(parent_revision._raw_snapshot_state, dict)
            else parent_revision.snapshot_state.model_dump(mode="json")
        )
        try:
            parent_hash = _compute_canonical_state_hash(
                int(parent_revision.snapshot_schema_version),
                raw_parent_for_hash,
            )
        except (TypeError, ValueError):
            parent_hash = ""
        if parent_hash == revision.base_state_hash:
            baseline_available = True
            baseline_exact = True
            baseline_source = "parent_revision_hash_match"
            baseline_state = parent_revision.snapshot_state
            baseline_meta = BaselineProjectMetadata(
                project_name=parent_revision.snapshot_project_name or project.project_name,
                project_type=parent_revision.snapshot_project_type,
                snippet=parent_revision.snapshot_snippet,
                version=revision.base_project_version,
                state_hash=parent_hash,
                current_revision_id=parent_revision.id,
                readiness_score=parent_revision.snapshot_readiness_score,
                readiness_classification=parent_revision.snapshot_readiness_classification,
                unresolved_decisions=parent_revision.snapshot_unresolved_decisions,
                total_decisions=parent_revision.snapshot_total_decisions,
                is_example=project.is_example,
                schema_version=int(parent_revision.snapshot_schema_version),
            )
        else:
            baseline_unavailable_reason = (
                "This legacy revision was created before exact baseline snapshot capture, "
                "and intermediate manual edits prevent exact hash reconstruction from its parent revision."
            )
    else:
        baseline_unavailable_reason = (
            "No prior baseline snapshot exists for this initial or legacy revision."
        )

    review_meta = RevisionReviewMetadata.model_validate(revision.review_metadata or {})
    deduped_lineage = list(dict.fromkeys(lineage_proposal_ids))
    meta_applied = list(dict.fromkeys(review_meta.applied_proposal_ids or []))
    lineage_mismatch_warning: Optional[str] = None
    if revision.revision_kind == "feedback_rerun" and meta_applied and set(meta_applied) != set(deduped_lineage):
        lineage_mismatch_warning = (
            "Stored review metadata applied_proposal_ids differed from authoritative "
            "project_revision_feedback_links; relational lineage rows are treated as authoritative."
        )
    # Sync review_metadata.applied_proposal_ids cleanly to authoritative relational lineage
    effective_applied_ids = deduped_lineage if deduped_lineage else meta_applied
    if deduped_lineage:
        review_meta = review_meta.model_copy(
            update={"applied_proposal_ids": deduped_lineage}
        )

    applied_proposals: List[FeedbackProposalRecord] = []
    for pid in effective_applied_ids:
        prop = proposals_by_id.get(pid)
        if prop is not None:
            applied_proposals.append(prop)

    skipped_proposals: List[FeedbackProposalRecord] = []
    seen_skipped_ids: set[str] = set()
    for sp in review_meta.skipped_proposals:
        if sp.proposal_id in seen_skipped_ids or sp.proposal_id in effective_applied_ids:
            continue
        seen_skipped_ids.add(sp.proposal_id)
        prop = proposals_by_id.get(sp.proposal_id)
        if prop is not None:
            skipped_proposals.append(prop)

    referenced_responses: List[SourceFeedbackResponseRecord] = []
    seen_resp_ids: set[str] = set()
    referenced_links: List[ComparisonReviewLinkSummary] = []
    seen_link_ids: set[str] = set()

    for prop in [*applied_proposals, *skipped_proposals]:
        resp_rec = responses_by_id.get(prop.source_response_id)
        if resp_rec is not None and resp_rec.id not in seen_resp_ids:
            seen_resp_ids.add(resp_rec.id)
            referenced_responses.append(resp_rec)
        link_rec = review_links_by_id.get(prop.source_review_link_id)
        if link_rec is not None and link_rec.id not in seen_link_ids:
            seen_link_ids.add(link_rec.id)
            referenced_links.append(link_rec)

    is_stale_draft = False
    stale_reasons: List[str] = []
    if revision.status == "draft":
        if project.version != revision.base_project_version:
            is_stale_draft = True
            stale_reasons.append(
                f"Project working version advanced from v{revision.base_project_version} to v{project.version} after this draft was generated."
            )
        if (project.state_hash or "") != revision.base_state_hash:
            is_stale_draft = True
            stale_reasons.append(
                "Current saved project state hash no longer matches the baseline state captured for this draft."
            )
        if (
            revision.parent_revision_id
            and project.current_revision_id
            and project.current_revision_id != revision.parent_revision_id
        ):
            is_stale_draft = True
            stale_reasons.append(
                "An approved revision was promoted or restored after this draft was generated."
            )

    return RevisionCompareResponse(
        project_id=project.id,
        current_revision_id=project.current_revision_id,
        current_project_version=project.version,
        current_state_hash=project.state_hash,
        revision=revision,
        baseline_available=baseline_available,
        baseline_exact=baseline_exact,
        baseline_source=baseline_source,  # type: ignore[arg-type]
        baseline_unavailable_reason=baseline_unavailable_reason,
        baseline_state=baseline_state,
        baseline_project_metadata=baseline_meta,
        review_metadata=review_meta,
        applied_lineage_proposal_ids=effective_applied_ids,
        applied_proposals=applied_proposals,
        skipped_proposals=skipped_proposals,
        source_responses=referenced_responses,
        review_links=referenced_links,
        is_stale_draft=is_stale_draft,
        stale_reasons=stale_reasons,
        lineage_mismatch_warning=lineage_mismatch_warning,
    )


def _row_to_feedback_proposal(
    row: Dict[str, Any],
    *,
    responses_by_id: Optional[Dict[str, Dict[str, Any]]] = None,
    incorporated_by_proposal: Optional[Dict[str, str]] = None,
) -> FeedbackProposalRecord:
    source_id = str(row["source_response_id"])
    src = (responses_by_id or {}).get(source_id) or {}
    return FeedbackProposalRecord(
        id=str(row["id"]),
        project_id=str(row["project_id"]),
        owner_id=str(row["owner_id"]),
        batch_id=str(row["batch_id"]),
        source_response_id=source_id,
        source_review_link_id=str(row["source_review_link_id"]),
        source_snapshot_hash=str(row["source_snapshot_hash"]),
        verbatim_quote=str(row.get("verbatim_quote") or ""),
        quote_verified=bool(row.get("quote_verified", False)),
        verification_failure_reason=str(row.get("verification_failure_reason") or ""),
        proposal_type=row["proposal_type"],
        target_entity_id=(
            str(row["target_entity_id"]) if row.get("target_entity_id") else None
        ),
        proposed_title=str(row["proposed_title"]),
        proposed_description=str(row.get("proposed_description") or ""),
        rationale=str(row.get("rationale") or ""),
        impact_summary=str(row.get("impact_summary") or ""),
        owner_status=row.get("owner_status") or "pending",
        owner_edited_title=(
            str(row["owner_edited_title"]) if row.get("owner_edited_title") else None
        ),
        owner_edited_description=(
            str(row["owner_edited_description"])
            if row.get("owner_edited_description") is not None
            else None
        ),
        owner_confirmation_note=str(row.get("owner_confirmation_note") or ""),
        linked_decision_id=(
            str(row["linked_decision_id"]) if row.get("linked_decision_id") else None
        ),
        incorporated_revision_id=(
            str(incorporated_by_proposal[str(row["id"])])
            if incorporated_by_proposal and str(row["id"]) in incorporated_by_proposal
            else (
                str(row["incorporated_revision_id"])
                if row.get("incorporated_revision_id")
                else None
            )
        ),
        created_at=str(row.get("created_at") or _utc_now_iso()),
        updated_at=str(row.get("updated_at") or _utc_now_iso()),
        source_comment=str(src.get("comment") or row.get("source_comment") or ""),
        source_client_display_name=str(
            src.get("client_display_name") or row.get("source_client_display_name") or ""
        ),
        source_response_type=(
            src.get("response_type") or row.get("source_response_type")
        ),
        source_target_item_type=(
            src.get("target_item_type") or row.get("source_target_item_type")
        ),
        source_target_item_id=(
            src.get("target_item_id") or row.get("source_target_item_id")
        ),
        source_created_at=(
            str(src["created_at"])
            if src.get("created_at")
            else (str(row["source_created_at"]) if row.get("source_created_at") else None)
        ),
    )


def _row_to_feedback_batch_summary(
    row: Dict[str, Any],
    *,
    response_ids: List[str],
    proposals: List[FeedbackProposalRecord],
) -> FeedbackBatchSummary:
    raw_usage = row.get("usage_metadata")
    usage_obj: Optional[TokenUsageMetadata] = None
    if isinstance(raw_usage, dict) and raw_usage:
        try:
            usage_obj = TokenUsageMetadata.model_validate(raw_usage)
        except Exception:
            usage_obj = None
    return FeedbackBatchSummary(
        id=str(row["id"]),
        project_id=str(row["project_id"]),
        owner_id=str(row["owner_id"]),
        base_revision_id=str(row["base_revision_id"]),
        base_project_version=int(row["base_project_version"]),
        base_state_hash=str(row["base_state_hash"]),
        model_name=str(row.get("model_name") or ""),
        usage_metadata=usage_obj,
        status="completed",
        response_ids=list(response_ids),
        proposal_count=len(proposals),
        verified_count=sum(1 for p in proposals if p.quote_verified),
        pending_count=sum(1 for p in proposals if p.owner_status == "pending"),
        accepted_count=sum(1 for p in proposals if p.owner_status == "accepted"),
        edited_count=sum(1 for p in proposals if p.owner_status == "edited"),
        rejected_count=sum(1 for p in proposals if p.owner_status == "rejected"),
        created_at=str(row.get("created_at") or _utc_now_iso()),
    )


def _row_to_summary(row: Dict[str, Any]) -> CloudProjectSummary:
    state_dict = row.get("state") if isinstance(row.get("state"), dict) else {}
    raw_archived = row.get("archived")
    if raw_archived is None:
        raw_archived = state_dict.get("archived", False)
    archived_at = row.get("archived_at") or state_dict.get("archivedAt")
    last_opened_at = row.get("last_opened_at") or state_dict.get("lastOpenedAt")
    return CloudProjectSummary(
        id=str(row["id"]),
        owner_id=str(row["owner_id"]),
        project_name=str(row["project_name"]),
        project_type=str(row.get("project_type") or ""),
        snippet=str(row.get("snippet") or ""),
        schema_version=int(row.get("schema_version") or 1),
        version=int(row.get("version") or 1),
        state_hash=str(row["state_hash"]) if row.get("state_hash") else None,
        current_revision_id=(
            str(row["current_revision_id"]) if row.get("current_revision_id") else None
        ),
        readiness_score=int(row.get("readiness_score") or 0),
        readiness_classification=(
            row.get("readiness_classification") or "Not Ready"  # type: ignore[arg-type]
        ),
        unresolved_decisions=int(row.get("unresolved_decisions") or 0),
        total_decisions=int(row.get("total_decisions") or 0),
        is_example=bool(row.get("is_example", False)),
        archived=bool(raw_archived) if isinstance(raw_archived, bool) else str(raw_archived).lower() == "true",
        archived_at=str(archived_at) if archived_at else None,
        last_opened_at=str(last_opened_at) if last_opened_at else None,
        created_at=str(row.get("created_at") or _utc_now_iso()),
        updated_at=str(row.get("updated_at") or _utc_now_iso()),
    )


def _row_to_record(row: Dict[str, Any]) -> CloudProjectRecord:
    summary = _row_to_summary(row)
    state_obj = PersistedProjectStatePayload.model_validate(row["state"])
    return CloudProjectRecord(
        **summary.model_dump(),
        state=state_obj,
    )


class BaseProjectStore:
    """Interface implemented by SupabaseProjectStore and test InMemoryProjectStore."""

    def get_schema_capabilities(self, *, force_refresh: bool = False) -> Dict[str, Any]:
        return copy.deepcopy(DEFAULT_FULL_SCHEMA_CAPABILITIES)

    def invalidate_schema_capabilities_cache(self) -> None:
        return None

    def ensure_profile(self, user: AuthenticatedUser) -> UserProfileResponse:
        raise NotImplementedError

    def list_projects(self, user: AuthenticatedUser) -> List[CloudProjectSummary]:
        raise NotImplementedError

    def get_project(
        self, user: AuthenticatedUser, project_id: str
    ) -> CloudProjectRecord:
        raise NotImplementedError

    def save_project(
        self,
        user: AuthenticatedUser,
        project_id: str,
        payload: ProjectCreateOrUpdateRequest,
    ) -> CloudProjectRecord:
        raise NotImplementedError

    def delete_project(self, user: AuthenticatedUser, project_id: str) -> None:
        raise NotImplementedError

    def migrate_projects(
        self,
        user: AuthenticatedUser,
        items: List[PersistedProjectStatePayload],
    ) -> ProjectMigrationResponse:
        raise NotImplementedError

    def list_review_links(
        self, user: AuthenticatedUser, project_id: str
    ) -> ProjectReviewLinksListResponse:
        raise NotImplementedError

    def preview_review_link(
        self,
        user: AuthenticatedUser,
        project_id: str,
        payload: CreateReviewLinkRequest,
    ) -> ReviewLinkPreviewResponse:
        """Build the exact allowlisted client snapshot preview without persisting a token."""
        project = self.get_project(user, project_id)
        snapshot, snapshot_hash = build_allowlisted_review_snapshot(project, payload)
        return ReviewLinkPreviewResponse(
            project_id=project.id,
            snapshot_version=project.version,
            snapshot_hash=snapshot_hash,
            snapshot_payload=snapshot,
        )

    def create_review_link(
        self,
        user: AuthenticatedUser,
        project_id: str,
        payload: CreateReviewLinkRequest,
    ) -> CreateReviewLinkResponse:
        raise NotImplementedError

    def revoke_review_link(
        self,
        user: AuthenticatedUser,
        project_id: str,
        review_id: str,
    ) -> OwnerReviewLinkRecord:
        raise NotImplementedError

    def mark_review_response_applied(
        self,
        user: AuthenticatedUser,
        project_id: str,
        review_id: str,
        response_id: str,
    ) -> ClientReviewResponseItem:
        raise NotImplementedError

    def get_public_review(self, token_hash: str) -> PublicReviewInspectResponse:
        raise NotImplementedError

    def submit_public_review(
        self, token_hash: str, payload: PublicReviewSubmitRequest
    ) -> PublicReviewSubmitResponse:
        raise NotImplementedError

    def list_revisions(
        self, user: AuthenticatedUser, project_id: str
    ) -> ProjectRevisionListResponse:
        raise NotImplementedError

    def get_revision(
        self, user: AuthenticatedUser, project_id: str, revision_id: str
    ) -> ProjectRevisionRecord:
        raise NotImplementedError

    def create_manual_checkpoint(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        expected_version: int,
        label: str = "",
    ) -> ProjectRevisionMutationResponse:
        raise NotImplementedError

    def create_revision_draft(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        base_project_version: int,
        base_state_hash: str,
        snapshot_schema_version: int,
        snapshot_state: PersistedProjectStatePayload,
        label: str = "",
        revision_kind: str = "feedback_rerun",
        replace_existing_draft: bool = False,
        snapshot_project_name: Optional[str] = None,
    ) -> ProjectRevisionSummary:
        raise NotImplementedError

    def approve_revision(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
        *,
        expected_project_version: int,
    ) -> ProjectRevisionMutationResponse:
        raise NotImplementedError

    def discard_revision(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
    ) -> ProjectRevisionSummary:
        raise NotImplementedError

    def restore_revision(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
        *,
        expected_project_version: int,
        replace_open_draft: bool = False,
        label: str = "",
    ) -> ProjectRevisionMutationResponse:
        raise NotImplementedError

    def get_project_review_responses_for_analysis(
        self,
        user: AuthenticatedUser,
        project_id: str,
        response_ids: List[str],
    ) -> List[SourceFeedbackResponseRecord]:
        raise NotImplementedError

    def create_feedback_batch(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        base_revision_id: str,
        base_project_version: int,
        base_state_hash: str,
        model_name: str,
        usage_metadata: Optional[TokenUsageMetadata],
        selected_responses: List[SourceFeedbackResponseRecord],
        proposals: List[VerifiedFeedbackProposalDraft],
        rejected_ungrounded_count: int = 0,
    ) -> FeedbackAnalyzeResponse:
        raise NotImplementedError

    def list_feedback_batches(
        self, user: AuthenticatedUser, project_id: str
    ) -> FeedbackBatchListResponse:
        raise NotImplementedError

    def get_feedback_batch(
        self, user: AuthenticatedUser, project_id: str, batch_id: str
    ) -> FeedbackBatchDetailResponse:
        raise NotImplementedError

    def list_feedback_proposals(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        batch_id: Optional[str] = None,
        status: Optional[str] = None,
    ) -> FeedbackProposalListResponse:
        raise NotImplementedError

    def triage_feedback_proposal(
        self,
        user: AuthenticatedUser,
        project_id: str,
        proposal_id: str,
        payload: FeedbackProposalTriageRequest,
    ) -> FeedbackProposalRecord:
        raise NotImplementedError

    def get_revision_compare_context(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
    ) -> RevisionCompareResponse:
        raise NotImplementedError

    def create_feedback_revision_draft(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        batch_id: str,
        proposal_ids: List[str],
        base_project_version: int,
        base_state_hash: str,
        snapshot_schema_version: int,
        snapshot_state: PersistedProjectStatePayload,
        label: str = "",
        replace_existing_draft: bool = False,
        snapshot_project_name: Optional[str] = None,
        review_metadata: Optional[Dict[str, Any]] = None,
    ) -> ProjectRevisionRecord:
        raise NotImplementedError


class SupabaseProjectStore(BaseProjectStore):
    """Stores user profiles and projects in Supabase PostgreSQL via PostgREST + RLS."""

    ALLOWLISTED_PUBLIC_REVIEW_RPCS = frozenset(
        {
            "get_public_client_review",
            "submit_public_client_review",
        }
    )
    ALLOWLISTED_INTERNAL_RPCS = frozenset(
        {
            "get_public_client_review",
            "submit_public_client_review",
            "get_briefready_schema_capabilities",
        }
    )

    def __init__(
        self,
        *,
        supabase_url: str,
        apikey: str,
        secret_key: str = "",
        timeout_seconds: float = 8.0,
        capability_cache_ttl_seconds: float = 15.0,
        transport: Optional[httpx.BaseTransport] = None,
    ) -> None:
        self.base_rest_url = f"{supabase_url.strip().rstrip('/')}/rest/v1"
        self.apikey = apikey.strip()
        self.secret_key = secret_key.strip()
        self.timeout_seconds = max(1.0, timeout_seconds)
        self.capability_cache_ttl_seconds = max(0.0, float(capability_cache_ttl_seconds))
        self._transport = transport
        self._instance_capability_cache: Optional[tuple[float, Dict[str, Any]]] = None

    def _capability_cache_key(self) -> tuple[str, str]:
        secret_digest = hashlib.sha256(self.secret_key.encode("utf-8")).hexdigest()[:16]
        return (self.base_rest_url, secret_digest)

    def invalidate_schema_capabilities_cache(self) -> None:
        self._instance_capability_cache = None
        if self._transport is not None:
            return
        key = self._capability_cache_key()
        with _CAPABILITY_CACHE_LOCK:
            _CAPABILITY_CACHE.pop(key, None)

    def get_schema_capabilities(self, *, force_refresh: bool = False) -> Dict[str, Any]:
        """Verify PostgreSQL 007-012 schema and RPC signatures via least-privilege server RPC."""
        if not self.secret_key:
            return build_schema_capability_report(
                probe_available=False,
                diagnostic_code="CAPABILITY_PROBE_NOT_CONFIGURED",
            )

        ttl = self.capability_cache_ttl_seconds
        now = time.monotonic()
        if not force_refresh and ttl > 0:
            if self._transport is not None:
                if (
                    self._instance_capability_cache is not None
                    and self._instance_capability_cache[0] > now
                ):
                    return copy.deepcopy(self._instance_capability_cache[1])
            else:
                cache_key = self._capability_cache_key()
                with _CAPABILITY_CACHE_LOCK:
                    cached = _CAPABILITY_CACHE.get(cache_key)
                    if cached is not None and cached[0] > now:
                        return copy.deepcopy(cached[1])

        headers = {
            "apikey": self.secret_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        report: Dict[str, Any]
        try:
            with self._client() as client:
                resp = client.post(
                    f"{self.base_rest_url}/rpc/get_briefready_schema_capabilities",
                    headers=headers,
                    json={},
                )
                if resp.status_code in (401, 403):
                    report = build_schema_capability_report(
                        probe_available=False,
                        diagnostic_code="CAPABILITY_PROBE_DENIED",
                    )
                elif _detect_missing_schema_error(resp):
                    report = build_schema_capability_report(
                        probe_available=False,
                        diagnostic_code="MIGRATION_012_PENDING",
                    )
                elif resp.status_code >= 400:
                    report = build_schema_capability_report(
                        probe_available=False,
                        diagnostic_code="DATABASE_CAPABILITY_UNVERIFIED",
                    )
                else:
                    raw = resp.json()
                    if isinstance(raw, list) and raw:
                        raw = raw[0]
                    if not isinstance(raw, dict):
                        report = build_schema_capability_report(
                            probe_available=False,
                            diagnostic_code="CAPABILITY_PROBE_INVALID",
                        )
                    else:
                        report = build_schema_capability_report(
                            raw,
                            probe_available=True,
                        )
        except Exception:
            report = build_schema_capability_report(
                probe_available=False,
                diagnostic_code="DATABASE_CAPABILITY_UNREACHABLE",
            )

        if ttl > 0:
            effective_ttl = ttl if report.get("all_capabilities_ready") else min(ttl, 2.0)
            entry = (time.monotonic() + effective_ttl, copy.deepcopy(report))
            if self._transport is not None:
                self._instance_capability_cache = entry
            else:
                with _CAPABILITY_CACHE_LOCK:
                    _CAPABILITY_CACHE[self._capability_cache_key()] = entry
        return copy.deepcopy(report)

    def _headers(
        self, user: AuthenticatedUser, *, prefer: Optional[str] = None
    ) -> Dict[str, str]:
        headers = {
            "apikey": self.apikey,
            "Authorization": f"Bearer {user.access_token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if prefer:
            headers["Prefer"] = prefer
        return headers

    def _client(self) -> httpx.Client:
        return httpx.Client(
            timeout=self.timeout_seconds,
            transport=self._transport,
        )

    def ensure_profile(self, user: AuthenticatedUser) -> UserProfileResponse:
        display_name = (
            user.email.split("@", 1)[0] if user.email else user.user_id[:8]
        )[:120]
        try:
            with self._client() as client:
                resp = client.get(
                    f"{self.base_rest_url}/profiles",
                    headers=self._headers(user),
                    params={"id": f"eq.{user.user_id}", "select": "id,display_name,created_at"},
                )
                if resp.status_code in (401, 403):
                    raise ProjectForbiddenError("Access to profile denied.")
                resp.raise_for_status()
                rows = resp.json()
                if isinstance(rows, list) and rows:
                    row = rows[0]
                    return UserProfileResponse(
                        id=str(row["id"]),
                        email=user.email,
                        display_name=str(row.get("display_name") or display_name),
                        created_at=row.get("created_at"),
                    )

                insert_resp = client.post(
                    f"{self.base_rest_url}/profiles",
                    headers=self._headers(
                        user, prefer="resolution=ignore-duplicates,return=representation"
                    ),
                    json={"id": user.user_id, "display_name": display_name},
                )
                insert_resp.raise_for_status()
                created = insert_resp.json()
                row = created[0] if isinstance(created, list) and created else {}
                return UserProfileResponse(
                    id=user.user_id,
                    email=user.email,
                    display_name=str(row.get("display_name") or display_name),
                    created_at=row.get("created_at"),
                )
        except ProjectForbiddenError:
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to connect to cloud user profile storage."
            ) from exc

    def list_projects(self, user: AuthenticatedUser) -> List[CloudProjectSummary]:
        select_cols = (
            "id,owner_id,project_name,project_type,snippet,schema_version,version,"
            "state_hash,current_revision_id,"
            "readiness_score,readiness_classification,unresolved_decisions,"
            "total_decisions,is_example,created_at,updated_at,"
            "archived:state->archived,archived_at:state->>archivedAt,"
            "last_opened_at:state->>lastOpenedAt"
        )
        try:
            with self._client() as client:
                resp = client.get(
                    f"{self.base_rest_url}/projects",
                    headers=self._headers(user),
                    params={
                        "owner_id": f"eq.{user.user_id}",
                        "select": select_cols,
                        "order": "updated_at.desc",
                    },
                )
                resp.raise_for_status()
                rows = resp.json()
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to list projects from cloud storage."
            ) from exc

        return [
            _row_to_summary(row)
            for row in rows
            if str(row.get("owner_id")) == user.user_id
        ]

    def get_project(
        self, user: AuthenticatedUser, project_id: str
    ) -> CloudProjectRecord:
        try:
            with self._client() as client:
                resp = client.get(
                    f"{self.base_rest_url}/projects",
                    headers=self._headers(user),
                    params={
                        "id": f"eq.{project_id}",
                        "owner_id": f"eq.{user.user_id}",
                        "select": "*",
                    },
                )
                resp.raise_for_status()
                rows = resp.json()
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to load project from cloud storage."
            ) from exc

        if not isinstance(rows, list) or not rows:
            raise ProjectNotFoundError(f"Project '{project_id}' was not found.")
        row = rows[0]
        if str(row.get("owner_id")) != user.user_id:
            raise ProjectForbiddenError("You do not have access to this project.")
        return _row_to_record(row)

    def save_project(
        self,
        user: AuthenticatedUser,
        project_id: str,
        payload: ProjectCreateOrUpdateRequest,
    ) -> CloudProjectRecord:
        if payload.owner_id and payload.owner_id != user.user_id:
            raise ProjectForbiddenError(
                "Project ownership cannot be assigned to another user."
            )

        meta = _derive_metadata(payload.state, payload.project_name)
        now_iso = _utc_now_iso()
        serialized_state = payload.state.model_copy(
            update={"updatedAt": payload.state.updatedAt or now_iso}
        ).model_dump(mode="json")

        try:
            with self._client() as client:
                if payload.expected_version is None:
                    rpc_body = {
                        "p_project_id": project_id,
                        "p_project_name": meta["project_name"],
                        "p_project_type": meta["project_type"],
                        "p_snippet": meta["snippet"],
                        "p_schema_version": payload.schema_version,
                        "p_readiness_score": meta["readiness_score"],
                        "p_readiness_classification": meta["readiness_classification"],
                        "p_unresolved_decisions": meta["unresolved_decisions"],
                        "p_total_decisions": meta["total_decisions"],
                        "p_is_example": payload.is_example,
                        "p_state": serialized_state,
                    }
                    resp = client.post(
                        f"{self.base_rest_url}/rpc/create_cloud_project_with_initial_revision",
                        headers=self._headers(user),
                        json=rpc_body,
                    )
                    if resp.status_code >= 400:
                        self._raise_mapped_rpc_error(
                            user,
                            project_id,
                            resp,
                            default_msg="Failed to create cloud project with initial revision.",
                        )
                    created = resp.json()
                    if isinstance(created, list) and created:
                        created = created[0]
                    return _row_to_record(created)

                # Conditional optimistic concurrency update (schema_version, state_hash &
                # current_revision_id are protected server-side by column privileges + triggers
                # and are never supplied by ordinary autosave PATCH calls)
                patch_body = {
                    "project_name": meta["project_name"],
                    "project_type": meta["project_type"],
                    "snippet": meta["snippet"],
                    "version": payload.expected_version + 1,
                    "readiness_score": meta["readiness_score"],
                    "readiness_classification": meta["readiness_classification"],
                    "unresolved_decisions": meta["unresolved_decisions"],
                    "total_decisions": meta["total_decisions"],
                    "state": serialized_state,
                }
                patch_resp = client.patch(
                    f"{self.base_rest_url}/projects",
                    headers=self._headers(user, prefer="return=representation"),
                    params={
                        "id": f"eq.{project_id}",
                        "owner_id": f"eq.{user.user_id}",
                        "version": f"eq.{payload.expected_version}",
                    },
                    json=patch_body,
                )
                if patch_resp.status_code in (401, 403):
                    raise ProjectForbiddenError("Permission denied updating project.")
                if patch_resp.status_code >= 400:
                    self._raise_mapped_rpc_error(
                        user,
                        project_id,
                        patch_resp,
                        default_msg="Failed to persist project to cloud storage.",
                    )
                updated = patch_resp.json()
                if isinstance(updated, list) and updated:
                    return _row_to_record(updated[0])

                # 0 rows updated -> distinguish not found vs version conflict
                latest = self.get_project(user, project_id)
                raise ProjectVersionConflictError(
                    f"Cloud project is at version {latest.version} (expected {payload.expected_version}).",
                    server_project=latest,
                )
        except (
            ProjectForbiddenError,
            ProjectNotFoundError,
            ProjectVersionConflictError,
            RevisionValidationError,
            FeatureMigrationPendingError,
        ):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Failed to persist project to cloud storage."
            ) from exc

    def delete_project(self, user: AuthenticatedUser, project_id: str) -> None:
        # Confirm owned record exists first so non-owned / absent returns 404 cleanly
        self.get_project(user, project_id)
        try:
            with self._client() as client:
                resp = client.delete(
                    f"{self.base_rest_url}/projects",
                    headers=self._headers(user),
                    params={"id": f"eq.{project_id}", "owner_id": f"eq.{user.user_id}"},
                )
                resp.raise_for_status()
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to delete project from cloud storage."
            ) from exc

    def migrate_projects(
        self,
        user: AuthenticatedUser,
        items: List[PersistedProjectStatePayload],
    ) -> ProjectMigrationResponse:
        return _execute_migration(self, user, items)

    def _execute_public_review_rpc(
        self, rpc_name: str, payload: Dict[str, Any]
    ) -> Any:
        """Invoke an allowlisted public review RPC strictly via the server-only secret key.

        Never attaches caller Bearer JWTs, never falls back to anonymous/publishable keys,
        and never includes request headers or secret values in raised errors.
        """
        if rpc_name not in self.ALLOWLISTED_PUBLIC_REVIEW_RPCS:
            raise ProjectStoreUnavailableError(
                "Requested public review operation is not permitted."
            )
        if not self.secret_key:
            raise ProjectStoreUnavailableError(
                "Public client review gateway is not configured on the server."
            )

        headers = {
            "apikey": self.secret_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        try:
            with self._client() as client:
                resp = client.post(
                    f"{self.base_rest_url}/rpc/{rpc_name}",
                    headers=headers,
                    json=payload,
                )
                resp.raise_for_status()
                return resp.json()
        except ProjectStoreUnavailableError:
            raise
        except Exception:
            raise ProjectStoreUnavailableError(
                "Unable to communicate with public review storage."
            ) from None

    def list_review_links(
        self, user: AuthenticatedUser, project_id: str
    ) -> ProjectReviewLinksListResponse:
        project = self.get_project(user, project_id)
        try:
            with self._client() as client:
                links_resp = client.get(
                    f"{self.base_rest_url}/client_review_links",
                    headers=self._headers(user),
                    params={
                        "project_id": f"eq.{project_id}",
                        "owner_id": f"eq.{user.user_id}",
                        "select": (
                            "id,project_id,owner_id,snapshot_version,snapshot_hash,"
                            "snapshot_payload,status,expires_at,revoked_at,"
                            "replaced_by_id,latest_response_at,created_at,updated_at"
                        ),
                        "order": "created_at.desc",
                    },
                )
                if links_resp.status_code in (401, 403):
                    raise ProjectForbiddenError("Permission denied accessing review links.")
                links_resp.raise_for_status()
                link_rows = links_resp.json() or []

                responses_resp = client.get(
                    f"{self.base_rest_url}/client_review_responses",
                    headers=self._headers(user),
                    params={
                        "project_id": f"eq.{project_id}",
                        "select": (
                            "id,review_link_id,snapshot_hash,response_type,"
                            "client_display_name,comment,target_item_type,"
                            "target_item_id,applied_to_ledger,applied_at,created_at"
                        ),
                        "order": "created_at.asc",
                    },
                )
                if responses_resp.status_code in (401, 403):
                    raise ProjectForbiddenError("Permission denied reading review feedback.")
                responses_resp.raise_for_status()
                resp_rows = responses_resp.json() or []
        except (ProjectForbiddenError, ProjectNotFoundError, FeatureMigrationPendingError):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to load client review links from cloud storage."
            ) from exc

        by_link: Dict[str, List[ClientReviewResponseItem]] = {}
        for rrow in resp_rows:
            item = _row_to_owner_response(rrow)
            by_link.setdefault(item.review_link_id, []).append(item)

        records = [
            _row_to_owner_review_record(
                row,
                current_project_version=project.version,
                responses=by_link.get(str(row["id"]), []),
            )
            for row in link_rows
            if str(row.get("owner_id")) == user.user_id
        ]
        return ProjectReviewLinksListResponse(
            project_id=project.id,
            current_project_version=project.version,
            review_links=records,
        )

    def create_review_link(
        self,
        user: AuthenticatedUser,
        project_id: str,
        payload: CreateReviewLinkRequest,
    ) -> CreateReviewLinkResponse:
        project = self.get_project(user, project_id)
        snapshot, snapshot_hash = build_allowlisted_review_snapshot(project, payload)
        raw_token, token_hash = generate_review_token()
        review_id = f"rev_{uuid.uuid4().hex[:16]}"
        now_dt = datetime.now(timezone.utc)
        now_iso = now_dt.isoformat()
        expires_iso = (now_dt + timedelta(days=payload.expires_in_days)).isoformat()

        try:
            with self._client() as client:
                if payload.revoke_existing_active:
                    revoke_resp = client.patch(
                        f"{self.base_rest_url}/client_review_links",
                        headers=self._headers(user),
                        params={
                            "project_id": f"eq.{project.id}",
                            "owner_id": f"eq.{user.user_id}",
                            "id": f"neq.{review_id}",
                            "revoked_at": "is.null",
                        },
                        json={"revoked_at": now_iso, "replaced_by_id": review_id},
                    )
                    if revoke_resp.status_code in (401, 403):
                        raise ProjectForbiddenError(
                            "Permission denied revoking existing client review links."
                        )
                    revoke_resp.raise_for_status()

                insert_resp = client.post(
                    f"{self.base_rest_url}/client_review_links",
                    headers=self._headers(user, prefer="return=representation"),
                    json={
                        "id": review_id,
                        "project_id": project.id,
                        "owner_id": user.user_id,
                        "token_hash": token_hash,
                        "snapshot_version": project.version,
                        "snapshot_hash": snapshot_hash,
                        "snapshot_payload": snapshot.model_dump(mode="json"),
                        "status": "pending",
                        "expires_at": expires_iso,
                    },
                )
                if insert_resp.status_code in (401, 403):
                    raise ProjectForbiddenError("Permission denied issuing client review link.")
                insert_resp.raise_for_status()
                created_rows = insert_resp.json()
                created_row = created_rows[0]
        except (ProjectForbiddenError, ProjectNotFoundError, FeatureMigrationPendingError):
            raise
        except Exception:
            raise ProjectStoreUnavailableError(
                "Unable to persist new client review link."
            ) from None

        record = _row_to_owner_review_record(
            created_row,
            current_project_version=project.version,
            responses=[],
        )
        return CreateReviewLinkResponse(
            review_link=record,
            raw_token=raw_token,
            share_fragment_path=f"/review#token={raw_token}",
        )

    def revoke_review_link(
        self,
        user: AuthenticatedUser,
        project_id: str,
        review_id: str,
    ) -> OwnerReviewLinkRecord:
        project = self.get_project(user, project_id)
        now_iso = _utc_now_iso()
        try:
            with self._client() as client:
                patch_resp = client.patch(
                    f"{self.base_rest_url}/client_review_links",
                    headers=self._headers(user, prefer="return=representation"),
                    params={
                        "id": f"eq.{review_id}",
                        "project_id": f"eq.{project.id}",
                        "owner_id": f"eq.{user.user_id}",
                    },
                    json={"revoked_at": now_iso},
                )
                if patch_resp.status_code in (401, 403):
                    raise ProjectForbiddenError("Permission denied revoking review link.")
                patch_resp.raise_for_status()
                rows = patch_resp.json() or []
                if not rows:
                    raise ReviewNotFoundError(f"Review link '{review_id}' was not found.")
                resp_rows_res = client.get(
                    f"{self.base_rest_url}/client_review_responses",
                    headers=self._headers(user),
                    params={
                        "review_link_id": f"eq.{review_id}",
                        "select": (
                            "id,review_link_id,snapshot_hash,response_type,"
                            "client_display_name,comment,target_item_type,"
                            "target_item_id,applied_to_ledger,applied_at,created_at"
                        ),
                        "order": "created_at.asc",
                    },
                )
                resp_rows_res.raise_for_status()
                responses = [_row_to_owner_response(r) for r in (resp_rows_res.json() or [])]
        except (ProjectForbiddenError, ProjectNotFoundError, ReviewNotFoundError):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to revoke client review link."
            ) from exc

        return _row_to_owner_review_record(
            rows[0],
            current_project_version=project.version,
            responses=responses,
        )

    def mark_review_response_applied(
        self,
        user: AuthenticatedUser,
        project_id: str,
        review_id: str,
        response_id: str,
    ) -> ClientReviewResponseItem:
        # Enforce project ownership first
        self.get_project(user, project_id)
        now_iso = _utc_now_iso()
        try:
            with self._client() as client:
                patch_resp = client.patch(
                    f"{self.base_rest_url}/client_review_responses",
                    headers=self._headers(user, prefer="return=representation"),
                    params={
                        "id": f"eq.{response_id}",
                        "review_link_id": f"eq.{review_id}",
                        "project_id": f"eq.{project_id}",
                    },
                    json={"applied_to_ledger": True, "applied_at": now_iso},
                )
                if patch_resp.status_code in (401, 403):
                    raise ProjectForbiddenError("Permission denied updating response state.")
                patch_resp.raise_for_status()
                rows = patch_resp.json() or []
                if not rows:
                    raise ReviewNotFoundError("Client review response was not found.")
                return _row_to_owner_response(rows[0])
        except (ProjectForbiddenError, ProjectNotFoundError, ReviewNotFoundError):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to update review response tracking."
            ) from exc

    def get_public_review(self, token_hash: str) -> PublicReviewInspectResponse:
        data = self._execute_public_review_rpc(
            "get_public_client_review",
            {"p_token_hash": token_hash},
        )

        if not isinstance(data, dict) or not data.get("ok"):
            raise ReviewUnavailableError(
                "This client review link is invalid, expired, or has been revoked."
            )
        return PublicReviewInspectResponse.model_validate(data)

    def submit_public_review(
        self, token_hash: str, payload: PublicReviewSubmitRequest
    ) -> PublicReviewSubmitResponse:
        data = self._execute_public_review_rpc(
            "submit_public_client_review",
            {
                "p_token_hash": token_hash,
                "p_response_type": payload.response_type,
                "p_client_display_name": payload.client_display_name,
                "p_comment": payload.comment,
                "p_target_item_type": payload.target_item_type,
                "p_target_item_id": payload.target_item_id,
                "p_submission_key": payload.submission_key,
            },
        )

        if not isinstance(data, dict):
            raise ProjectStoreUnavailableError("Unexpected response from review storage.")
        if not data.get("ok"):
            code = str(data.get("code") or "REVIEW_UNAVAILABLE")
            if code == "REVIEW_UNAVAILABLE":
                raise ReviewUnavailableError(
                    "This client review link is invalid, expired, or has been revoked."
                )
            if code == "IDEMPOTENCY_KEY_MISMATCH":
                raise ReviewIdempotencyConflictError(
                    "This submission key was already used for a different review response."
                )
            raise ReviewValidationError(
                "Review submission is incomplete or targets an unknown item.",
                code=code,
            )
        return PublicReviewSubmitResponse.model_validate(data)

    def _raise_mapped_rpc_error(
        self,
        user: AuthenticatedUser,
        project_id: str,
        resp: httpx.Response,
        *,
        default_msg: str,
    ) -> None:
        if _detect_missing_schema_error(resp):
            self.invalidate_schema_capabilities_cache()
            raise FeatureMigrationPendingError(
                "Required database schema or RPC signature is unavailable; migration or PostgREST schema reload is pending."
            )
        if resp.status_code in (401, 403):
            raise ProjectForbiddenError("Permission denied accessing project revisions.")
        code, detail_msg = _parse_rpc_error_detail(resp)
        if code == "BRIEFREADY_FORBIDDEN":
            raise ProjectForbiddenError(detail_msg or "Permission denied.")
        if code == "BRIEFREADY_NOT_FOUND":
            lowered = detail_msg.lower()
            if "feedback" in lowered or "proposal" in lowered or "batch" in lowered:
                raise FeedbackNotFoundError(
                    detail_msg or "Requested feedback record was not found."
                )
            if "revision" in lowered:
                raise RevisionNotFoundError(detail_msg or "Project revision was not found.")
            raise ProjectNotFoundError(detail_msg or f"Project '{project_id}' was not found.")
        if code == "BRIEFREADY_VERSION_CONFLICT":
            latest: Optional[CloudProjectRecord] = None
            try:
                latest = self.get_project(user, project_id)
            except Exception:
                latest = None
            raise ProjectVersionConflictError(
                detail_msg or "Cloud project version conflict.",
                server_project=latest,
                code="VERSION_CONFLICT",
            )
        if code == "BRIEFREADY_STALE_DRAFT":
            latest = None
            try:
                latest = self.get_project(user, project_id)
            except Exception:
                latest = None
            raise RevisionConflictError(
                detail_msg or "Draft revision is stale because the project changed.",
                code="STALE_DRAFT",
                server_project=latest,
            )
        if code == "BRIEFREADY_OPEN_DRAFT_EXISTS":
            latest = None
            try:
                latest = self.get_project(user, project_id)
            except Exception:
                latest = None
            raise RevisionConflictError(
                detail_msg or "An open draft revision already exists for this project.",
                code="OPEN_DRAFT_EXISTS",
                server_project=latest,
            )
        if code in ("BRIEFREADY_INVALID_STATE", "PROJECT_METADATA_CONFLICT", "PROJECT_SCHEMA_UNSUPPORTED"):
            raise RevisionValidationError(
                detail_msg or "Invalid revision state transition.",
                code="INVALID_REVISION_STATE",
            )
        if resp.status_code == 409:
            latest = None
            try:
                latest = self.get_project(user, project_id)
            except Exception:
                latest = None
            raise ProjectVersionConflictError(
                detail_msg or "Cloud project conflict.",
                server_project=latest,
            )
        raise ProjectStoreUnavailableError(default_msg)

    def _invoke_owner_rpc(
        self,
        user: AuthenticatedUser,
        rpc_name: str,
        payload: Dict[str, Any],
        *,
        project_id: str,
        default_msg: str,
    ) -> Any:
        """Invoke an authenticated owner RPC using caller Bearer JWT + publishable key."""
        try:
            with self._client() as client:
                resp = client.post(
                    f"{self.base_rest_url}/rpc/{rpc_name}",
                    headers=self._headers(user),
                    json=payload,
                )
                if resp.status_code >= 400:
                    self._raise_mapped_rpc_error(
                        user, project_id, resp, default_msg=default_msg
                    )
                data = resp.json()
                if isinstance(data, list) and data:
                    data = data[0]
                return data
        except (
            ProjectForbiddenError,
            ProjectNotFoundError,
            RevisionNotFoundError,
            ProjectVersionConflictError,
            RevisionConflictError,
            RevisionValidationError,
            FeatureMigrationPendingError,
        ):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(default_msg) from exc

    def list_revisions(
        self, user: AuthenticatedUser, project_id: str
    ) -> ProjectRevisionListResponse:
        project = self.get_project(user, project_id)
        try:
            with self._client() as client:
                resp = client.get(
                    f"{self.base_rest_url}/project_revisions",
                    headers=self._headers(user),
                    params={
                        "project_id": f"eq.{project_id}",
                        "owner_id": f"eq.{user.user_id}",
                        "select": (
                            "id,project_id,owner_id,revision_number,revision_kind,"
                            "status,label,snapshot_project_name,snapshot_project_type,"
                            "snapshot_snippet,snapshot_readiness_score,"
                            "snapshot_readiness_classification,"
                            "snapshot_unresolved_decisions,snapshot_total_decisions,"
                            "parent_revision_id,"
                            "restored_from_revision_id,base_project_version,base_state_hash,"
                            "snapshot_schema_version,snapshot_hash,created_at,"
                            "approved_at,approved_by,discarded_at,discarded_by"
                        ),
                        "order": "revision_number.desc",
                    },
                )
                if resp.status_code in (401, 403):
                    raise ProjectForbiddenError("Permission denied accessing revision history.")
                if _detect_missing_schema_error(resp):
                    self.invalidate_schema_capabilities_cache()
                    raise FeatureMigrationPendingError(
                        "Revision history table is unavailable until database migrations complete."
                    )
                resp.raise_for_status()
                rows = resp.json() or []
        except (ProjectForbiddenError, ProjectNotFoundError, FeatureMigrationPendingError):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to load project revision history."
            ) from exc

        revisions = [
            _row_to_revision_summary(row)
            for row in rows
            if str(row.get("owner_id")) == user.user_id
        ]
        return ProjectRevisionListResponse(
            project_id=project.id,
            current_revision_id=project.current_revision_id,
            current_project_version=project.version,
            revisions=revisions,
        )

    def get_revision(
        self, user: AuthenticatedUser, project_id: str, revision_id: str
    ) -> ProjectRevisionRecord:
        self.get_project(user, project_id)
        try:
            with self._client() as client:
                resp = client.get(
                    f"{self.base_rest_url}/project_revisions",
                    headers=self._headers(user),
                    params={
                        "id": f"eq.{revision_id}",
                        "project_id": f"eq.{project_id}",
                        "owner_id": f"eq.{user.user_id}",
                        "select": "*",
                    },
                )
                if resp.status_code in (401, 403):
                    raise ProjectForbiddenError("Permission denied reading project revision.")
                resp.raise_for_status()
                parsed_rows, exact_rows = _parse_json_with_exact_numbers(resp)
                rows = parsed_rows or []
                raw_rows = exact_rows if isinstance(exact_rows, list) else []
        except (ProjectForbiddenError, ProjectNotFoundError, FeatureMigrationPendingError):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to load requested project revision."
            ) from exc
        if not rows:
            raise RevisionNotFoundError(f"Revision '{revision_id}' was not found.")
        row = rows[0]
        raw_row = raw_rows[0] if raw_rows and isinstance(raw_rows[0], dict) else row
        if str(row.get("owner_id")) != user.user_id:
            raise ProjectForbiddenError("You do not have access to this revision.")
        return _row_to_revision_record(row, raw_row=raw_row)

    def create_manual_checkpoint(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        expected_version: int,
        label: str = "",
    ) -> ProjectRevisionMutationResponse:
        data = self._invoke_owner_rpc(
            user,
            "create_manual_revision_checkpoint",
            {
                "p_project_id": project_id,
                "p_expected_version": expected_version,
                "p_label": label.strip()[:200],
            },
            project_id=project_id,
            default_msg="Unable to create manual revision checkpoint.",
        )
        return ProjectRevisionMutationResponse(
            project=_row_to_record(data["project"]),
            revision=_row_to_revision_summary(data["revision"]),
        )

    def create_revision_draft(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        base_project_version: int,
        base_state_hash: str,
        snapshot_schema_version: int,
        snapshot_state: PersistedProjectStatePayload,
        label: str = "",
        revision_kind: str = "feedback_rerun",
        replace_existing_draft: bool = False,
        snapshot_project_name: Optional[str] = None,
    ) -> ProjectRevisionSummary:
        if snapshot_schema_version != 1:
            raise RevisionValidationError(
                f"Unsupported snapshot_schema_version ({snapshot_schema_version}). Current supported schema_version is 1.",
                code="UNSUPPORTED_SCHEMA_VERSION",
            )
        meta = _derive_metadata(snapshot_state, snapshot_project_name)
        data = self._invoke_owner_rpc(
            user,
            "create_project_revision_draft",
            {
                "p_project_id": project_id,
                "p_base_project_version": base_project_version,
                "p_base_state_hash": base_state_hash,
                "p_snapshot_schema_version": snapshot_schema_version,
                "p_snapshot_state": snapshot_state.model_dump(mode="json"),
                "p_label": label.strip()[:200],
                "p_revision_kind": revision_kind,
                "p_replace_existing_draft": replace_existing_draft,
                "p_snapshot_project_name": (
                    snapshot_project_name.strip()[:200]
                    if snapshot_project_name and snapshot_project_name.strip()
                    else None
                ),
                "p_snapshot_project_type": meta["project_type"],
                "p_snapshot_snippet": meta["snippet"],
                "p_snapshot_readiness_score": meta["readiness_score"],
                "p_snapshot_readiness_classification": meta["readiness_classification"],
                "p_snapshot_unresolved_decisions": meta["unresolved_decisions"],
                "p_snapshot_total_decisions": meta["total_decisions"],
            },
            project_id=project_id,
            default_msg="Unable to create draft project revision.",
        )
        return _row_to_revision_summary(data)

    def approve_revision(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
        *,
        expected_project_version: int,
    ) -> ProjectRevisionMutationResponse:
        data = self._invoke_owner_rpc(
            user,
            "approve_project_revision",
            {
                "p_project_id": project_id,
                "p_revision_id": revision_id,
                "p_expected_project_version": expected_project_version,
            },
            project_id=project_id,
            default_msg="Unable to approve draft revision.",
        )
        return ProjectRevisionMutationResponse(
            project=_row_to_record(data["project"]),
            revision=_row_to_revision_summary(data["revision"]),
        )

    def discard_revision(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
    ) -> ProjectRevisionSummary:
        data = self._invoke_owner_rpc(
            user,
            "discard_project_revision",
            {
                "p_project_id": project_id,
                "p_revision_id": revision_id,
            },
            project_id=project_id,
            default_msg="Unable to discard draft revision.",
        )
        return _row_to_revision_summary(data)

    def restore_revision(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
        *,
        expected_project_version: int,
        replace_open_draft: bool = False,
        label: str = "",
    ) -> ProjectRevisionMutationResponse:
        data = self._invoke_owner_rpc(
            user,
            "restore_project_revision",
            {
                "p_project_id": project_id,
                "p_revision_id": revision_id,
                "p_expected_project_version": expected_project_version,
                "p_replace_open_draft": replace_open_draft,
                "p_label": label.strip()[:200],
            },
            project_id=project_id,
            default_msg="Unable to restore historical project revision.",
        )
        return ProjectRevisionMutationResponse(
            project=_row_to_record(data["project"]),
            revision=_row_to_revision_summary(data["revision"]),
        )

    def _fetch_owned_responses_and_links(
        self,
        client: httpx.Client,
        user: AuthenticatedUser,
        project_id: str,
    ) -> tuple[Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
        links_resp = client.get(
            f"{self.base_rest_url}/client_review_links",
            headers=self._headers(user),
            params={
                "project_id": f"eq.{project_id}",
                "owner_id": f"eq.{user.user_id}",
                "select": "id,project_id,owner_id,snapshot_version,snapshot_hash",
            },
        )
        if links_resp.status_code in (401, 403):
            raise ProjectForbiddenError("Permission denied reading project review links.")
        links_resp.raise_for_status()
        links_by_id = {
            str(r["id"]): r
            for r in (links_resp.json() or [])
            if str(r.get("owner_id")) == user.user_id
            and str(r.get("project_id")) == project_id
        }

        resp_res = client.get(
            f"{self.base_rest_url}/client_review_responses",
            headers=self._headers(user),
            params={
                "project_id": f"eq.{project_id}",
                "select": (
                    "id,review_link_id,project_id,snapshot_hash,response_type,"
                    "client_display_name,comment,target_item_type,target_item_id,created_at"
                ),
                "order": "created_at.asc",
            },
        )
        if resp_res.status_code in (401, 403):
            raise ProjectForbiddenError("Permission denied reading client review responses.")
        resp_res.raise_for_status()
        responses_by_id = {
            str(r["id"]): r
            for r in (resp_res.json() or [])
            if str(r.get("project_id")) == project_id
        }
        return responses_by_id, links_by_id

    def get_project_review_responses_for_analysis(
        self,
        user: AuthenticatedUser,
        project_id: str,
        response_ids: List[str],
    ) -> List[SourceFeedbackResponseRecord]:
        self.get_project(user, project_id)
        try:
            with self._client() as client:
                responses_by_id, links_by_id = self._fetch_owned_responses_and_links(
                    client, user, project_id
                )
        except (ProjectForbiddenError, ProjectNotFoundError, FeatureMigrationPendingError):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to load client feedback responses for analysis."
            ) from exc

        selected: List[SourceFeedbackResponseRecord] = []
        for rid in response_ids:
            row = responses_by_id.get(rid)
            if row is None:
                raise FeedbackValidationError(
                    "One or more selected feedback responses do not belong to this project.",
                    code="INVALID_RESPONSE_SELECTION",
                )
            link = links_by_id.get(str(row["review_link_id"]))
            if link is None or str(link.get("snapshot_hash")) != str(row.get("snapshot_hash")):
                raise ProjectForbiddenError(
                    "Selected feedback response provenance does not match an owned review link."
                )
            selected.append(
                SourceFeedbackResponseRecord(
                    id=str(row["id"]),
                    review_link_id=str(row["review_link_id"]),
                    project_id=str(row["project_id"]),
                    snapshot_hash=str(row["snapshot_hash"]),
                    snapshot_version=int(link.get("snapshot_version") or 1),
                    response_type=row["response_type"],
                    client_display_name=str(row.get("client_display_name") or ""),
                    comment=str(row.get("comment") or ""),
                    target_item_type=row.get("target_item_type") or "overall",
                    target_item_id=row.get("target_item_id"),
                    created_at=str(row.get("created_at") or _utc_now_iso()),
                )
            )
        return selected

    def create_feedback_batch(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        base_revision_id: str,
        base_project_version: int,
        base_state_hash: str,
        model_name: str,
        usage_metadata: Optional[TokenUsageMetadata],
        selected_responses: List[SourceFeedbackResponseRecord],
        proposals: List[VerifiedFeedbackProposalDraft],
        rejected_ungrounded_count: int = 0,
    ) -> FeedbackAnalyzeResponse:
        usage_dict = usage_metadata.model_dump(mode="json") if usage_metadata else {}
        data = self._invoke_owner_rpc(
            user,
            "create_feedback_analysis_batch",
            {
                "p_project_id": project_id,
                "p_base_revision_id": base_revision_id,
                "p_base_project_version": base_project_version,
                "p_base_state_hash": base_state_hash,
                "p_model_name": model_name,
                "p_usage_metadata": usage_dict,
                "p_response_ids": [r.id for r in selected_responses],
                "p_proposals": [p.model_dump(mode="json") for p in proposals],
            },
            project_id=project_id,
            default_msg="Unable to persist feedback analysis batch.",
        )
        responses_by_id = {
            r.id: {
                "comment": r.comment,
                "client_display_name": r.client_display_name,
                "response_type": r.response_type,
                "target_item_type": r.target_item_type,
                "target_item_id": r.target_item_id,
                "created_at": r.created_at,
            }
            for r in selected_responses
        }
        proposal_records = [
            _row_to_feedback_proposal(p_row, responses_by_id=responses_by_id)
            for p_row in (data.get("proposals") or [])
        ]
        batch_summary = _row_to_feedback_batch_summary(
            data["batch"],
            response_ids=[str(x) for x in (data.get("response_ids") or [])],
            proposals=proposal_records,
        )
        return FeedbackAnalyzeResponse(
            batch=batch_summary,
            proposals=proposal_records,
            rejected_ungrounded_count=rejected_ungrounded_count,
        )

    def _fetch_feedback_state(
        self,
        user: AuthenticatedUser,
        project_id: str,
    ) -> tuple[
        List[Dict[str, Any]],
        List[Dict[str, Any]],
        List[Dict[str, Any]],
        Dict[str, Dict[str, Any]],
        Dict[str, Dict[str, Any]],
    ]:
        with self._client() as client:
            batches_resp = client.get(
                f"{self.base_rest_url}/feedback_analysis_batches",
                headers=self._headers(user),
                params={
                    "project_id": f"eq.{project_id}",
                    "owner_id": f"eq.{user.user_id}",
                    "select": "*",
                    "order": "created_at.desc",
                },
            )
            if batches_resp.status_code in (401, 403):
                raise ProjectForbiddenError("Permission denied reading feedback analysis batches.")
            if _detect_missing_schema_error(batches_resp):
                self.invalidate_schema_capabilities_cache()
                raise FeatureMigrationPendingError(
                    "Client feedback tables are unavailable until database migrations complete."
                )
            batches_resp.raise_for_status()

            br_resp = client.get(
                f"{self.base_rest_url}/feedback_analysis_batch_responses",
                headers=self._headers(user),
                params={
                    "project_id": f"eq.{project_id}",
                    "owner_id": f"eq.{user.user_id}",
                    "select": "batch_id,project_id,owner_id,response_id,review_link_id,snapshot_hash,created_at",
                },
            )
            if br_resp.status_code in (401, 403):
                raise ProjectForbiddenError("Permission denied reading feedback batch provenance.")
            if _detect_missing_schema_error(br_resp):
                self.invalidate_schema_capabilities_cache()
                raise FeatureMigrationPendingError(
                    "Client feedback provenance tables are unavailable until database migrations complete."
                )
            br_resp.raise_for_status()

            props_resp = client.get(
                f"{self.base_rest_url}/feedback_proposals",
                headers=self._headers(user),
                params={
                    "project_id": f"eq.{project_id}",
                    "owner_id": f"eq.{user.user_id}",
                    "select": "*",
                    "order": "created_at.asc",
                },
            )
            if props_resp.status_code in (401, 403):
                raise ProjectForbiddenError("Permission denied reading feedback proposals.")
            if _detect_missing_schema_error(props_resp):
                self.invalidate_schema_capabilities_cache()
                raise FeatureMigrationPendingError(
                    "Client feedback proposals table is unavailable until database migrations complete."
                )
            props_resp.raise_for_status()

            responses_by_id, links_by_id = self._fetch_owned_responses_and_links(
                client, user, project_id
            )
            incorporated_by_proposal: Dict[str, str] = {}
            links_fb_resp = client.get(
                f"{self.base_rest_url}/project_revision_feedback_links",
                headers=self._headers(user),
                params={
                    "project_id": f"eq.{project_id}",
                    "owner_id": f"eq.{user.user_id}",
                    "link_status": "eq.approved",
                    "select": "proposal_id,revision_id",
                },
            )
            if links_fb_resp.status_code in (401, 403):
                raise ProjectForbiddenError("Permission denied reading proposal revision lineage.")
            if links_fb_resp.status_code == 200:
                for lrow in links_fb_resp.json() or []:
                    if lrow.get("proposal_id") and lrow.get("revision_id"):
                        incorporated_by_proposal[str(lrow["proposal_id"])] = str(
                            lrow["revision_id"]
                        )
            return (
                [
                    r
                    for r in (batches_resp.json() or [])
                    if str(r.get("owner_id")) == user.user_id
                    and str(r.get("project_id")) == project_id
                ],
                [
                    r
                    for r in (br_resp.json() or [])
                    if str(r.get("owner_id")) == user.user_id
                    and str(r.get("project_id")) == project_id
                ],
                [
                    r
                    for r in (props_resp.json() or [])
                    if str(r.get("owner_id")) == user.user_id
                    and str(r.get("project_id")) == project_id
                ],
                responses_by_id,
                links_by_id,
                incorporated_by_proposal,
            )

    def list_feedback_batches(
        self, user: AuthenticatedUser, project_id: str
    ) -> FeedbackBatchListResponse:
        self.get_project(user, project_id)
        try:
            batch_rows, br_rows, prop_rows, responses_by_id, _, incorporated_by_proposal = (
                self._fetch_feedback_state(user, project_id)
            )
        except (ProjectForbiddenError, ProjectNotFoundError, FeatureMigrationPendingError):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to load feedback analysis history from cloud storage."
            ) from exc

        resp_ids_by_batch: Dict[str, List[str]] = {}
        for br in br_rows:
            resp_ids_by_batch.setdefault(str(br["batch_id"]), []).append(str(br["response_id"]))

        props_by_batch: Dict[str, List[FeedbackProposalRecord]] = {}
        for prow in prop_rows:
            prec = _row_to_feedback_proposal(
                prow,
                responses_by_id=responses_by_id,
                incorporated_by_proposal=incorporated_by_proposal,
            )
            props_by_batch.setdefault(prec.batch_id, []).append(prec)

        summaries = [
            _row_to_feedback_batch_summary(
                brow,
                response_ids=resp_ids_by_batch.get(str(brow["id"]), []),
                proposals=props_by_batch.get(str(brow["id"]), []),
            )
            for brow in batch_rows
        ]
        return FeedbackBatchListResponse(project_id=project_id, batches=summaries)

    def get_feedback_batch(
        self, user: AuthenticatedUser, project_id: str, batch_id: str
    ) -> FeedbackBatchDetailResponse:
        self.get_project(user, project_id)
        try:
            batch_rows, br_rows, prop_rows, responses_by_id, links_by_id, incorporated_by_proposal = (
                self._fetch_feedback_state(user, project_id)
            )
        except (ProjectForbiddenError, ProjectNotFoundError, FeatureMigrationPendingError):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to load feedback analysis batch details."
            ) from exc

        target_batch = next((b for b in batch_rows if str(b["id"]) == batch_id), None)
        if target_batch is None:
            raise FeedbackNotFoundError(f"Feedback batch '{batch_id}' was not found.")

        batch_resp_ids = [
            str(br["response_id"]) for br in br_rows if str(br["batch_id"]) == batch_id
        ]
        source_responses: List[SourceFeedbackResponseRecord] = []
        for rid in batch_resp_ids:
            rrow = responses_by_id.get(rid)
            if rrow is None:
                continue
            link = links_by_id.get(str(rrow["review_link_id"])) or {}
            source_responses.append(
                SourceFeedbackResponseRecord(
                    id=str(rrow["id"]),
                    review_link_id=str(rrow["review_link_id"]),
                    project_id=str(rrow["project_id"]),
                    snapshot_hash=str(rrow["snapshot_hash"]),
                    snapshot_version=int(link.get("snapshot_version") or 1),
                    response_type=rrow["response_type"],
                    client_display_name=str(rrow.get("client_display_name") or ""),
                    comment=str(rrow.get("comment") or ""),
                    target_item_type=rrow.get("target_item_type") or "overall",
                    target_item_id=rrow.get("target_item_id"),
                    created_at=str(rrow.get("created_at") or _utc_now_iso()),
                )
            )
        batch_proposals = [
            _row_to_feedback_proposal(
                prow,
                responses_by_id=responses_by_id,
                incorporated_by_proposal=incorporated_by_proposal,
            )
            for prow in prop_rows
            if str(prow["batch_id"]) == batch_id
        ]
        summary = _row_to_feedback_batch_summary(
            target_batch,
            response_ids=batch_resp_ids,
            proposals=batch_proposals,
        )
        return FeedbackBatchDetailResponse(
            batch=summary,
            source_responses=source_responses,
            proposals=batch_proposals,
        )

    def list_feedback_proposals(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        batch_id: Optional[str] = None,
        status: Optional[str] = None,
    ) -> FeedbackProposalListResponse:
        self.get_project(user, project_id)
        try:
            _, _, prop_rows, responses_by_id, _, incorporated_by_proposal = (
                self._fetch_feedback_state(user, project_id)
            )
        except (ProjectForbiddenError, ProjectNotFoundError, FeatureMigrationPendingError):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to load feedback proposals from cloud storage."
            ) from exc

        filtered: List[FeedbackProposalRecord] = []
        for prow in prop_rows:
            if batch_id and str(prow["batch_id"]) != batch_id:
                continue
            if status and str(prow["owner_status"]) != status:
                continue
            filtered.append(
                _row_to_feedback_proposal(
                    prow,
                    responses_by_id=responses_by_id,
                    incorporated_by_proposal=incorporated_by_proposal,
                )
            )
        return FeedbackProposalListResponse(project_id=project_id, proposals=filtered)

    def triage_feedback_proposal(
        self,
        user: AuthenticatedUser,
        project_id: str,
        proposal_id: str,
        payload: FeedbackProposalTriageRequest,
    ) -> FeedbackProposalRecord:
        is_edited = payload.status == "edited"
        p_edited_title = payload.edited_title if is_edited else None
        p_edited_description = (
            payload.edited_description
            if is_edited and "edited_description" in payload.model_fields_set
            else None
        )
        p_confirmation_note: Optional[str] = None
        if "confirmation_note" in payload.model_fields_set:
            if is_edited and payload.confirmation_note is not None:
                p_confirmation_note = payload.confirmation_note
            elif not is_edited and payload.confirmation_note:
                p_confirmation_note = payload.confirmation_note

        p_linked_decision_id: Optional[str] = None
        if "linked_decision_id" in payload.model_fields_set:
            if is_edited:
                p_linked_decision_id = (
                    payload.linked_decision_id
                    if payload.linked_decision_id is not None
                    else ""
                )
            elif payload.linked_decision_id is not None:
                p_linked_decision_id = payload.linked_decision_id

        data = self._invoke_owner_rpc(
            user,
            "triage_feedback_proposal",
            {
                "p_project_id": project_id,
                "p_proposal_id": proposal_id,
                "p_status": payload.status,
                "p_edited_title": p_edited_title,
                "p_edited_description": p_edited_description,
                "p_confirmation_note": p_confirmation_note,
                "p_linked_decision_id": p_linked_decision_id,
            },
            project_id=project_id,
            default_msg="Unable to update feedback proposal decision.",
        )
        responses_by_id: Dict[str, Dict[str, Any]] = {}
        try:
            with self._client() as client:
                responses_by_id, _ = self._fetch_owned_responses_and_links(
                    client, user, project_id
                )
        except Exception:
            responses_by_id = {}
        return _row_to_feedback_proposal(data, responses_by_id=responses_by_id)

    def create_feedback_revision_draft(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        batch_id: str,
        proposal_ids: List[str],
        base_project_version: int,
        base_state_hash: str,
        snapshot_schema_version: int,
        snapshot_state: PersistedProjectStatePayload,
        label: str = "",
        replace_existing_draft: bool = False,
        snapshot_project_name: Optional[str] = None,
        review_metadata: Optional[Dict[str, Any]] = None,
    ) -> ProjectRevisionRecord:
        if snapshot_schema_version != 1:
            raise RevisionValidationError(
                f"Unsupported snapshot_schema_version ({snapshot_schema_version}). Current supported schema_version is 1.",
                code="UNSUPPORTED_SCHEMA_VERSION",
            )
        meta = _derive_metadata(snapshot_state, snapshot_project_name)
        data = self._invoke_owner_rpc(
            user,
            "create_feedback_revision_draft",
            {
                "p_project_id": project_id,
                "p_batch_id": batch_id,
                "p_proposal_ids": list(proposal_ids),
                "p_base_project_version": base_project_version,
                "p_base_state_hash": base_state_hash,
                "p_snapshot_schema_version": snapshot_schema_version,
                "p_snapshot_state": snapshot_state.model_dump(mode="json"),
                "p_label": label.strip()[:200],
                "p_replace_existing_draft": replace_existing_draft,
                "p_snapshot_project_name": (
                    snapshot_project_name.strip()[:200]
                    if snapshot_project_name and snapshot_project_name.strip()
                    else None
                ),
                "p_snapshot_project_type": meta["project_type"],
                "p_snapshot_snippet": meta["snippet"],
                "p_snapshot_readiness_score": meta["readiness_score"],
                "p_snapshot_readiness_classification": meta["readiness_classification"],
                "p_snapshot_unresolved_decisions": meta["unresolved_decisions"],
                "p_snapshot_total_decisions": meta["total_decisions"],
                "p_review_metadata": review_metadata or {},
            },
            project_id=project_id,
            default_msg="Unable to create feedback revision draft.",
        )
        rev_row = data.get("revision") if isinstance(data, dict) else data
        return _row_to_revision_record(rev_row)

    def get_revision_compare_context(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
    ) -> RevisionCompareResponse:
        project = self.get_project(user, project_id)
        revision = self.get_revision(user, project_id, revision_id)
        parent_revision: Optional[ProjectRevisionRecord] = None
        if revision.base_snapshot_state is None and revision.parent_revision_id:
            try:
                parent_revision = self.get_revision(
                    user, project_id, revision.parent_revision_id
                )
            except RevisionNotFoundError:
                parent_revision = None

        try:
            with self._client() as client:
                links_fb_resp = client.get(
                    f"{self.base_rest_url}/project_revision_feedback_links",
                    headers=self._headers(user),
                    params={
                        "revision_id": f"eq.{revision_id}",
                        "project_id": f"eq.{project_id}",
                        "owner_id": f"eq.{user.user_id}",
                        "select": "proposal_id,batch_id,source_response_id,link_status",
                    },
                )
                if links_fb_resp.status_code in (401, 403):
                    raise ProjectForbiddenError(
                        "Permission denied reading revision proposal lineage."
                    )
                if _detect_missing_schema_error(links_fb_resp):
                    self.invalidate_schema_capabilities_cache()
                    raise FeatureMigrationPendingError(
                        "Revision feedback lineage table is unavailable until database migrations complete."
                    )
                links_fb_resp.raise_for_status()
                lineage_rows = [
                    r
                    for r in (links_fb_resp.json() or [])
                    if r.get("proposal_id")
                ]

                props_resp = client.get(
                    f"{self.base_rest_url}/feedback_proposals",
                    headers=self._headers(user),
                    params={
                        "project_id": f"eq.{project_id}",
                        "owner_id": f"eq.{user.user_id}",
                        "select": "*",
                        "order": "created_at.asc",
                    },
                )
                if props_resp.status_code in (401, 403):
                    raise ProjectForbiddenError(
                        "Permission denied reading project feedback proposals."
                    )
                if _detect_missing_schema_error(props_resp):
                    self.invalidate_schema_capabilities_cache()
                    raise FeatureMigrationPendingError(
                        "Feedback proposals table is unavailable until database migrations complete."
                    )
                props_resp.raise_for_status()

                rl_resp = client.get(
                    f"{self.base_rest_url}/client_review_links",
                    headers=self._headers(user),
                    params={
                        "project_id": f"eq.{project_id}",
                        "owner_id": f"eq.{user.user_id}",
                        "select": "id,project_id,owner_id,snapshot_version,snapshot_hash,created_at,expires_at,revoked_at",
                    },
                )
                if rl_resp.status_code in (401, 403):
                    raise ProjectForbiddenError(
                        "Permission denied reading project review links."
                    )
                rl_resp.raise_for_status()

                responses_raw, _ = self._fetch_owned_responses_and_links(
                    client, user, project_id
                )
                approved_lineage_resp = client.get(
                    f"{self.base_rest_url}/project_revision_feedback_links",
                    headers=self._headers(user),
                    params={
                        "project_id": f"eq.{project_id}",
                        "owner_id": f"eq.{user.user_id}",
                        "link_status": "eq.approved",
                        "select": "proposal_id,revision_id",
                    },
                )
                incorporated_by_proposal: Dict[str, str] = {}
                if approved_lineage_resp.status_code == 200:
                    for ar in approved_lineage_resp.json() or []:
                        if ar.get("proposal_id") and ar.get("revision_id"):
                            incorporated_by_proposal[str(ar["proposal_id"])] = str(
                                ar["revision_id"]
                            )
        except (
            ProjectForbiddenError,
            ProjectNotFoundError,
            RevisionNotFoundError,
            FeatureMigrationPendingError,
        ):
            raise
        except Exception as exc:
            raise ProjectStoreUnavailableError(
                "Unable to load revision comparison context from cloud storage."
            ) from exc

        review_links_by_id: Dict[str, ComparisonReviewLinkSummary] = {}
        for rl in rl_resp.json() or []:
            if (
                str(rl.get("owner_id")) == user.user_id
                and str(rl.get("project_id")) == project_id
            ):
                lid = str(rl["id"])
                review_links_by_id[lid] = ComparisonReviewLinkSummary(
                    id=lid,
                    snapshot_version=int(rl.get("snapshot_version") or 1),
                    snapshot_hash=str(rl.get("snapshot_hash") or ""),
                    created_at=str(rl.get("created_at") or _utc_now_iso()),
                    expires_at=str(rl.get("expires_at") or _utc_now_iso()),
                    revoked_at=(str(rl["revoked_at"]) if rl.get("revoked_at") else None),
                )

        responses_by_id: Dict[str, SourceFeedbackResponseRecord] = {}
        for rid, rrow in responses_raw.items():
            link_id = str(rrow.get("review_link_id") or "")
            link_summary = review_links_by_id.get(link_id)
            if (
                link_summary is None
                or link_summary.snapshot_hash != str(rrow.get("snapshot_hash") or "")
            ):
                continue
            responses_by_id[rid] = SourceFeedbackResponseRecord(
                id=str(rrow["id"]),
                review_link_id=link_id,
                project_id=str(rrow["project_id"]),
                snapshot_hash=str(rrow["snapshot_hash"]),
                snapshot_version=link_summary.snapshot_version,
                response_type=rrow["response_type"],
                client_display_name=str(rrow.get("client_display_name") or ""),
                comment=str(rrow.get("comment") or ""),
                target_item_type=rrow.get("target_item_type") or "overall",
                target_item_id=rrow.get("target_item_id"),
                created_at=str(rrow.get("created_at") or _utc_now_iso()),
            )

        proposals_by_id: Dict[str, FeedbackProposalRecord] = {}
        for prow in props_resp.json() or []:
            if (
                str(prow.get("owner_id")) != user.user_id
                or str(prow.get("project_id")) != project_id
            ):
                continue
            prec = _row_to_feedback_proposal(
                prow,
                responses_by_id=responses_raw,
                incorporated_by_proposal=incorporated_by_proposal,
            )
            proposals_by_id[prec.id] = prec

        lineage_ids = [str(lr["proposal_id"]) for lr in lineage_rows]
        return _build_revision_compare_response(
            project=project,
            revision=revision,
            parent_revision=parent_revision,
            lineage_proposal_ids=lineage_ids,
            proposals_by_id=proposals_by_id,
            responses_by_id=responses_by_id,
            review_links_by_id=review_links_by_id,
        )


class InMemoryProjectStore(BaseProjectStore):
    """Thread-safe in-memory project store used exclusively by automated tests."""

    def __init__(
        self, *, simulated_capabilities: Optional[Dict[str, Any]] = None
    ) -> None:
        self._lock = threading.Lock()
        self._simulated_capabilities = simulated_capabilities
        self._profiles: Dict[str, UserProfileResponse] = {}
        self._projects: Dict[str, Dict[str, Any]] = {}
        self._revisions: Dict[str, Dict[str, Any]] = {}
        self._review_links: Dict[str, Dict[str, Any]] = {}
        self._review_responses: List[Dict[str, Any]] = []
        self._feedback_batches: Dict[str, Dict[str, Any]] = {}
        self._feedback_batch_responses: List[Dict[str, Any]] = []
        self._feedback_proposals: Dict[str, Dict[str, Any]] = {}
        self._revision_feedback_links: List[Dict[str, Any]] = []

    def get_schema_capabilities(self, *, force_refresh: bool = False) -> Dict[str, Any]:
        if self._simulated_capabilities is not None:
            return build_schema_capability_report(
                self._simulated_capabilities,
                probe_available=bool(self._simulated_capabilities.get("probe_available", True)),
                diagnostic_code=str(
                    self._simulated_capabilities.get("diagnostic_code")
                    or "FEATURE_MIGRATION_PENDING"
                ),
            )
        return copy.deepcopy(DEFAULT_FULL_SCHEMA_CAPABILITIES)

    def ensure_profile(self, user: AuthenticatedUser) -> UserProfileResponse:
        with self._lock:
            existing = self._profiles.get(user.user_id)
            if existing is not None:
                return existing
            profile = UserProfileResponse(
                id=user.user_id,
                email=user.email,
                display_name=(
                    user.email.split("@", 1)[0] if user.email else user.user_id[:8]
                ),
                created_at=_utc_now_iso(),
            )
            self._profiles[user.user_id] = profile
            return profile

    def list_projects(self, user: AuthenticatedUser) -> List[CloudProjectSummary]:
        with self._lock:
            rows = [
                _row_to_summary(row)
                for row in self._projects.values()
                if row["owner_id"] == user.user_id
            ]
        rows.sort(key=lambda item: item.updated_at, reverse=True)
        return rows

    def get_project(
        self, user: AuthenticatedUser, project_id: str
    ) -> CloudProjectRecord:
        with self._lock:
            row = self._projects.get(project_id)
        if row is None:
            raise ProjectNotFoundError(f"Project '{project_id}' was not found.")
        if row["owner_id"] != user.user_id:
            raise ProjectForbiddenError("You do not have access to this project.")
        return _row_to_record(row)

    def save_project(
        self,
        user: AuthenticatedUser,
        project_id: str,
        payload: ProjectCreateOrUpdateRequest,
    ) -> CloudProjectRecord:
        if payload.owner_id and payload.owner_id != user.user_id:
            raise ProjectForbiddenError(
                "Project ownership cannot be assigned to another user."
            )

        meta = _derive_metadata(payload.state, payload.project_name)
        now_iso = _utc_now_iso()
        serialized_state = payload.state.model_copy(
            update={"updatedAt": payload.state.updatedAt or now_iso}
        ).model_dump(mode="json")

        with self._lock:
            existing = self._projects.get(project_id)
            if existing is not None and existing["owner_id"] != user.user_id:
                raise ProjectForbiddenError("You do not have access to this project.")

            if payload.expected_version is None:
                if existing is not None:
                    raise ProjectVersionConflictError(
                        "Project already exists in cloud storage.",
                        server_project=_row_to_record(existing),
                    )
                state_copy = copy.deepcopy(serialized_state)
                state_hash = _compute_canonical_state_hash(
                    payload.schema_version, state_copy
                )
                rev_id = f"rev_{uuid.uuid4().hex}"
                row = {
                    "id": project_id,
                    "owner_id": user.user_id,
                    "project_name": meta["project_name"],
                    "project_type": meta["project_type"],
                    "snippet": meta["snippet"],
                    "schema_version": payload.schema_version,
                    "version": 1,
                    "state_hash": state_hash,
                    "current_revision_id": rev_id,
                    "readiness_score": meta["readiness_score"],
                    "readiness_classification": meta["readiness_classification"],
                    "unresolved_decisions": meta["unresolved_decisions"],
                    "total_decisions": meta["total_decisions"],
                    "is_example": payload.is_example,
                    "state": state_copy,
                    "created_at": now_iso,
                    "updated_at": now_iso,
                }
                rev_row = {
                    "id": rev_id,
                    "project_id": project_id,
                    "owner_id": user.user_id,
                    "revision_number": 1,
                    "revision_kind": "initial",
                    "status": "approved",
                    "label": "Initial Approved Revision",
                    "snapshot_project_name": meta["project_name"],
                    "snapshot_project_type": meta["project_type"],
                    "snapshot_snippet": meta["snippet"],
                    "snapshot_readiness_score": meta["readiness_score"],
                    "snapshot_readiness_classification": meta["readiness_classification"],
                    "snapshot_unresolved_decisions": meta["unresolved_decisions"],
                    "snapshot_total_decisions": meta["total_decisions"],
                    "parent_revision_id": None,
                    "restored_from_revision_id": None,
                    "base_project_version": 1,
                    "base_state_hash": state_hash,
                    "snapshot_schema_version": payload.schema_version,
                    "snapshot_state": copy.deepcopy(state_copy),
                    "snapshot_hash": state_hash,
                    "created_at": now_iso,
                    "approved_at": now_iso,
                    "approved_by": user.user_id,
                    "discarded_at": None,
                    "discarded_by": None,
                }
                self._projects[project_id] = row
                self._revisions[rev_id] = rev_row
                return _row_to_record(row)

            if existing is None:
                raise ProjectNotFoundError(f"Project '{project_id}' was not found.")
            if int(existing["version"]) != payload.expected_version:
                raise ProjectVersionConflictError(
                    f"Cloud project is at version {existing['version']} (expected {payload.expected_version}).",
                    server_project=_row_to_record(existing),
                )
            existing_schema_version = int(existing["schema_version"])
            next_state = copy.deepcopy(serialized_state)
            next_hash = _compute_canonical_state_hash(
                existing_schema_version, next_state
            )
            updated = {
                **existing,
                "project_name": meta["project_name"],
                "project_type": meta["project_type"],
                "snippet": meta["snippet"],
                "schema_version": existing_schema_version,
                "version": payload.expected_version + 1,
                "state_hash": next_hash,
                "readiness_score": meta["readiness_score"],
                "readiness_classification": meta["readiness_classification"],
                "unresolved_decisions": meta["unresolved_decisions"],
                "total_decisions": meta["total_decisions"],
                "state": next_state,
                "updated_at": now_iso,
            }
            self._projects[project_id] = updated
            return _row_to_record(updated)

    def delete_project(self, user: AuthenticatedUser, project_id: str) -> None:
        with self._lock:
            existing = self._projects.get(project_id)
            if existing is None:
                raise ProjectNotFoundError(f"Project '{project_id}' was not found.")
            if existing["owner_id"] != user.user_id:
                raise ProjectForbiddenError("You do not have access to this project.")
            del self._projects[project_id]
            for rid in [
                k for k, rev in self._revisions.items() if rev["project_id"] == project_id
            ]:
                del self._revisions[rid]
            removed_link_ids = {
                lid for lid, lrow in self._review_links.items() if lrow["project_id"] == project_id
            }
            for lid in removed_link_ids:
                del self._review_links[lid]
            self._review_responses = [
                r for r in self._review_responses if r["review_link_id"] not in removed_link_ids
            ]
            for bid in [
                k for k, b in self._feedback_batches.items() if b["project_id"] == project_id
            ]:
                del self._feedback_batches[bid]
            self._feedback_batch_responses = [
                r for r in self._feedback_batch_responses if r["project_id"] != project_id
            ]
            for pid in [
                k for k, p in self._feedback_proposals.items() if p["project_id"] == project_id
            ]:
                del self._feedback_proposals[pid]
            self._revision_feedback_links = [
                l for l in self._revision_feedback_links if l["project_id"] != project_id
            ]

    def list_review_links(
        self, user: AuthenticatedUser, project_id: str
    ) -> ProjectReviewLinksListResponse:
        project = self.get_project(user, project_id)
        with self._lock:
            link_rows = [
                dict(row)
                for row in self._review_links.values()
                if row["project_id"] == project_id and row["owner_id"] == user.user_id
            ]
            resp_rows = [
                dict(r) for r in self._review_responses if r["project_id"] == project_id
            ]
        link_rows.sort(key=lambda r: r["created_at"], reverse=True)
        by_link: Dict[str, List[ClientReviewResponseItem]] = {}
        for rrow in resp_rows:
            item = _row_to_owner_response(rrow)
            by_link.setdefault(item.review_link_id, []).append(item)
        return ProjectReviewLinksListResponse(
            project_id=project.id,
            current_project_version=project.version,
            review_links=[
                _row_to_owner_review_record(
                    row,
                    current_project_version=project.version,
                    responses=by_link.get(row["id"], []),
                )
                for row in link_rows
            ],
        )

    def create_review_link(
        self,
        user: AuthenticatedUser,
        project_id: str,
        payload: CreateReviewLinkRequest,
    ) -> CreateReviewLinkResponse:
        project = self.get_project(user, project_id)
        snapshot, snapshot_hash = build_allowlisted_review_snapshot(project, payload)
        raw_token, token_hash = generate_review_token()
        review_id = f"rev_{uuid.uuid4().hex[:16]}"
        now_dt = datetime.now(timezone.utc)
        now_iso = now_dt.isoformat()
        expires_iso = (now_dt + timedelta(days=payload.expires_in_days)).isoformat()

        row = {
            "id": review_id,
            "project_id": project.id,
            "owner_id": user.user_id,
            "token_hash": token_hash,
            "snapshot_version": project.version,
            "snapshot_hash": snapshot_hash,
            "snapshot_payload": snapshot.model_dump(mode="json"),
            "status": "pending",
            "expires_at": expires_iso,
            "revoked_at": None,
            "replaced_by_id": None,
            "latest_response_at": None,
            "created_at": now_iso,
            "updated_at": now_iso,
        }
        with self._lock:
            if payload.revoke_existing_active:
                for existing in self._review_links.values():
                    if (
                        existing["project_id"] == project.id
                        and existing["owner_id"] == user.user_id
                        and existing["revoked_at"] is None
                    ):
                        existing["revoked_at"] = now_iso
                        existing["replaced_by_id"] = review_id
                        existing["updated_at"] = now_iso
            self._review_links[review_id] = row

        record = _row_to_owner_review_record(
            row,
            current_project_version=project.version,
            responses=[],
        )
        return CreateReviewLinkResponse(
            review_link=record,
            raw_token=raw_token,
            share_fragment_path=f"/review#token={raw_token}",
        )

    def revoke_review_link(
        self,
        user: AuthenticatedUser,
        project_id: str,
        review_id: str,
    ) -> OwnerReviewLinkRecord:
        project = self.get_project(user, project_id)
        now_iso = _utc_now_iso()
        with self._lock:
            row = self._review_links.get(review_id)
            if row is None or row["project_id"] != project.id or row["owner_id"] != user.user_id:
                raise ReviewNotFoundError(f"Review link '{review_id}' was not found.")
            row["revoked_at"] = now_iso
            row["updated_at"] = now_iso
            responses = [
                _row_to_owner_response(r)
                for r in self._review_responses
                if r["review_link_id"] == review_id
            ]
            row_copy = dict(row)
        return _row_to_owner_review_record(
            row_copy,
            current_project_version=project.version,
            responses=responses,
        )

    def mark_review_response_applied(
        self,
        user: AuthenticatedUser,
        project_id: str,
        review_id: str,
        response_id: str,
    ) -> ClientReviewResponseItem:
        self.get_project(user, project_id)
        now_iso = _utc_now_iso()
        with self._lock:
            target = next(
                (
                    r
                    for r in self._review_responses
                    if r["id"] == response_id
                    and r["review_link_id"] == review_id
                    and r["project_id"] == project_id
                ),
                None,
            )
            if target is None:
                raise ReviewNotFoundError("Client review response was not found.")
            target["applied_to_ledger"] = True
            target["applied_at"] = now_iso
            return _row_to_owner_response(dict(target))

    def get_public_review(self, token_hash: str) -> PublicReviewInspectResponse:
        now_dt = datetime.now(timezone.utc)
        with self._lock:
            row = next(
                (r for r in self._review_links.values() if r["token_hash"] == token_hash),
                None,
            )
            if (
                row is None
                or row["revoked_at"] is not None
                or _parse_iso_utc(row["expires_at"]) <= now_dt
            ):
                raise ReviewUnavailableError(
                    "This client review link is invalid, expired, or has been revoked."
                )
            proj = self._projects.get(row["project_id"])
            latest_version = int(proj["version"]) if proj else int(row["snapshot_version"])
            responses = [
                PublicClientReviewResponseItem(
                    id=r["id"],
                    review_link_id=r["review_link_id"],
                    snapshot_hash=r["snapshot_hash"],
                    response_type=r["response_type"],
                    client_display_name=r["client_display_name"],
                    comment=r["comment"],
                    target_item_type=r["target_item_type"],
                    target_item_id=r["target_item_id"],
                    created_at=r["created_at"],
                )
                for r in self._review_responses
                if r["review_link_id"] == row["id"]
            ]
            return PublicReviewInspectResponse(
                review_id=row["id"],
                status=row["status"],
                snapshot_version=int(row["snapshot_version"]),
                snapshot_hash=row["snapshot_hash"],
                snapshot_is_latest=(latest_version == int(row["snapshot_version"])),
                expires_at=row["expires_at"],
                created_at=row["created_at"],
                latest_response_at=row["latest_response_at"],
                snapshot_payload=ClientReviewSnapshotPayload.model_validate(
                    row["snapshot_payload"]
                ),
                responses=responses,
            )

    def submit_public_review(
        self, token_hash: str, payload: PublicReviewSubmitRequest
    ) -> PublicReviewSubmitResponse:
        now_dt = datetime.now(timezone.utc)
        now_iso = now_dt.isoformat()
        clean_name = payload.client_display_name.strip()[:100]
        clean_comment = payload.comment.strip()[:4000]
        target_type = payload.target_item_type
        target_id = (payload.target_item_id or "").strip()[:120] or None
        sub_key = (payload.submission_key or "").strip()[:120] or None

        if payload.response_type in ("request_changes", "comment") and len(clean_comment) < 3:
            raise ReviewValidationError(
                "Please provide a meaningful written comment or change explanation (at least 3 characters).",
                code="COMMENT_REQUIRED",
            )

        with self._lock:
            row = next(
                (r for r in self._review_links.values() if r["token_hash"] == token_hash),
                None,
            )
            if (
                row is None
                or row["revoked_at"] is not None
                or _parse_iso_utc(row["expires_at"]) <= now_dt
            ):
                raise ReviewUnavailableError(
                    "This client review link is invalid, expired, or has been revoked."
                )

            snap = row["snapshot_payload"]
            if target_type == "overall":
                target_id = None
            else:
                if not target_id:
                    raise ReviewValidationError(
                        "Target item identifier is required for item-specific feedback.",
                        code="INVALID_TARGET_ITEM",
                    )
                bucket_key = {
                    "requirement": "requirements",
                    "deliverable": "deliverables",
                    "decision": "decisions_for_review",
                }[target_type]
                valid_ids = {str(item.get("id")) for item in snap.get(bucket_key, [])}
                if target_id not in valid_ids:
                    raise ReviewValidationError(
                        "Target item is not part of this shared review snapshot.",
                        code="INVALID_TARGET_ITEM",
                    )

            if sub_key:
                dup = next(
                    (
                        r
                        for r in self._review_responses
                        if r["review_link_id"] == row["id"]
                        and r.get("submission_key") == sub_key
                    ),
                    None,
                )
                if dup is not None:
                    if (
                        dup["response_type"] != payload.response_type
                        or dup["client_display_name"] != clean_name
                        or dup["comment"] != clean_comment
                        or dup["target_item_type"] != target_type
                        or (dup["target_item_id"] or "") != (target_id or "")
                    ):
                        raise ReviewIdempotencyConflictError(
                            "This submission key was already used for a different review response."
                        )
                    return PublicReviewSubmitResponse(
                        ok=True,
                        duplicate=True,
                        review_status=row["status"],
                        response=PublicClientReviewResponseItem(
                            id=dup["id"],
                            review_link_id=dup["review_link_id"],
                            snapshot_hash=dup["snapshot_hash"],
                            response_type=dup["response_type"],
                            client_display_name=dup["client_display_name"],
                            comment=dup["comment"],
                            target_item_type=dup["target_item_type"],
                            target_item_id=dup["target_item_id"],
                            created_at=dup["created_at"],
                        ),
                    )

            new_id = f"resp_{uuid.uuid4().hex}"
            new_resp = {
                "id": new_id,
                "review_link_id": row["id"],
                "project_id": row["project_id"],
                "snapshot_hash": row["snapshot_hash"],
                "response_type": payload.response_type,
                "client_display_name": clean_name,
                "comment": clean_comment,
                "target_item_type": target_type,
                "target_item_id": target_id,
                "submission_key": sub_key,
                "applied_to_ledger": False,
                "applied_at": None,
                "created_at": now_iso,
            }
            self._review_responses.append(new_resp)

            if payload.response_type == "approve_scope":
                row["status"] = "approved"
            elif payload.response_type == "request_changes":
                row["status"] = "changes_requested"
            elif row["status"] == "pending":
                row["status"] = "commented"
            row["latest_response_at"] = now_iso
            row["updated_at"] = now_iso

            return PublicReviewSubmitResponse(
                ok=True,
                duplicate=False,
                review_status=row["status"],
                response=PublicClientReviewResponseItem(
                    id=new_resp["id"],
                    review_link_id=new_resp["review_link_id"],
                    snapshot_hash=new_resp["snapshot_hash"],
                    response_type=new_resp["response_type"],
                    client_display_name=new_resp["client_display_name"],
                    comment=new_resp["comment"],
                    target_item_type=new_resp["target_item_type"],
                    target_item_id=new_resp["target_item_id"],
                    created_at=new_resp["created_at"],
                ),
            )

    def migrate_projects(
        self,
        user: AuthenticatedUser,
        items: List[PersistedProjectStatePayload],
    ) -> ProjectMigrationResponse:
        return _execute_migration(self, user, items)

    def _require_owned_project_locked(
        self, user: AuthenticatedUser, project_id: str
    ) -> Dict[str, Any]:
        project = self._projects.get(project_id)
        if project is None:
            raise ProjectNotFoundError(f"Project '{project_id}' was not found.")
        if project["owner_id"] != user.user_id:
            raise ProjectForbiddenError("You do not have access to this project.")
        return project

    def _next_revision_number_locked(self, project_id: str) -> int:
        nums = [
            int(r["revision_number"])
            for r in self._revisions.values()
            if r["project_id"] == project_id
        ]
        return max(nums, default=0) + 1

    def list_revisions(
        self, user: AuthenticatedUser, project_id: str
    ) -> ProjectRevisionListResponse:
        with self._lock:
            project = self._require_owned_project_locked(user, project_id)
            rows = [
                dict(r)
                for r in self._revisions.values()
                if r["project_id"] == project_id and r["owner_id"] == user.user_id
            ]
            current_rev_id = project.get("current_revision_id")
            current_ver = int(project["version"])
        rows.sort(key=lambda item: int(item["revision_number"]), reverse=True)
        return ProjectRevisionListResponse(
            project_id=project_id,
            current_revision_id=current_rev_id,
            current_project_version=current_ver,
            revisions=[_row_to_revision_summary(r) for r in rows],
        )

    def get_revision(
        self, user: AuthenticatedUser, project_id: str, revision_id: str
    ) -> ProjectRevisionRecord:
        with self._lock:
            self._require_owned_project_locked(user, project_id)
            rev = self._revisions.get(revision_id)
            if rev is None or rev["project_id"] != project_id:
                raise RevisionNotFoundError(f"Revision '{revision_id}' was not found.")
            if rev["owner_id"] != user.user_id:
                raise ProjectForbiddenError("You do not have access to this revision.")
            return _row_to_revision_record(copy.deepcopy(rev))

    def create_manual_checkpoint(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        expected_version: int,
        label: str = "",
    ) -> ProjectRevisionMutationResponse:
        now_iso = _utc_now_iso()
        clean_label = label.strip()[:200]
        with self._lock:
            project = self._require_owned_project_locked(user, project_id)
            if int(project["version"]) != expected_version:
                raise ProjectVersionConflictError(
                    f"Cloud project is at version {project['version']} (expected {expected_version}).",
                    server_project=_row_to_record(project),
                )
            next_num = self._next_revision_number_locked(project_id)
            rev_id = f"rev_{uuid.uuid4().hex}"
            state_hash = str(
                project.get("state_hash")
                or _compute_canonical_state_hash(int(project["schema_version"]), project["state"])
            )
            rev_row = {
                "id": rev_id,
                "project_id": project_id,
                "owner_id": user.user_id,
                "revision_number": next_num,
                "revision_kind": "manual_checkpoint",
                "status": "approved",
                "label": clean_label or f"Saved Milestone #{next_num}",
                "snapshot_project_name": project["project_name"],
                "snapshot_project_type": str(project.get("project_type") or ""),
                "snapshot_snippet": str(project.get("snippet") or ""),
                "snapshot_readiness_score": int(project.get("readiness_score") or 0),
                "snapshot_readiness_classification": str(project.get("readiness_classification") or "Not Ready"),
                "snapshot_unresolved_decisions": int(project.get("unresolved_decisions") or 0),
                "snapshot_total_decisions": int(project.get("total_decisions") or 0),
                "parent_revision_id": project.get("current_revision_id"),
                "restored_from_revision_id": None,
                "base_project_version": int(project["version"]),
                "base_state_hash": state_hash,
                "base_snapshot_schema_version": int(project["schema_version"]),
                "base_snapshot_state": copy.deepcopy(project["state"]),
                "base_project_metadata": _baseline_meta_from_project_dict(
                    project, state_hash=state_hash
                ),
                "review_metadata": {},
                "snapshot_schema_version": int(project["schema_version"]),
                "snapshot_state": copy.deepcopy(project["state"]),
                "snapshot_hash": state_hash,
                "created_at": now_iso,
                "approved_at": now_iso,
                "approved_by": user.user_id,
                "discarded_at": None,
                "discarded_by": None,
            }
            updated_project = {
                **project,
                "current_revision_id": rev_id,
                "version": int(project["version"]) + 1,
                "state_hash": state_hash,
                "updated_at": now_iso,
            }
            self._revisions[rev_id] = rev_row
            self._projects[project_id] = updated_project
            return ProjectRevisionMutationResponse(
                project=_row_to_record(updated_project),
                revision=_row_to_revision_summary(rev_row),
            )

    def create_revision_draft(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        base_project_version: int,
        base_state_hash: str,
        snapshot_schema_version: int,
        snapshot_state: PersistedProjectStatePayload,
        label: str = "",
        revision_kind: str = "feedback_rerun",
        replace_existing_draft: bool = False,
        snapshot_project_name: Optional[str] = None,
    ) -> ProjectRevisionSummary:
        if revision_kind not in ("manual_checkpoint", "feedback_rerun"):
            raise RevisionValidationError("Unsupported draft revision kind.")
        if snapshot_schema_version != 1:
            raise RevisionValidationError(
                f"Unsupported snapshot_schema_version ({snapshot_schema_version}). Current supported schema_version is 1.",
                code="UNSUPPORTED_SCHEMA_VERSION",
            )
        now_iso = _utc_now_iso()
        clean_label = label.strip()[:200]
        snap_dict = snapshot_state.model_dump(mode="json")
        snap_hash = _compute_canonical_state_hash(snapshot_schema_version, snap_dict)
        with self._lock:
            project = self._require_owned_project_locked(user, project_id)
            current_hash = str(
                project.get("state_hash")
                or _compute_canonical_state_hash(int(project["schema_version"]), project["state"])
            )
            if (
                int(project["version"]) != base_project_version
                or current_hash != base_state_hash
            ):
                raise RevisionConflictError(
                    "Project working state changed while preparing this draft revision.",
                    code="STALE_DRAFT",
                    server_project=_row_to_record(project),
                )
            open_draft = next(
                (
                    r
                    for r in self._revisions.values()
                    if r["project_id"] == project_id and r["status"] == "draft"
                ),
                None,
            )
            if open_draft is not None:
                if not replace_existing_draft:
                    raise RevisionConflictError(
                        "An open draft revision already exists for this project.",
                        code="OPEN_DRAFT_EXISTS",
                        server_project=_row_to_record(project),
                    )
                open_draft["status"] = "discarded"
                open_draft["discarded_at"] = now_iso
                open_draft["discarded_by"] = user.user_id
                for l in self._revision_feedback_links:
                    if l["revision_id"] == open_draft["id"]:
                        l["link_status"] = "discarded"

            next_num = self._next_revision_number_locked(project_id)
            rev_id = f"rev_{uuid.uuid4().hex}"
            snap_name = (
                (snapshot_project_name or "").strip()
                or (snapshot_state.projectTitle or "").strip()
                or str(project["project_name"])
            )[:200]
            draft_meta = _derive_metadata(snapshot_state, snap_name)
            rev_row = {
                "id": rev_id,
                "project_id": project_id,
                "owner_id": user.user_id,
                "revision_number": next_num,
                "revision_kind": revision_kind,
                "status": "draft",
                "label": clean_label or f"Draft Revision #{next_num}",
                "snapshot_project_name": snap_name,
                "snapshot_project_type": draft_meta["project_type"],
                "snapshot_snippet": draft_meta["snippet"],
                "snapshot_readiness_score": draft_meta["readiness_score"],
                "snapshot_readiness_classification": draft_meta["readiness_classification"],
                "snapshot_unresolved_decisions": draft_meta["unresolved_decisions"],
                "snapshot_total_decisions": draft_meta["total_decisions"],
                "parent_revision_id": project.get("current_revision_id"),
                "restored_from_revision_id": None,
                "base_project_version": int(project["version"]),
                "base_state_hash": current_hash,
                "base_snapshot_schema_version": int(project["schema_version"]),
                "base_snapshot_state": copy.deepcopy(project["state"]),
                "base_project_metadata": _baseline_meta_from_project_dict(
                    project, state_hash=current_hash
                ),
                "review_metadata": {},
                "snapshot_schema_version": snapshot_schema_version,
                "snapshot_state": copy.deepcopy(snap_dict),
                "snapshot_hash": snap_hash,
                "created_at": now_iso,
                "approved_at": None,
                "approved_by": None,
                "discarded_at": None,
                "discarded_by": None,
            }
            self._revisions[rev_id] = rev_row
            return _row_to_revision_summary(rev_row)

    def approve_revision(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
        *,
        expected_project_version: int,
    ) -> ProjectRevisionMutationResponse:
        now_iso = _utc_now_iso()
        with self._lock:
            project = self._require_owned_project_locked(user, project_id)
            rev = self._revisions.get(revision_id)
            if rev is None or rev["project_id"] != project_id:
                raise RevisionNotFoundError(
                    f"Draft revision '{revision_id}' was not found for this project."
                )
            if rev["owner_id"] != user.user_id:
                raise ProjectForbiddenError("You do not have access to this revision.")
            if rev["status"] != "draft":
                raise RevisionValidationError("Only draft revisions can be approved.")
            if int(project["version"]) != expected_project_version:
                raise ProjectVersionConflictError(
                    "Project was modified in another session before approval.",
                    server_project=_row_to_record(project),
                )
            current_hash = str(
                project.get("state_hash")
                or _compute_canonical_state_hash(int(project["schema_version"]), project["state"])
            )
            if (
                int(project["version"]) != int(rev["base_project_version"])
                or current_hash != str(rev["base_state_hash"])
            ):
                raise RevisionConflictError(
                    "Project working state changed after this draft was created.",
                    code="STALE_DRAFT",
                    server_project=_row_to_record(project),
                )
            computed_snap_hash = _compute_canonical_state_hash(
                int(rev["snapshot_schema_version"]), rev["snapshot_state"]
            )
            if str(rev["snapshot_hash"]) != computed_snap_hash:
                raise RevisionValidationError("Draft snapshot integrity check failed.")

            # Enforce duplicate approved-proposal uniqueness cleanly in-memory as in SQL trigger
            approved_props = {
                l["proposal_id"]
                for l in self._revision_feedback_links
                if l["link_status"] == "approved" and l["revision_id"] != rev["id"]
            }
            for l in self._revision_feedback_links:
                if l["revision_id"] == rev["id"] and l["proposal_id"] in approved_props:
                    raise RevisionValidationError(
                        f"Proposal ({l['proposal_id']}) is already incorporated into another approved revision."
                    )

            snap_name = str(rev["snapshot_project_name"])
            rev["status"] = "approved"
            rev["approved_at"] = now_iso
            rev["approved_by"] = user.user_id
            for l in self._revision_feedback_links:
                if l["revision_id"] == rev["id"] and l["link_status"] == "draft":
                    l["link_status"] = "approved"
            updated_project = {
                **project,
                "project_name": snap_name,
                "project_type": str(rev.get("snapshot_project_type") or ""),
                "snippet": str(rev.get("snapshot_snippet") or ""),
                "schema_version": int(rev["snapshot_schema_version"]),
                "version": int(project["version"]) + 1,
                "state_hash": computed_snap_hash,
                "current_revision_id": rev["id"],
                "readiness_score": int(rev.get("snapshot_readiness_score") or 0),
                "readiness_classification": str(
                    rev.get("snapshot_readiness_classification") or "Not Ready"
                ),
                "unresolved_decisions": int(rev.get("snapshot_unresolved_decisions") or 0),
                "total_decisions": int(rev.get("snapshot_total_decisions") or 0),
                "state": copy.deepcopy(rev["snapshot_state"]),
                "updated_at": now_iso,
            }
            self._projects[project_id] = updated_project
            return ProjectRevisionMutationResponse(
                project=_row_to_record(updated_project),
                revision=_row_to_revision_summary(rev),
            )

    def discard_revision(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
    ) -> ProjectRevisionSummary:
        now_iso = _utc_now_iso()
        with self._lock:
            self._require_owned_project_locked(user, project_id)
            rev = self._revisions.get(revision_id)
            if rev is None or rev["project_id"] != project_id:
                raise RevisionNotFoundError(f"Revision '{revision_id}' was not found.")
            if rev["owner_id"] != user.user_id:
                raise ProjectForbiddenError("You do not have access to this revision.")
            if rev["status"] != "draft":
                raise RevisionValidationError("Only draft revisions can be discarded.")
            rev["status"] = "discarded"
            rev["discarded_at"] = now_iso
            rev["discarded_by"] = user.user_id
            for l in self._revision_feedback_links:
                if l["revision_id"] == rev["id"] and l["link_status"] == "draft":
                    l["link_status"] = "discarded"
            return _row_to_revision_summary(rev)

    def restore_revision(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
        *,
        expected_project_version: int,
        replace_open_draft: bool = False,
        label: str = "",
    ) -> ProjectRevisionMutationResponse:
        now_iso = _utc_now_iso()
        clean_label = label.strip()[:200]
        with self._lock:
            project = self._require_owned_project_locked(user, project_id)
            if int(project["version"]) != expected_project_version:
                raise ProjectVersionConflictError(
                    "Cloud project was modified before restore.",
                    server_project=_row_to_record(project),
                )
            target = self._revisions.get(revision_id)
            if target is None or target["project_id"] != project_id:
                raise RevisionNotFoundError(
                    f"Historical revision '{revision_id}' was not found for this project."
                )
            if target["owner_id"] != user.user_id:
                raise ProjectForbiddenError("You do not have access to this revision.")
            if target["status"] != "approved":
                raise RevisionValidationError(
                    "Only historical approved revisions can be restored."
                )
            computed_target_hash = _compute_canonical_state_hash(
                int(target["snapshot_schema_version"]), target["snapshot_state"]
            )
            if str(target["snapshot_hash"]) != computed_target_hash:
                raise RevisionValidationError(
                    "Historical revision snapshot integrity check failed."
                )

            open_draft = next(
                (
                    r
                    for r in self._revisions.values()
                    if r["project_id"] == project_id and r["status"] == "draft"
                ),
                None,
            )
            if open_draft is not None:
                if not replace_open_draft:
                    raise RevisionConflictError(
                        "Discard or explicitly confirm replacing the open draft before restoring a revision.",
                        code="OPEN_DRAFT_EXISTS",
                        server_project=_row_to_record(project),
                    )
                open_draft["status"] = "discarded"
                open_draft["discarded_at"] = now_iso
                open_draft["discarded_by"] = user.user_id
                for l in self._revision_feedback_links:
                    if l["revision_id"] == open_draft["id"]:
                        l["link_status"] = "discarded"

            next_num = self._next_revision_number_locked(project_id)
            new_rev_id = f"rev_{uuid.uuid4().hex}"
            current_hash = str(
                project.get("state_hash")
                or _compute_canonical_state_hash(int(project["schema_version"]), project["state"])
            )
            restored_name = str(target["snapshot_project_name"])
            restored_type = str(target.get("snapshot_project_type") or "")
            restored_snippet = str(target.get("snapshot_snippet") or "")
            restored_score = int(target.get("snapshot_readiness_score") or 0)
            restored_class = str(
                target.get("snapshot_readiness_classification") or "Not Ready"
            )
            restored_unresolved = int(target.get("snapshot_unresolved_decisions") or 0)
            restored_total = int(target.get("snapshot_total_decisions") or 0)
            new_rev = {
                "id": new_rev_id,
                "project_id": project_id,
                "owner_id": user.user_id,
                "revision_number": next_num,
                "revision_kind": "restore",
                "status": "approved",
                "label": clean_label or f"Restored from Revision #{target['revision_number']}",
                "snapshot_project_name": restored_name,
                "snapshot_project_type": restored_type,
                "snapshot_snippet": restored_snippet,
                "snapshot_readiness_score": restored_score,
                "snapshot_readiness_classification": restored_class,
                "snapshot_unresolved_decisions": restored_unresolved,
                "snapshot_total_decisions": restored_total,
                "parent_revision_id": project.get("current_revision_id"),
                "restored_from_revision_id": target["id"],
                "base_project_version": int(project["version"]),
                "base_state_hash": current_hash,
                "base_snapshot_schema_version": int(project["schema_version"]),
                "base_snapshot_state": copy.deepcopy(project["state"]),
                "base_project_metadata": _baseline_meta_from_project_dict(
                    project, state_hash=current_hash
                ),
                "review_metadata": {},
                "snapshot_schema_version": int(target["snapshot_schema_version"]),
                "snapshot_state": copy.deepcopy(target["snapshot_state"]),
                "snapshot_hash": computed_target_hash,
                "created_at": now_iso,
                "approved_at": now_iso,
                "approved_by": user.user_id,
                "discarded_at": None,
                "discarded_by": None,
            }
            updated_project = {
                **project,
                "project_name": restored_name,
                "project_type": restored_type,
                "snippet": restored_snippet,
                "schema_version": int(target["snapshot_schema_version"]),
                "version": int(project["version"]) + 1,
                "state_hash": computed_target_hash,
                "current_revision_id": new_rev_id,
                "readiness_score": restored_score,
                "readiness_classification": restored_class,
                "unresolved_decisions": restored_unresolved,
                "total_decisions": restored_total,
                "state": copy.deepcopy(target["snapshot_state"]),
                "updated_at": now_iso,
            }
            self._revisions[new_rev_id] = new_rev
            self._projects[project_id] = updated_project
            return ProjectRevisionMutationResponse(
                project=_row_to_record(updated_project),
                revision=_row_to_revision_summary(new_rev),
            )

    def get_project_review_responses_for_analysis(
        self,
        user: AuthenticatedUser,
        project_id: str,
        response_ids: List[str],
    ) -> List[SourceFeedbackResponseRecord]:
        with self._lock:
            self._require_owned_project_locked(user, project_id)
            resp_by_id = {
                r["id"]: r
                for r in self._review_responses
                if r["project_id"] == project_id
            }
            selected: List[SourceFeedbackResponseRecord] = []
            for rid in response_ids:
                row = resp_by_id.get(rid)
                if row is None:
                    raise FeedbackValidationError(
                        "One or more selected feedback responses do not belong to this project.",
                        code="INVALID_RESPONSE_SELECTION",
                    )
                link = self._review_links.get(row["review_link_id"])
                if (
                    link is None
                    or link["owner_id"] != user.user_id
                    or link["project_id"] != project_id
                    or link["snapshot_hash"] != row["snapshot_hash"]
                ):
                    raise ProjectForbiddenError(
                        "Selected feedback response provenance does not match an owned review link."
                    )
                selected.append(
                    SourceFeedbackResponseRecord(
                        id=row["id"],
                        review_link_id=row["review_link_id"],
                        project_id=row["project_id"],
                        snapshot_hash=row["snapshot_hash"],
                        snapshot_version=int(link.get("snapshot_version") or 1),
                        response_type=row["response_type"],
                        client_display_name=row["client_display_name"],
                        comment=row["comment"],
                        target_item_type=row["target_item_type"],
                        target_item_id=row["target_item_id"],
                        created_at=row["created_at"],
                    )
                )
            return selected

    def create_feedback_batch(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        base_revision_id: str,
        base_project_version: int,
        base_state_hash: str,
        model_name: str,
        usage_metadata: Optional[TokenUsageMetadata],
        selected_responses: List[SourceFeedbackResponseRecord],
        proposals: List[VerifiedFeedbackProposalDraft],
        rejected_ungrounded_count: int = 0,
    ) -> FeedbackAnalyzeResponse:
        if not selected_responses:
            raise FeedbackValidationError(
                "At least one client feedback response must be selected."
            )
        seen_ids: set[str] = set()
        for r in selected_responses:
            if r.id in seen_ids:
                raise FeedbackValidationError(
                    "Duplicate feedback response identifiers are not permitted."
                )
            seen_ids.add(r.id)

        now_iso = _utc_now_iso()
        with self._lock:
            project = self._require_owned_project_locked(user, project_id)
            current_hash = str(
                project.get("state_hash")
                or _compute_canonical_state_hash(int(project["schema_version"]), project["state"])
            )
            if (
                int(project["version"]) != base_project_version
                or current_hash != base_state_hash
                or project.get("current_revision_id") != base_revision_id
            ):
                raise RevisionConflictError(
                    "Project working state changed while feedback analysis was running.",
                    code="STALE_DRAFT",
                    server_project=_row_to_record(project),
                )

            resp_by_id = {
                r["id"]: r
                for r in self._review_responses
                if r["project_id"] == project_id
            }
            for sr in selected_responses:
                row = resp_by_id.get(sr.id)
                link = self._review_links.get(row["review_link_id"]) if row else None
                if (
                    row is None
                    or link is None
                    or link["owner_id"] != user.user_id
                    or row["snapshot_hash"] != link["snapshot_hash"]
                ):
                    raise ProjectForbiddenError(
                        "One or more selected feedback responses do not belong to this owned project."
                    )

            for prop in proposals:
                if prop.source_response_id not in seen_ids:
                    raise FeedbackValidationError(
                        "Proposal references a response outside this analysis batch."
                    )

            batch_id = f"fbat_{uuid.uuid4().hex}"
            usage_dict = usage_metadata.model_dump(mode="json") if usage_metadata else {}
            batch_row = {
                "id": batch_id,
                "project_id": project_id,
                "owner_id": user.user_id,
                "base_revision_id": base_revision_id,
                "base_project_version": int(project["version"]),
                "base_state_hash": current_hash,
                "model_name": model_name.strip()[:120] or "unknown",
                "usage_metadata": usage_dict,
                "status": "completed",
                "created_at": now_iso,
            }
            new_br_rows = [
                {
                    "batch_id": batch_id,
                    "project_id": project_id,
                    "owner_id": user.user_id,
                    "response_id": sr.id,
                    "review_link_id": sr.review_link_id,
                    "snapshot_hash": sr.snapshot_hash,
                    "created_at": now_iso,
                }
                for sr in selected_responses
            ]
            new_prop_rows: List[Dict[str, Any]] = []
            for prop in proposals:
                src_row = resp_by_id[prop.source_response_id]
                quote_clean = (prop.verbatim_quote or "").strip()[:4000]
                is_verified = bool(prop.quote_verified) and bool(quote_clean) and (quote_clean in src_row["comment"])
                fail_reason = "" if is_verified else (prop.verification_failure_reason or "Quotation failed verbatim verification.")[:500]
                prop_id = f"fprop_{uuid.uuid4().hex}"
                new_prop_rows.append(
                    {
                        "id": prop_id,
                        "project_id": project_id,
                        "owner_id": user.user_id,
                        "batch_id": batch_id,
                        "source_response_id": src_row["id"],
                        "source_review_link_id": src_row["review_link_id"],
                        "source_snapshot_hash": src_row["snapshot_hash"],
                        "verbatim_quote": quote_clean,
                        "quote_verified": is_verified,
                        "verification_failure_reason": fail_reason,
                        "proposal_type": prop.proposal_type,
                        "target_entity_id": prop.target_entity_id,
                        "proposed_title": prop.proposed_title.strip()[:300],
                        "proposed_description": prop.proposed_description[:4000],
                        "rationale": prop.rationale[:2000],
                        "impact_summary": prop.impact_summary[:2000],
                        "owner_status": "pending",
                        "owner_edited_title": None,
                        "owner_edited_description": None,
                        "owner_confirmation_note": "",
                        "linked_decision_id": None,
                        "created_at": now_iso,
                        "updated_at": now_iso,
                    }
                )

            self._feedback_batches[batch_id] = batch_row
            self._feedback_batch_responses.extend(new_br_rows)
            for pr in new_prop_rows:
                self._feedback_proposals[pr["id"]] = pr

            prop_records = [
                _row_to_feedback_proposal(copy.deepcopy(pr), responses_by_id=resp_by_id)
                for pr in new_prop_rows
            ]
            batch_summary = _row_to_feedback_batch_summary(
                batch_row,
                response_ids=[sr.id for sr in selected_responses],
                proposals=prop_records,
            )
            return FeedbackAnalyzeResponse(
                batch=batch_summary,
                proposals=prop_records,
                rejected_ungrounded_count=rejected_ungrounded_count,
            )

    def list_feedback_batches(
        self, user: AuthenticatedUser, project_id: str
    ) -> FeedbackBatchListResponse:
        with self._lock:
            self._require_owned_project_locked(user, project_id)
            resp_by_id = {
                r["id"]: r
                for r in self._review_responses
                if r["project_id"] == project_id
            }
            batches = [
                dict(b)
                for b in self._feedback_batches.values()
                if b["project_id"] == project_id and b["owner_id"] == user.user_id
            ]
            batches.sort(key=lambda b: b["created_at"], reverse=True)
            summaries: List[FeedbackBatchSummary] = []
            for b in batches:
                bid = b["id"]
                rids = [
                    br["response_id"]
                    for br in self._feedback_batch_responses
                    if br["batch_id"] == bid
                ]
                props = [
                    _row_to_feedback_proposal(
                        copy.deepcopy(p),
                        responses_by_id=resp_by_id,
                        incorporated_by_proposal={
                            l["proposal_id"]: l["revision_id"]
                            for l in self._revision_feedback_links
                            if l["project_id"] == project_id and l["link_status"] == "approved"
                        },
                    )
                    for p in self._feedback_proposals.values()
                    if p["batch_id"] == bid
                ]
                props.sort(key=lambda p: p.created_at)
                summaries.append(
                    _row_to_feedback_batch_summary(b, response_ids=rids, proposals=props)
                )
            return FeedbackBatchListResponse(project_id=project_id, batches=summaries)

    def get_feedback_batch(
        self, user: AuthenticatedUser, project_id: str, batch_id: str
    ) -> FeedbackBatchDetailResponse:
        with self._lock:
            self._require_owned_project_locked(user, project_id)
            batch = self._feedback_batches.get(batch_id)
            if batch is None or batch["project_id"] != project_id:
                raise FeedbackNotFoundError(f"Feedback batch '{batch_id}' was not found.")
            if batch["owner_id"] != user.user_id:
                raise ProjectForbiddenError("You do not have access to this feedback batch.")
            resp_by_id = {
                r["id"]: r
                for r in self._review_responses
                if r["project_id"] == project_id
            }
            rids = [
                br["response_id"]
                for br in self._feedback_batch_responses
                if br["batch_id"] == batch_id
            ]
            src_responses: List[SourceFeedbackResponseRecord] = []
            for rid in rids:
                rrow = resp_by_id.get(rid)
                if rrow is None:
                    continue
                link = self._review_links.get(rrow["review_link_id"]) or {}
                src_responses.append(
                    SourceFeedbackResponseRecord(
                        id=rrow["id"],
                        review_link_id=rrow["review_link_id"],
                        project_id=rrow["project_id"],
                        snapshot_hash=rrow["snapshot_hash"],
                        snapshot_version=int(link.get("snapshot_version") or 1),
                        response_type=rrow["response_type"],
                        client_display_name=rrow["client_display_name"],
                        comment=rrow["comment"],
                        target_item_type=rrow["target_item_type"],
                        target_item_id=rrow["target_item_id"],
                        created_at=rrow["created_at"],
                    )
                )
            props = [
                _row_to_feedback_proposal(
                    copy.deepcopy(p),
                    responses_by_id=resp_by_id,
                    incorporated_by_proposal={
                        l["proposal_id"]: l["revision_id"]
                        for l in self._revision_feedback_links
                        if l["project_id"] == project_id and l["link_status"] == "approved"
                    },
                )
                for p in self._feedback_proposals.values()
                if p["batch_id"] == batch_id
            ]
            props.sort(key=lambda p: p.created_at)
            summary = _row_to_feedback_batch_summary(batch, response_ids=rids, proposals=props)
            return FeedbackBatchDetailResponse(
                batch=summary,
                source_responses=src_responses,
                proposals=props,
            )

    def list_feedback_proposals(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        batch_id: Optional[str] = None,
        status: Optional[str] = None,
    ) -> FeedbackProposalListResponse:
        with self._lock:
            self._require_owned_project_locked(user, project_id)
            resp_by_id = {
                r["id"]: r
                for r in self._review_responses
                if r["project_id"] == project_id
            }
            props = [
                _row_to_feedback_proposal(
                    copy.deepcopy(p),
                    responses_by_id=resp_by_id,
                    incorporated_by_proposal={
                        l["proposal_id"]: l["revision_id"]
                        for l in self._revision_feedback_links
                        if l["project_id"] == project_id and l["link_status"] == "approved"
                    },
                )
                for p in self._feedback_proposals.values()
                if p["project_id"] == project_id
                and p["owner_id"] == user.user_id
                and (batch_id is None or p["batch_id"] == batch_id)
                and (status is None or p["owner_status"] == status)
            ]
            props.sort(key=lambda p: p.created_at)
            return FeedbackProposalListResponse(project_id=project_id, proposals=props)

    def triage_feedback_proposal(
        self,
        user: AuthenticatedUser,
        project_id: str,
        proposal_id: str,
        payload: FeedbackProposalTriageRequest,
    ) -> FeedbackProposalRecord:
        now_iso = _utc_now_iso()
        with self._lock:
            self._require_owned_project_locked(user, project_id)
            prop = self._feedback_proposals.get(proposal_id)
            if prop is None or prop["project_id"] != project_id:
                raise FeedbackNotFoundError(
                    f"Feedback proposal '{proposal_id}' was not found."
                )
            if prop["owner_id"] != user.user_id:
                raise ProjectForbiddenError(
                    "You do not have access to this feedback proposal."
                )
            if not prop.get("quote_verified") and payload.status in ("accepted", "edited"):
                raise FeedbackValidationError(
                    "Unverified feedback proposals cannot be accepted or edited.",
                    code="UNVERIFIED_PROPOSAL",
                )
            if any(
                l["proposal_id"] == proposal_id and l["link_status"] == "approved"
                for l in self._revision_feedback_links
            ):
                raise FeedbackValidationError(
                    "Proposals already incorporated into an approved revision cannot be retriaged.",
                    code="PROPOSAL_ALREADY_INCORPORATED",
                )
            prop["owner_status"] = payload.status
            if payload.status == "edited":
                prop["owner_edited_title"] = (payload.edited_title or "").strip()[:300]
                if "edited_description" in payload.model_fields_set:
                    prop["owner_edited_description"] = payload.edited_description
                if (
                    "confirmation_note" in payload.model_fields_set
                    and payload.confirmation_note is not None
                ):
                    prop["owner_confirmation_note"] = payload.confirmation_note
                if "linked_decision_id" in payload.model_fields_set:
                    prop["linked_decision_id"] = payload.linked_decision_id
            else:
                if (
                    "confirmation_note" in payload.model_fields_set
                    and payload.confirmation_note
                ):
                    prop["owner_confirmation_note"] = payload.confirmation_note
                if (
                    "linked_decision_id" in payload.model_fields_set
                    and payload.linked_decision_id is not None
                ):
                    prop["linked_decision_id"] = payload.linked_decision_id
            prop["updated_at"] = now_iso
            resp_by_id = {
                r["id"]: r
                for r in self._review_responses
                if r["project_id"] == project_id
            }
            return _row_to_feedback_proposal(copy.deepcopy(prop), responses_by_id=resp_by_id)

    def create_feedback_revision_draft(
        self,
        user: AuthenticatedUser,
        project_id: str,
        *,
        batch_id: str,
        proposal_ids: List[str],
        base_project_version: int,
        base_state_hash: str,
        snapshot_schema_version: int,
        snapshot_state: PersistedProjectStatePayload,
        label: str = "",
        replace_existing_draft: bool = False,
        snapshot_project_name: Optional[str] = None,
        review_metadata: Optional[Dict[str, Any]] = None,
    ) -> ProjectRevisionRecord:
        if not proposal_ids or len(set(proposal_ids)) != len(proposal_ids):
            raise FeedbackValidationError(
                "Applied feedback proposal IDs must be unique and non-empty."
            )
        if snapshot_schema_version != 1:
            raise RevisionValidationError(
                f"Unsupported snapshot_schema_version ({snapshot_schema_version}). Current supported schema_version is 1.",
                code="UNSUPPORTED_SCHEMA_VERSION",
            )
        clean_review_meta = (
            copy.deepcopy(review_metadata)
            if isinstance(review_metadata, dict)
            else {}
        )
        if "batch_id" in clean_review_meta and clean_review_meta["batch_id"] != batch_id:
            raise FeedbackValidationError(
                "review_metadata.batch_id must match the authoritative batch."
            )
        if "applied_proposal_ids" in clean_review_meta:
            meta_applied = clean_review_meta.get("applied_proposal_ids")
            if (
                not isinstance(meta_applied, list)
                or set(meta_applied) != set(proposal_ids)
                or len(meta_applied) != len(proposal_ids)
            ):
                raise FeedbackValidationError(
                    "review_metadata.applied_proposal_ids must match authoritative lineage proposal IDs."
                )
        now_iso = _utc_now_iso()
        clean_label = label.strip()[:200]
        snap_dict = snapshot_state.model_dump(mode="json")
        snap_hash = _compute_canonical_state_hash(snapshot_schema_version, snap_dict)
        with self._lock:
            project = self._require_owned_project_locked(user, project_id)
            current_hash = str(
                project.get("state_hash")
                or _compute_canonical_state_hash(int(project["schema_version"]), project["state"])
            )
            if (
                int(project["version"]) != base_project_version
                or current_hash != base_state_hash
            ):
                raise RevisionConflictError(
                    "Project working state changed while generating the feedback draft revision.",
                    code="STALE_DRAFT",
                    server_project=_row_to_record(project),
                )

            batch = self._feedback_batches.get(batch_id)
            if batch is None or batch["project_id"] != project_id:
                raise FeedbackNotFoundError(
                    f"Feedback analysis batch '{batch_id}' was not found for this project."
                )
            if batch["owner_id"] != user.user_id:
                raise ProjectForbiddenError(
                    "You do not have access to this feedback batch."
                )

            resp_by_id = {
                r["id"]: r
                for r in self._review_responses
                if r["project_id"] == project_id
            }
            links_to_add: List[Dict[str, Any]] = []
            for pid in proposal_ids:
                prop = self._feedback_proposals.get(pid)
                if (
                    prop is None
                    or prop["project_id"] != project_id
                    or prop["owner_id"] != user.user_id
                    or prop["batch_id"] != batch_id
                ):
                    raise FeedbackValidationError(
                        f"Proposal ({pid}) does not belong to the specified batch or project."
                    )
                src = resp_by_id.get(prop["source_response_id"])
                if (
                    src is None
                    or src["review_link_id"] != prop["source_review_link_id"]
                    or src["snapshot_hash"] != prop["source_snapshot_hash"]
                ):
                    raise FeedbackValidationError(
                        f"Proposal ({pid}) failed source response provenance check."
                    )
                if (
                    prop.get("owner_status") not in ("accepted", "edited")
                    or not prop.get("quote_verified")
                    or not str(prop.get("verbatim_quote") or "").strip()
                ):
                    raise FeedbackValidationError(
                        f"Proposal ({pid}) must be verified and explicitly accepted or edited."
                    )
                if any(
                    l["proposal_id"] == pid and l["link_status"] == "approved"
                    for l in self._revision_feedback_links
                ):
                    raise FeedbackValidationError(
                        f"Proposal ({pid}) has already been incorporated into an approved revision.",
                        code="PROPOSAL_ALREADY_INCORPORATED",
                    )
                links_to_add.append(
                    {
                        "project_id": project_id,
                        "owner_id": user.user_id,
                        "batch_id": batch_id,
                        "proposal_id": pid,
                        "source_response_id": src["id"],
                        "link_status": "draft",
                        "created_at": now_iso,
                    }
                )

            open_draft = next(
                (
                    r
                    for r in self._revisions.values()
                    if r["project_id"] == project_id and r["status"] == "draft"
                ),
                None,
            )
            if open_draft is not None:
                if not replace_existing_draft:
                    raise RevisionConflictError(
                        "An open draft revision already exists for this project.",
                        code="OPEN_DRAFT_EXISTS",
                        server_project=_row_to_record(project),
                    )
                open_draft["status"] = "discarded"
                open_draft["discarded_at"] = now_iso
                open_draft["discarded_by"] = user.user_id
                for l in self._revision_feedback_links:
                    if l["revision_id"] == open_draft["id"] and l["link_status"] == "draft":
                        l["link_status"] = "discarded"

            next_num = self._next_revision_number_locked(project_id)
            rev_id = f"rev_{uuid.uuid4().hex}"
            snap_name = (
                (snapshot_project_name or "").strip()
                or (snapshot_state.projectTitle or "").strip()
                or str(project["project_name"])
            )[:200]
            draft_meta = _derive_metadata(snapshot_state, snap_name)
            rev_row = {
                "id": rev_id,
                "project_id": project_id,
                "owner_id": user.user_id,
                "revision_number": next_num,
                "revision_kind": "feedback_rerun",
                "status": "draft",
                "label": clean_label or f"Feedback Update Draft #{next_num}",
                "snapshot_project_name": snap_name,
                "snapshot_project_type": draft_meta["project_type"],
                "snapshot_snippet": draft_meta["snippet"],
                "snapshot_readiness_score": draft_meta["readiness_score"],
                "snapshot_readiness_classification": draft_meta["readiness_classification"],
                "snapshot_unresolved_decisions": draft_meta["unresolved_decisions"],
                "snapshot_total_decisions": draft_meta["total_decisions"],
                "parent_revision_id": project.get("current_revision_id"),
                "restored_from_revision_id": None,
                "base_project_version": int(project["version"]),
                "base_state_hash": current_hash,
                "base_snapshot_schema_version": int(project["schema_version"]),
                "base_snapshot_state": copy.deepcopy(project["state"]),
                "base_project_metadata": _baseline_meta_from_project_dict(
                    project, state_hash=current_hash
                ),
                "review_metadata": clean_review_meta,
                "snapshot_schema_version": snapshot_schema_version,
                "snapshot_state": copy.deepcopy(snap_dict),
                "snapshot_hash": snap_hash,
                "created_at": now_iso,
                "approved_at": None,
                "approved_by": None,
                "discarded_at": None,
                "discarded_by": None,
            }
            self._revisions[rev_id] = rev_row
            for link in links_to_add:
                self._revision_feedback_links.append({**link, "revision_id": rev_id})
            return _row_to_revision_record(rev_row)

    def get_revision_compare_context(
        self,
        user: AuthenticatedUser,
        project_id: str,
        revision_id: str,
    ) -> RevisionCompareResponse:
        with self._lock:
            project_dict = self._require_owned_project_locked(user, project_id)
            project = _row_to_record(project_dict)
            rev_row = self._revisions.get(revision_id)
            if rev_row is None or rev_row["project_id"] != project_id:
                raise RevisionNotFoundError(
                    f"Revision '{revision_id}' was not found."
                )
            if rev_row["owner_id"] != user.user_id:
                raise ProjectForbiddenError("You do not have access to this revision.")
            revision = _row_to_revision_record(rev_row)

            parent_revision: Optional[ProjectRevisionRecord] = None
            if revision.base_snapshot_state is None and revision.parent_revision_id:
                prow = self._revisions.get(revision.parent_revision_id)
                if (
                    prow is not None
                    and prow["project_id"] == project_id
                    and prow["owner_id"] == user.user_id
                ):
                    parent_revision = _row_to_revision_record(prow)

            lineage_ids = [
                str(l["proposal_id"])
                for l in self._revision_feedback_links
                if l["revision_id"] == revision_id
                and l["project_id"] == project_id
                and l["owner_id"] == user.user_id
            ]
            incorporated_by_proposal = {
                str(l["proposal_id"]): str(l["revision_id"])
                for l in self._revision_feedback_links
                if l["project_id"] == project_id
                and l["owner_id"] == user.user_id
                and l.get("link_status") == "approved"
            }
            review_links_by_id: Dict[str, ComparisonReviewLinkSummary] = {}
            for rl in self._review_links.values():
                if rl["project_id"] == project_id and rl["owner_id"] == user.user_id:
                    lid = str(rl["id"])
                    review_links_by_id[lid] = ComparisonReviewLinkSummary(
                        id=lid,
                        snapshot_version=int(rl.get("snapshot_version") or 1),
                        snapshot_hash=str(rl["snapshot_hash"]),
                        created_at=str(rl.get("created_at") or _utc_now_iso()),
                        expires_at=str(rl.get("expires_at") or _utc_now_iso()),
                        revoked_at=(
                            str(rl["revoked_at"]) if rl.get("revoked_at") else None
                        ),
                    )
            resp_by_id_raw = {
                r["id"]: r
                for r in self._review_responses
                if r["project_id"] == project_id
            }
            responses_by_id: Dict[str, SourceFeedbackResponseRecord] = {}
            for rid, rrow in resp_by_id_raw.items():
                link = review_links_by_id.get(str(rrow["review_link_id"]))
                if link is None or link.snapshot_hash != str(rrow["snapshot_hash"]):
                    continue
                responses_by_id[rid] = SourceFeedbackResponseRecord(
                    id=str(rrow["id"]),
                    review_link_id=link.id,
                    project_id=str(rrow["project_id"]),
                    snapshot_hash=str(rrow["snapshot_hash"]),
                    snapshot_version=link.snapshot_version,
                    response_type=rrow["response_type"],
                    client_display_name=str(rrow.get("client_display_name") or ""),
                    comment=str(rrow.get("comment") or ""),
                    target_item_type=rrow.get("target_item_type") or "overall",
                    target_item_id=rrow.get("target_item_id"),
                    created_at=str(rrow.get("created_at") or _utc_now_iso()),
                )

            proposals_by_id: Dict[str, FeedbackProposalRecord] = {}
            for p in self._feedback_proposals.values():
                if p["project_id"] == project_id and p["owner_id"] == user.user_id:
                    prec = _row_to_feedback_proposal(
                        copy.deepcopy(p),
                        responses_by_id=resp_by_id_raw,
                        incorporated_by_proposal=incorporated_by_proposal,
                    )
                    proposals_by_id[prec.id] = prec

            return _build_revision_compare_response(
                project=project,
                revision=revision,
                parent_revision=parent_revision,
                lineage_proposal_ids=lineage_ids,
                proposals_by_id=proposals_by_id,
                responses_by_id=responses_by_id,
                review_links_by_id=review_links_by_id,
            )


def _rekey_state(
    state: PersistedProjectStatePayload, next_id: str
) -> PersistedProjectStatePayload:
    updated_analysis = state.analysis.model_copy(update={"analysis_id": next_id})
    updated_ledger = [
        {**entry, "projectId": next_id} for entry in state.decisionLedger
    ]
    return state.model_copy(
        update={
            "analysis": updated_analysis,
            "decisionLedger": updated_ledger,
        }
    )


def _execute_migration(
    store: BaseProjectStore,
    user: AuthenticatedUser,
    items: List[PersistedProjectStatePayload],
) -> ProjectMigrationResponse:
    """Safely migrate selected local projects without duplicate creation or silent overwrites."""
    results: List[ProjectMigrationItemResult] = []
    migrated = 0
    skipped = 0
    conflicts = 0
    errors = 0
    seen_ids: set[str] = set()

    for raw_item in items:
        orig_id = raw_item.analysis.analysis_id.strip()
        if not orig_id:
            errors += 1
            results.append(
                ProjectMigrationItemResult(
                    project_id="",
                    original_project_id="",
                    status="error",
                    detail="Local project is missing a valid analysis_id.",
                )
            )
            continue

        if orig_id in seen_ids:
            skipped += 1
            results.append(
                ProjectMigrationItemResult(
                    project_id=orig_id,
                    original_project_id=orig_id,
                    status="skipped_duplicate",
                    detail="Duplicate entry in the same migration batch skipped.",
                )
            )
            continue
        seen_ids.add(orig_id)

        try:
            existing = store.get_project(user, orig_id)
        except ProjectNotFoundError:
            existing = None
        except ProjectForbiddenError:
            # Another account owns that raw ID; mint an isolated user-scoped ID cleanly
            scoped_id = f"mig_{uuid.uuid4().hex[:8]}_{orig_id}"[:120]
            try:
                saved = store.save_project(
                    user,
                    scoped_id,
                    ProjectCreateOrUpdateRequest(
                        state=_rekey_state(raw_item, scoped_id),
                        expected_version=None,
                        is_example=(raw_item.analysis.mode == "sample_demo"),
                    ),
                )
                migrated += 1
                results.append(
                    ProjectMigrationItemResult(
                        project_id=saved.id,
                        original_project_id=orig_id,
                        status="migrated",
                        detail="Migrated safely under an isolated project identifier.",
                        project=saved,
                    )
                )
            except Exception as exc:
                errors += 1
                results.append(
                    ProjectMigrationItemResult(
                        project_id=orig_id,
                        original_project_id=orig_id,
                        status="error",
                        detail=f"Migration failed: {exc}",
                    )
                )
            continue

        if existing is None:
            try:
                saved = store.save_project(
                    user,
                    orig_id,
                    ProjectCreateOrUpdateRequest(
                        state=raw_item,
                        expected_version=None,
                        is_example=(raw_item.analysis.mode == "sample_demo"),
                    ),
                )
                migrated += 1
                results.append(
                    ProjectMigrationItemResult(
                        project_id=saved.id,
                        original_project_id=orig_id,
                        status="migrated",
                        detail="Migrated cleanly to cloud storage.",
                        project=saved,
                    )
                )
            except ProjectForbiddenError:
                scoped_id = f"mig_{uuid.uuid4().hex[:8]}_{orig_id}"[:120]
                saved = store.save_project(
                    user,
                    scoped_id,
                    ProjectCreateOrUpdateRequest(
                        state=_rekey_state(raw_item, scoped_id),
                        expected_version=None,
                        is_example=(raw_item.analysis.mode == "sample_demo"),
                    ),
                )
                migrated += 1
                results.append(
                    ProjectMigrationItemResult(
                        project_id=saved.id,
                        original_project_id=orig_id,
                        status="migrated",
                        detail="Migrated safely under an isolated project identifier.",
                        project=saved,
                    )
                )
            except Exception as exc:
                errors += 1
                results.append(
                    ProjectMigrationItemResult(
                        project_id=orig_id,
                        original_project_id=orig_id,
                        status="error",
                        detail=f"Migration failed: {exc}",
                    )
                )
            continue

        # Already exists under this user: idempotent skip if matching snapshot, else conflict
        same_snapshot = (
            existing.state.updatedAt == raw_item.updatedAt
            and existing.state.decisionLedger == raw_item.decisionLedger
            and existing.state.editableBrief == raw_item.editableBrief
            and existing.state.checklist == raw_item.checklist
        )
        if same_snapshot:
            skipped += 1
            results.append(
                ProjectMigrationItemResult(
                    project_id=existing.id,
                    original_project_id=orig_id,
                    status="skipped_duplicate",
                    detail="Already synchronized in your cloud workspace.",
                    project=existing,
                )
            )
        else:
            conflicts += 1
            results.append(
                ProjectMigrationItemResult(
                    project_id=existing.id,
                    original_project_id=orig_id,
                    status="conflict",
                    detail="Cloud copy differs from local state; manual review required before overwriting.",
                    project=existing,
                )
            )

    return ProjectMigrationResponse(
        results=results,
        migrated_count=migrated,
        skipped_count=skipped,
        conflict_count=conflicts,
        error_count=errors,
    )


def get_project_store(settings: Settings = get_settings()) -> BaseProjectStore:
    """Resolve active cloud project store or fail closed with 503 if unconfigured."""
    if not settings.supabase_cloud_configured:
        raise ProjectStoreUnavailableError(
            "Cloud project storage requires SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY."
        )
    return SupabaseProjectStore(
        supabase_url=settings.effective_supabase_url,
        apikey=settings.effective_supabase_apikey,
        secret_key=settings.supabase_secret_key,
        timeout_seconds=settings.supabase_timeout_seconds,
        capability_cache_ttl_seconds=settings.schema_capability_cache_ttl_seconds,
    )
