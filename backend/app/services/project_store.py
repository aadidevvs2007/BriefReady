"""Durable project persistence via Supabase PostgREST + RLS and owner verification.

All queries run under the verified caller's JWT so PostgreSQL Row Level Security
enforces `auth.uid() = owner_id` alongside explicit server-side ownership checks.
Zero Gemini calls are performed in any storage or migration operation.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import threading
from typing import Any, Dict, List, Optional
import uuid

import httpx

from app.core.config import Settings, get_settings
from app.intelligence.readiness import compute_readiness_assessment
from app.schemas.analysis import DecisionResolutionSummary, ReadinessClassification
from app.schemas.projects import (
    CloudProjectRecord,
    CloudProjectSummary,
    PersistedProjectStatePayload,
    ProjectCreateOrUpdateRequest,
    ProjectMigrationItemResult,
    ProjectMigrationResponse,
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


class ProjectNotFoundError(Exception):
    """Raised when a requested project does not exist."""


class ProjectForbiddenError(Exception):
    """Raised when a user attempts to access or modify another owner's project."""


class ProjectVersionConflictError(Exception):
    """Raised on optimistic concurrency version mismatch."""

    def __init__(
        self, message: str, *, server_project: Optional[CloudProjectRecord] = None
    ) -> None:
        super().__init__(message)
        self.server_project = server_project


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


class SupabaseProjectStore(BaseProjectStore):
    """Stores user profiles and projects in Supabase PostgreSQL via PostgREST + RLS."""

    ALLOWLISTED_PUBLIC_REVIEW_RPCS = frozenset(
        {
            "get_public_client_review",
            "submit_public_client_review",
        }
    )

    def __init__(
        self,
        *,
        supabase_url: str,
        apikey: str,
        secret_key: str = "",
        timeout_seconds: float = 8.0,
        transport: Optional[httpx.BaseTransport] = None,
    ) -> None:
        self.base_rest_url = f"{supabase_url.strip().rstrip('/')}/rest/v1"
        self.apikey = apikey.strip()
        self.secret_key = secret_key.strip()
        self.timeout_seconds = max(1.0, timeout_seconds)
        self._transport = transport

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
                    insert_body = {
                        "id": project_id,
                        "owner_id": user.user_id,
                        "project_name": meta["project_name"],
                        "project_type": meta["project_type"],
                        "snippet": meta["snippet"],
                        "schema_version": payload.schema_version,
                        "version": 1,
                        "readiness_score": meta["readiness_score"],
                        "readiness_classification": meta["readiness_classification"],
                        "unresolved_decisions": meta["unresolved_decisions"],
                        "total_decisions": meta["total_decisions"],
                        "is_example": payload.is_example,
                        "state": serialized_state,
                    }
                    resp = client.post(
                        f"{self.base_rest_url}/projects",
                        headers=self._headers(user, prefer="return=representation"),
                        json=insert_body,
                    )
                    if resp.status_code == 409:
                        try:
                            existing = self.get_project(user, project_id)
                        except ProjectNotFoundError as exc:
                            # Primary key collision with a different owner -> reject safely
                            raise ProjectForbiddenError(
                                "Project identifier is not accessible."
                            ) from exc
                        raise ProjectVersionConflictError(
                            "Project already exists in cloud storage.",
                            server_project=existing,
                        )
                    if resp.status_code in (401, 403):
                        raise ProjectForbiddenError("Permission denied saving project.")
                    resp.raise_for_status()
                    created = resp.json()
                    return _row_to_record(created[0])

                # Conditional optimistic concurrency update
                patch_body = {
                    "project_name": meta["project_name"],
                    "project_type": meta["project_type"],
                    "snippet": meta["snippet"],
                    "schema_version": payload.schema_version,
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
                patch_resp.raise_for_status()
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
        except (ProjectForbiddenError, ProjectNotFoundError):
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
        except (ProjectForbiddenError, ProjectNotFoundError):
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


class InMemoryProjectStore(BaseProjectStore):
    """Thread-safe in-memory project store used exclusively by automated tests."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._profiles: Dict[str, UserProfileResponse] = {}
        self._projects: Dict[str, Dict[str, Any]] = {}
        self._review_links: Dict[str, Dict[str, Any]] = {}
        self._review_responses: List[Dict[str, Any]] = []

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
                row = {
                    "id": project_id,
                    "owner_id": user.user_id,
                    "project_name": meta["project_name"],
                    "project_type": meta["project_type"],
                    "snippet": meta["snippet"],
                    "schema_version": payload.schema_version,
                    "version": 1,
                    "readiness_score": meta["readiness_score"],
                    "readiness_classification": meta["readiness_classification"],
                    "unresolved_decisions": meta["unresolved_decisions"],
                    "total_decisions": meta["total_decisions"],
                    "is_example": payload.is_example,
                    "state": serialized_state,
                    "created_at": now_iso,
                    "updated_at": now_iso,
                }
                self._projects[project_id] = row
                return _row_to_record(row)

            if existing is None:
                raise ProjectNotFoundError(f"Project '{project_id}' was not found.")
            if int(existing["version"]) != payload.expected_version:
                raise ProjectVersionConflictError(
                    f"Cloud project is at version {existing['version']} (expected {payload.expected_version}).",
                    server_project=_row_to_record(existing),
                )
            updated = {
                **existing,
                "project_name": meta["project_name"],
                "project_type": meta["project_type"],
                "snippet": meta["snippet"],
                "schema_version": payload.schema_version,
                "version": payload.expected_version + 1,
                "readiness_score": meta["readiness_score"],
                "readiness_classification": meta["readiness_classification"],
                "unresolved_decisions": meta["unresolved_decisions"],
                "total_decisions": meta["total_decisions"],
                "state": serialized_state,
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
            removed_link_ids = {
                lid for lid, lrow in self._review_links.items() if lrow["project_id"] == project_id
            }
            for lid in removed_link_ids:
                del self._review_links[lid]
            self._review_responses = [
                r for r in self._review_responses if r["review_link_id"] not in removed_link_ids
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
    )
