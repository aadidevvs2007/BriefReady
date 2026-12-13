"""Pydantic contracts for authenticated cloud project persistence and local-to-cloud migration."""

from __future__ import annotations

import math
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

from app.schemas.analysis import (
    AnalysisResponse,
    ClassificationStatus,
    DeliverableChecklistItem,
    GeneratedBrief,
    ReadinessClassification,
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
    updatedAt: str = ""


class ProjectCreateOrUpdateRequest(BaseModel):
    """Payload to create or update an authenticated user's cloud project."""

    project_name: Optional[str] = Field(default=None, max_length=200)
    owner_id: Optional[str] = None
    schema_version: int = Field(default=1, ge=1)
    expected_version: Optional[int] = Field(default=None, ge=1)
    is_example: bool = False
    state: PersistedProjectStatePayload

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
