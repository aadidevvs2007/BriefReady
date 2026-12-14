"""Pydantic contracts for authenticated cloud project persistence and local-to-cloud migration."""

from __future__ import annotations

import math
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, PrivateAttr, field_validator

from app.schemas.analysis import (
    AnalysisResponse,
    ClassificationStatus,
    DeliverableChecklistItem,
    FeedbackProvenance,
    GeneratedBrief,
    ReadinessClassification,
    RequirementCategory,
)


class UserTraceabilityLinkPayload(BaseModel):
    """Explicit user-approved traceability link persisted with project state."""

    id: str = Field(min_length=1, max_length=120)
    requirementId: str = Field(min_length=1, max_length=120)
    targetType: Literal["deliverable", "decision", "requirement"]
    targetId: str = Field(min_length=1, max_length=120)
    relationship: str = Field(default="user_linked", min_length=1, max_length=120)
    rationale: str = Field(default="", max_length=2000)
    approvedByUser: Literal[True] = True
    createdAt: str = Field(min_length=1, max_length=120)


class EffortImpactSummaryPayload(BaseModel):
    """Deterministic baseline workload snapshot across affected deliverables."""

    status: Literal["quantified", "partial", "unknown"]
    affectedDeliverablesCount: int = Field(default=0, ge=0, le=10000)
    estimatedDeliverablesCount: int = Field(default=0, ge=0, le=10000)
    unestimatedDeliverablesCount: int = Field(default=0, ge=0, le=10000)
    totalEstimatedHours: Optional[float] = Field(default=None, ge=0, le=10000)
    note: str = Field(default="", max_length=2000)

    @field_validator("totalEstimatedHours")
    @classmethod
    def check_finite_hours(cls, value: Optional[float]) -> Optional[float]:
        if value is not None and not math.isfinite(value):
            raise ValueError("totalEstimatedHours must be finite.")
        return value


class ScopeChangeRecordPayload(BaseModel):
    """Append-only application history record for a confirmed scope change."""

    id: str = Field(min_length=1, max_length=120)
    requirementId: str = Field(min_length=1, max_length=120)
    previousTitle: str = Field(min_length=1, max_length=500)
    previousDescription: str = Field(default="", max_length=4000)
    previousStatus: ClassificationStatus
    proposedTitle: str = Field(min_length=1, max_length=500)
    proposedDescription: str = Field(default="", max_length=4000)
    proposedStatus: ClassificationStatus
    changeSummary: str = Field(default="", max_length=2000)
    affectedRequirementIds: List[str] = Field(default_factory=list)
    affectedDecisionIds: List[str] = Field(default_factory=list)
    affectedClarificationIds: List[str] = Field(default_factory=list)
    affectedRiskIds: List[str] = Field(default_factory=list)
    affectedDeliverableIds: List[str] = Field(default_factory=list)
    reapprovalDecisionIds: List[str] = Field(default_factory=list)
    ripplePaths: List[str] = Field(default_factory=list)
    effortImpact: EffortImpactSummaryPayload
    readinessScoreBefore: int = Field(ge=0, le=100)
    readinessScoreAfter: int = Field(ge=0, le=100)
    createdAt: str = Field(min_length=1, max_length=120)
    appliedAt: Optional[str] = None
    status: Literal["proposed", "applied", "cancelled"]


class RemovedRequirementRecord(BaseModel):
    """Traceable tombstone preserving removed requirement identity, old values, and provenance."""

    id: str = Field(min_length=1, max_length=120)
    title: str = Field(min_length=1, max_length=500)
    description: str = Field(default="", max_length=4000)
    category: RequirementCategory = "other"
    previous_status: ClassificationStatus
    evidence_source: Literal["original_request", "client_feedback"] = "original_request"
    evidence_quote: Optional[str] = None
    feedback_provenance: Optional[FeedbackProvenance] = None
    removed_by_proposal_id: Optional[str] = None
    removed_by_batch_id: Optional[str] = None
    source_response_id: Optional[str] = None
    source_snapshot_hash: Optional[str] = None
    rationale: str = Field(default="", max_length=2000)
    removed_at: str = Field(min_length=1, max_length=120)


class PersistedProjectStatePayload(BaseModel):
    """Complete domain state payload preserved identically between local and cloud storage."""

    version: Literal[1] = 1
    projectTitle: Optional[str] = Field(default=None, max_length=200)
    archived: bool = False
    archivedAt: Optional[str] = None
    lastOpenedAt: Optional[str] = None
    analysis: AnalysisResponse
    clarificationResponses: Dict[str, Dict[str, Any]] = Field(default_factory=dict)
    decisionLedger: List[Dict[str, Any]] = Field(default_factory=list)
    editableBrief: Optional[GeneratedBrief] = None
    checklist: List[DeliverableChecklistItem] = Field(default_factory=list)
    editedBriefFields: Dict[str, bool] = Field(default_factory=dict)
    removedChecklistIds: List[str] = Field(default_factory=list)
    briefMergeConflicts: List[Dict[str, Any]] = Field(default_factory=list)
    traceabilityLinks: List[UserTraceabilityLinkPayload] = Field(default_factory=list)
    scopeChangeHistory: List[ScopeChangeRecordPayload] = Field(default_factory=list)
    removedRequirements: List[RemovedRequirementRecord] = Field(default_factory=list)
    updatedAt: str = ""


class ProjectCreateOrUpdateRequest(BaseModel):
    """Payload to create or update an authenticated user's cloud project."""

    project_name: Optional[str] = Field(default=None, max_length=200)
    owner_id: Optional[str] = None
    schema_version: int = Field(default=1, ge=1)
    expected_version: Optional[int] = Field(default=None, ge=1)
    is_example: bool = False
    state: PersistedProjectStatePayload

    @field_validator("schema_version")
    @classmethod
    def validate_supported_schema_version(cls, value: int) -> int:
        if value != 1:
            raise ValueError(
                f"Unsupported schema_version ({value}). Current supported schema_version is 1."
            )
        return value

    @field_validator("project_name")
    @classmethod
    def normalize_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        trimmed = value.strip()
        return trimmed if trimmed else None


class CloudProjectSummary(BaseModel):
    """Lightweight metadata row for listing a user's saved cloud projects."""

    id: str
    owner_id: str
    project_name: str
    project_type: str
    snippet: str
    schema_version: int = 1
    version: int = 1
    state_hash: Optional[str] = None
    current_revision_id: Optional[str] = None
    readiness_score: int = Field(default=0, ge=0, le=100)
    readiness_classification: ReadinessClassification = "Not Ready"
    unresolved_decisions: int = Field(default=0, ge=0)
    total_decisions: int = Field(default=0, ge=0)
    is_example: bool = False
    archived: bool = False
    archived_at: Optional[str] = None
    last_opened_at: Optional[str] = None
    created_at: str
    updated_at: str


class CloudProjectRecord(CloudProjectSummary):
    """Complete hydrated cloud project record returned to its verified owner."""

    state: PersistedProjectStatePayload


class ProjectListResponse(BaseModel):
    """Response wrapper for GET /api/projects."""

    projects: List[CloudProjectSummary] = Field(default_factory=list)


class ProjectMigrationRequest(BaseModel):
    """Safe opt-in batch import of selected browser localStorage projects."""

    items: List[PersistedProjectStatePayload] = Field(default_factory=list, max_length=25)


class ProjectMigrationItemResult(BaseModel):
    """Per-project outcome during explicit local-to-cloud migration."""

    project_id: str
    original_project_id: str
    status: Literal["migrated", "skipped_duplicate", "conflict", "error"]
    detail: str
    project: Optional[CloudProjectRecord] = None


class ProjectMigrationResponse(BaseModel):
    """Aggregate summary of explicit local-to-cloud migration."""

    results: List[ProjectMigrationItemResult] = Field(default_factory=list)
    migrated_count: int = 0
    skipped_count: int = 0
    conflict_count: int = 0
    error_count: int = 0


class UserProfileResponse(BaseModel):
    """Authenticated user profile returned by GET /api/auth/me."""

    id: str
    email: str = ""
    display_name: str = ""
    created_at: Optional[str] = None


RevisionKind = Literal["initial", "manual_checkpoint", "feedback_rerun", "restore"]
RevisionStatus = Literal["draft", "approved", "discarded"]


class ProjectRevisionSummary(BaseModel):
    """Immutable revision metadata header (history entry)."""

    id: str
    project_id: str
    owner_id: str
    revision_number: int = Field(ge=1)
    revision_kind: RevisionKind
    status: RevisionStatus
    label: str = ""
    snapshot_project_name: Optional[str] = None
    snapshot_project_type: str = ""
    snapshot_snippet: str = ""
    snapshot_readiness_score: int = Field(default=0, ge=0, le=100)
    snapshot_readiness_classification: ReadinessClassification = "Not Ready"
    snapshot_unresolved_decisions: int = Field(default=0, ge=0)
    snapshot_total_decisions: int = Field(default=0, ge=0)
    parent_revision_id: Optional[str] = None
    restored_from_revision_id: Optional[str] = None
    base_project_version: int = Field(ge=1)
    base_state_hash: str
    snapshot_schema_version: int = Field(default=1, ge=1)
    snapshot_hash: str
    created_at: str
    approved_at: Optional[str] = None
    approved_by: Optional[str] = None
    discarded_at: Optional[str] = None
    discarded_by: Optional[str] = None


class BaselineProjectMetadata(BaseModel):
    """Project-level metadata captured atomically alongside the exact baseline snapshot."""

    project_name: str = ""
    project_type: str = ""
    snippet: str = ""
    version: int = Field(default=1, ge=1)
    state_hash: str = ""
    current_revision_id: Optional[str] = None
    readiness_score: int = Field(default=0, ge=0, le=100)
    readiness_classification: ReadinessClassification = "Not Ready"
    unresolved_decisions: int = Field(default=0, ge=0)
    total_decisions: int = Field(default=0, ge=0)
    is_example: bool = False
    schema_version: int = Field(default=1, ge=1)


class ProjectRevisionRecord(ProjectRevisionSummary):
    """Full immutable revision snapshot including validated project state and optional exact baseline."""

    snapshot_state: PersistedProjectStatePayload
    base_snapshot_schema_version: Optional[int] = Field(default=None, ge=1)
    base_snapshot_state: Optional[PersistedProjectStatePayload] = None
    base_project_metadata: Optional[BaselineProjectMetadata] = None
    review_metadata: Dict[str, Any] = Field(default_factory=dict)
    _raw_snapshot_state: Optional[Dict[str, Any]] = PrivateAttr(default=None)
    _raw_base_snapshot_state: Optional[Dict[str, Any]] = PrivateAttr(default=None)


class ProjectRevisionListResponse(BaseModel):
    """Response wrapper for GET /api/projects/{project_id}/revisions."""

    project_id: str
    current_revision_id: Optional[str] = None
    current_project_version: int = Field(ge=1)
    revisions: List[ProjectRevisionSummary] = Field(default_factory=list)


class ManualRevisionCheckpointRequest(BaseModel):
    """Create a named immutable approved milestone from saved working state."""

    expected_version: int = Field(ge=1)
    label: str = Field(default="", max_length=200)

    @field_validator("label")
    @classmethod
    def normalize_label(cls, value: str) -> str:
        return value.strip()[:200]


class ApproveRevisionRequest(BaseModel):
    """Atomically promote a pending draft revision against expected project version."""

    expected_project_version: int = Field(ge=1)


class RestoreRevisionRequest(BaseModel):
    """Create a new approved revision restoring an immutable historical revision."""

    expected_project_version: int = Field(ge=1)
    replace_open_draft: bool = False
    label: str = Field(default="", max_length=200)

    @field_validator("label")
    @classmethod
    def normalize_restore_label(cls, value: str) -> str:
        return value.strip()[:200]


class ProjectRevisionMutationResponse(BaseModel):
    """Combined updated project and resulting revision header from checkpoint/approve/restore."""

    project: CloudProjectRecord
    revision: ProjectRevisionSummary


class DiscardRevisionResponse(BaseModel):
    """Updated revision header after explicit draft discard."""

    revision: ProjectRevisionSummary
