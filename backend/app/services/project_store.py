"""Durable project persistence via Supabase PostgREST + RLS and owner verification.

All queries run under the verified caller's JWT so PostgreSQL Row Level Security
enforces `auth.uid() = owner_id` alongside explicit server-side ownership checks.
Zero Gemini calls are performed in any storage or migration operation.
"""

from __future__ import annotations

from datetime import datetime, timezone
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
from app.services.auth import AuthenticatedUser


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


class SupabaseProjectStore(BaseProjectStore):
    """Stores user profiles and projects in Supabase PostgreSQL via PostgREST + RLS."""

    def __init__(
        self,
        *,
        supabase_url: str,
        apikey: str,
        timeout_seconds: float = 8.0,
        transport: Optional[httpx.BaseTransport] = None,
    ) -> None:
        self.base_rest_url = f"{supabase_url.strip().rstrip('/')}/rest/v1"
        self.apikey = apikey.strip()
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


class InMemoryProjectStore(BaseProjectStore):
    """Thread-safe in-memory project store used exclusively by automated tests."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._profiles: Dict[str, UserProfileResponse] = {}
        self._projects: Dict[str, Dict[str, Any]] = {}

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
        timeout_seconds=settings.supabase_timeout_seconds,
    )
