"""Pydantic contracts for authenticated cloud project persistence and local-to-cloud migration."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

from app.schemas.analysis import (
    AnalysisResponse,
    DeliverableChecklistItem,
    GeneratedBrief,
    ReadinessClassification,
)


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
