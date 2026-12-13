"""Pydantic schemas for authenticated review links and unauthenticated client review portal."""

from __future__ import annotations

from typing import Annotated, List, Literal, Optional
from pydantic import BaseModel, Field

from app.schemas.analysis import ClassificationStatus, DecisionStatus, RequirementCategory

ReviewLinkStoredStatus = Literal["pending", "approved", "changes_requested", "commented"]
ReviewLinkEffectiveStatus = Literal[
    "pending",
    "approved",
    "changes_requested",
    "commented",
    "expired",
    "revoked",
]
ReviewResponseType = Literal["approve_scope", "request_changes", "comment"]
ReviewTargetType = Literal["overall", "requirement", "deliverable", "decision"]


class ReviewRequirementSnapshot(BaseModel):
    """Strictly allowlisted requirement fields shared with a client reviewer."""

    id: str
    title: str
    description: str
    category: RequirementCategory | str
    status: ClassificationStatus
    evidence_quote: Optional[str] = None


class ReviewDeliverableSnapshot(BaseModel):
    """Strictly allowlisted deliverable fields shared with a client reviewer."""

    id: str
    title: str
    status_label: str
    confirmed: bool
    estimated_hours: Optional[float] = Field(default=None, ge=0, le=10000)


class ReviewDecisionSnapshot(BaseModel):
    """Strictly allowlisted decision summary fields shared with a client reviewer."""

    id: str
    title: str
    category: str
    status: DecisionStatus
    clarification_question: str = ""
    decision_summary: str = ""
    client_response: str = ""


class ClientReviewSnapshotPayload(BaseModel):
    """Immutable allowlisted snapshot stored per client review link.

    Intentionally excludes internal notes, private comments, internal risks,
    reapproval flags, contradictions analysis, local/cloud IDs, and owner account metadata.
    """

    project_title: str
    project_type: str
    review_instructions: str = ""
    project_overview: str
    project_objectives: List[str] = Field(default_factory=list)
    requirements: List[ReviewRequirementSnapshot] = Field(default_factory=list)
    deliverables: List[ReviewDeliverableSnapshot] = Field(default_factory=list)
    decisions_for_review: List[ReviewDecisionSnapshot] = Field(default_factory=list)
    constraints_and_deadlines: List[str] = Field(default_factory=list)
    responsibilities: List[str] = Field(default_factory=list)


class CreateReviewLinkRequest(BaseModel):
    """Authenticated owner configuration payload to issue a scoped client review link."""

    expires_in_days: int = Field(default=14, ge=1, le=90)
    review_instructions: str = Field(default="", max_length=1500)
    included_requirement_ids: Optional[
        List[Annotated[str, Field(min_length=1, max_length=120)]]
    ] = Field(default=None, max_length=500)
    included_deliverable_ids: Optional[
        List[Annotated[str, Field(min_length=1, max_length=120)]]
    ] = Field(default=None, max_length=500)
    included_decision_ids: Optional[
        List[Annotated[str, Field(min_length=1, max_length=120)]]
    ] = Field(default=None, max_length=500)
    include_effort_estimates: bool = False
    revoke_existing_active: bool = False


class PublicClientReviewResponseItem(BaseModel):
    """Client review response visible inside the public review link (no internal flags)."""

    id: str
    review_link_id: str
    snapshot_hash: str
    response_type: ReviewResponseType
    client_display_name: str = ""
    comment: str = ""
    target_item_type: ReviewTargetType = "overall"
    target_item_id: Optional[str] = None
    created_at: str


class ClientReviewResponseItem(PublicClientReviewResponseItem):
    """Client review response visible to the authenticated project owner."""

    applied_to_ledger: bool = False
    applied_at: Optional[str] = None


class OwnerReviewLinkRecord(BaseModel):
    """Authenticated owner metadata and feedback view for one review link (never exposes tokens)."""

    id: str
    project_id: str
    snapshot_version: int
    snapshot_hash: str
    snapshot_is_latest: bool
    status: ReviewLinkStoredStatus
    effective_status: ReviewLinkEffectiveStatus
    expires_at: str
    revoked_at: Optional[str] = None
    replaced_by_id: Optional[str] = None
    latest_response_at: Optional[str] = None
    created_at: str
    updated_at: str
    snapshot_payload: ClientReviewSnapshotPayload
    responses: List[ClientReviewResponseItem] = Field(default_factory=list)


class CreateReviewLinkResponse(BaseModel):
    """Returned ONCE when issuing a review link so the owner can copy the fragment URL."""

    review_link: OwnerReviewLinkRecord
    raw_token: str
    share_fragment_path: str


class ReviewLinkPreviewResponse(BaseModel):
    """Exact server-built allowlisted snapshot preview before creating a client review link."""

    project_id: str
    snapshot_version: int
    snapshot_hash: str
    snapshot_payload: ClientReviewSnapshotPayload


class ProjectReviewLinksListResponse(BaseModel):
    """All client review links and feedback associated with an owned cloud project."""

    project_id: str
    current_project_version: int
    review_links: List[OwnerReviewLinkRecord] = Field(default_factory=list)


class PublicReviewInspectRequest(BaseModel):
    """POST lookup payload keeping raw capability tokens out of URL paths/queries/logs."""

    token: str = Field(min_length=16, max_length=256)


class PublicReviewInspectResponse(BaseModel):
    """Public client review portal payload validated strictly from allowlisted snapshot data."""

    review_id: str
    status: ReviewLinkStoredStatus
    snapshot_version: int
    snapshot_hash: str
    snapshot_is_latest: bool
    expires_at: str
    created_at: str
    latest_response_at: Optional[str] = None
    snapshot_payload: ClientReviewSnapshotPayload
    responses: List[PublicClientReviewResponseItem] = Field(default_factory=list)


class PublicReviewSubmitRequest(BaseModel):
    """Client submission payload from the public review portal."""

    token: str = Field(min_length=16, max_length=256)
    response_type: ReviewResponseType
    client_display_name: str = Field(default="", max_length=100)
    comment: str = Field(default="", max_length=4000)
    target_item_type: ReviewTargetType = "overall"
    target_item_id: Optional[str] = Field(default=None, max_length=120)
    submission_key: Optional[str] = Field(default=None, min_length=4, max_length=120)
    turnstile_token: Optional[str] = Field(default=None, max_length=2048)


class PublicReviewSubmitResponse(BaseModel):
    """Confirmed persistence receipt returned to the public client reviewer."""

    ok: bool = True
    duplicate: bool = False
    review_status: ReviewLinkStoredStatus
    response: PublicClientReviewResponseItem
