"""Pydantic contracts for Phase 2 Client Feedback Intelligence and proposal triage."""

from __future__ import annotations

import math
from typing import Annotated, Any, Dict, List, Literal, Optional, get_args
from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.analysis import (
    PriorityLevel,
    ReadinessAssessment,
    RequirementCategory,
    RiskSeverity,
    TokenUsageMetadata,
)
from app.schemas.projects import (
    BaselineProjectMetadata,
    PersistedProjectStatePayload,
    ProjectRevisionRecord,
)
from app.schemas.reviews import ReviewResponseType, ReviewTargetType

FeedbackProposalType = Literal[
    "add_requirement",
    "modify_requirement",
    "remove_requirement",
    "clarify_decision",
    "add_deliverable",
    "modify_constraint",
]

FeedbackProposalStatus = Literal[
    "pending",
    "accepted",
    "edited",
    "rejected",
]


class LLMFeedbackProposalCandidate(BaseModel):
    """Structured atomic proposal emitted by Gemini from untrusted client feedback."""

    source_response_id: str = Field(min_length=4, max_length=128)
    verbatim_quote: str = Field(default="", max_length=4000)
    proposal_type: FeedbackProposalType
    target_entity_id: Optional[str] = Field(default=None, max_length=120)
    proposed_title: str = Field(min_length=1, max_length=300)
    proposed_description: str = Field(default="", max_length=4000)
    rationale: str = Field(default="", max_length=2000)
    impact_summary: str = Field(default="", max_length=2000)


class LLMFeedbackDecompositionOutput(BaseModel):
    """Top-level structured Gemini output schema for feedback decomposition."""

    proposals: List[LLMFeedbackProposalCandidate] = Field(default_factory=list)


class FeedbackAnalyzeRequest(BaseModel):
    """Owner trigger payload containing only selected response IDs, disclosure flag, and Turnstile token."""

    response_ids: List[Annotated[str, Field(min_length=4, max_length=128)]] = Field(
        min_length=1, max_length=20
    )
    privacy_acknowledged: bool = False
    turnstile_token: Optional[str] = Field(default=None, max_length=2048)

    @field_validator("response_ids")
    @classmethod
    def validate_unique_non_empty_ids(cls, values: List[str]) -> List[str]:
        cleaned: List[str] = []
        seen: set[str] = set()
        for item in values:
            trimmed = item.strip()
            if len(trimmed) < 4:
                raise ValueError("Selected feedback response identifiers must be valid.")
            if trimmed in seen:
                raise ValueError(
                    "Duplicate feedback response identifiers are not permitted in one analysis batch."
                )
            seen.add(trimmed)
            cleaned.append(trimmed)
        return cleaned


class SourceFeedbackResponseRecord(BaseModel):
    """Authoritative client feedback row loaded directly from cloud database."""

    id: str
    review_link_id: str
    project_id: str
    snapshot_hash: str
    snapshot_version: int = 1
    response_type: ReviewResponseType
    client_display_name: str = ""
    comment: str = ""
    target_item_type: ReviewTargetType = "overall"
    target_item_id: Optional[str] = None
    created_at: str


class VerifiedFeedbackProposalDraft(BaseModel):
    """Server-verified proposal record ready for atomic batch persistence."""

    source_response_id: str
    verbatim_quote: str
    quote_verified: bool
    verification_failure_reason: str = ""
    proposal_type: FeedbackProposalType
    target_entity_id: Optional[str] = None
    proposed_title: str
    proposed_description: str = ""
    rationale: str = ""
    impact_summary: str = ""


class FeedbackProposalRecord(BaseModel):
    """Persisted atomic feedback proposal with full review & source comment provenance."""

    id: str
    project_id: str
    owner_id: str
    batch_id: str
    source_response_id: str
    source_review_link_id: str
    source_snapshot_hash: str
    verbatim_quote: str = ""
    quote_verified: bool = False
    verification_failure_reason: str = ""
    proposal_type: FeedbackProposalType
    target_entity_id: Optional[str] = None
    proposed_title: str
    proposed_description: str = ""
    rationale: str = ""
    impact_summary: str = ""
    owner_status: FeedbackProposalStatus = "pending"
    owner_edited_title: Optional[str] = None
    owner_edited_description: Optional[str] = None
    owner_confirmation_note: str = ""
    linked_decision_id: Optional[str] = None
    incorporated_revision_id: Optional[str] = None
    created_at: str
    updated_at: str
    # Source comment provenance hydrated from client_review_responses
    source_comment: str = ""
    source_client_display_name: str = ""
    source_response_type: Optional[ReviewResponseType] = None
    source_target_item_type: Optional[ReviewTargetType] = None
    source_target_item_id: Optional[str] = None
    source_created_at: Optional[str] = None


class FeedbackBatchSummary(BaseModel):
    """Persisted feedback analysis batch metadata bound to baseline project version/hash."""

    id: str
    project_id: str
    owner_id: str
    base_revision_id: str
    base_project_version: int
    base_state_hash: str
    model_name: str
    usage_metadata: Optional[TokenUsageMetadata] = None
    status: Literal["completed"] = "completed"
    response_ids: List[str] = Field(default_factory=list)
    proposal_count: int = 0
    verified_count: int = 0
    pending_count: int = 0
    accepted_count: int = 0
    edited_count: int = 0
    rejected_count: int = 0
    created_at: str


class FeedbackAnalyzeResponse(BaseModel):
    """Response from explicit owner-triggered feedback decomposition."""

    batch: FeedbackBatchSummary
    proposals: List[FeedbackProposalRecord] = Field(default_factory=list)
    rejected_ungrounded_count: int = 0


class FeedbackBatchListResponse(BaseModel):
    """Ordered list of completed feedback analysis batches for an owned project."""

    project_id: str
    batches: List[FeedbackBatchSummary] = Field(default_factory=list)


class FeedbackBatchDetailResponse(BaseModel):
    """Complete batch inspection response with source comments and atomic proposals."""

    batch: FeedbackBatchSummary
    source_responses: List[SourceFeedbackResponseRecord] = Field(default_factory=list)
    proposals: List[FeedbackProposalRecord] = Field(default_factory=list)


class FeedbackProposalListResponse(BaseModel):
    """All feedback proposals for an owned cloud project (filterable by batch/status)."""

    project_id: str
    proposals: List[FeedbackProposalRecord] = Field(default_factory=list)


class FeedbackProposalTriageRequest(BaseModel):
    """Authenticated owner triage decision for a single atomic feedback proposal."""

    status: FeedbackProposalStatus
    edited_title: Optional[str] = Field(default=None, max_length=300)
    edited_description: Optional[str] = Field(default=None, max_length=4000)
    confirmation_note: Optional[str] = Field(default=None, max_length=2000)
    linked_decision_id: Optional[str] = Field(default=None, max_length=120)

    @field_validator("confirmation_note")
    @classmethod
    def normalize_note(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return value.strip()[:2000]

    @field_validator("linked_decision_id")
    @classmethod
    def normalize_decision_id(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        trimmed = value.strip()[:120]
        return trimmed if trimmed else None

    @model_validator(mode="after")
    def validate_edited_fields(self) -> "FeedbackProposalTriageRequest":
        if self.status == "edited":
            trimmed_title = (self.edited_title or "").strip()
            if not trimmed_title:
                raise ValueError(
                    "Editing a proposal requires a non-empty edited_title."
                )
            self.edited_title = trimmed_title[:300]
            if self.edited_description is not None:
                self.edited_description = self.edited_description[:4000]
        return self


class FeedbackProposalTriageResponse(BaseModel):
    """Updated feedback proposal after owner accept, edit, or reject action."""

    proposal: FeedbackProposalRecord


# ---------------------------------------------------------------------------
# Phase 3: Gemini Structured Delta Output & Draft Generation Contracts
# ---------------------------------------------------------------------------

DeltaAction = Literal["add", "modify", "remove"]
BriefPatchSection = Literal[
    "project_overview",
    "project_objectives",
    "constraints_and_deadlines",
    "responsibilities",
]
BriefPatchOperation = Literal["replace_overview", "append_items", "replace_matching_item"]


class LLMRequirementDeltaOp(BaseModel):
    """Bounded Gemini delta operation targeting scope requirements."""

    source_proposal_id: str = Field(min_length=4, max_length=128)
    action: DeltaAction
    target_requirement_id: Optional[str] = Field(default=None, max_length=120)
    title: Optional[str] = Field(default=None, max_length=300)
    description: Optional[str] = Field(default=None, max_length=4000)
    category: Optional[RequirementCategory] = None
    priority: Optional[PriorityLevel] = None
    proposed_status: Optional[Literal["CONFIRMED", "UNCLEAR"]] = None
    rationale: str = Field(default="", max_length=1000)


class LLMDeliverableDeltaOp(BaseModel):
    """Bounded Gemini delta operation targeting deliverable checklist items."""

    source_proposal_id: str = Field(min_length=4, max_length=128)
    action: Literal["add", "modify"]
    target_deliverable_id: Optional[str] = Field(default=None, max_length=120)
    source_requirement_id: Optional[str] = Field(default=None, max_length=120)
    title: str = Field(min_length=1, max_length=300)
    description: str = Field(default="", max_length=2000)
    estimated_hours: Optional[float] = Field(default=None, ge=0, le=10000)

    @field_validator("estimated_hours")
    @classmethod
    def validate_finite_hours(cls, value: Optional[float]) -> Optional[float]:
        if value is not None and not math.isfinite(value):
            raise ValueError("estimated_hours must be finite.")
        return value


class LLMBriefSectionPatch(BaseModel):
    """Bounded patch updating narrative brief sections."""

    source_proposal_id: str = Field(min_length=4, max_length=128)
    section: BriefPatchSection
    operation: BriefPatchOperation
    match_text: Optional[str] = Field(default=None, max_length=500)
    overview_text: Optional[str] = Field(default=None, max_length=4000)
    items: List[str] = Field(default_factory=list, max_length=10)


class LLMSuggestedDecisionOp(BaseModel):
    """Candidate unresolved decision suggested by Gemini (never auto-confirmed)."""

    source_proposal_id: str = Field(min_length=4, max_length=128)
    title: str = Field(min_length=1, max_length=300)
    category: str = Field(default="Scope", max_length=80)
    impact: RiskSeverity = "MEDIUM"
    why_it_matters: str = Field(min_length=1, max_length=1000)
    clarification_question: str = Field(default="", max_length=1000)
    linked_requirement_ids: List[str] = Field(default_factory=list, max_length=10)


class LLMAmbiguityOrConflictFlag(BaseModel):
    """Ambiguity or contradiction surfaced while reconciling accepted feedback."""

    source_proposal_id: str = Field(min_length=4, max_length=128)
    kind: Literal["ambiguity", "contradiction"]
    summary: str = Field(min_length=1, max_length=1000)
    related_requirement_ids: List[str] = Field(default_factory=list, max_length=10)
    suggested_question: str = Field(default="", max_length=1000)


class LLMFeedbackRevisionDeltaOutput(BaseModel):
    """Top-level structured Gemini delta output schema for Phase 3 draft generation."""

    requirement_ops: List[LLMRequirementDeltaOp] = Field(default_factory=list, max_length=40)
    deliverable_ops: List[LLMDeliverableDeltaOp] = Field(default_factory=list, max_length=30)
    brief_section_patches: List[LLMBriefSectionPatch] = Field(default_factory=list, max_length=30)
    suggested_decisions: List[LLMSuggestedDecisionOp] = Field(default_factory=list, max_length=20)
    ambiguity_and_conflict_flags: List[LLMAmbiguityOrConflictFlag] = Field(
        default_factory=list, max_length=20
    )
    revision_summary: str = Field(min_length=1, max_length=600)

    @field_validator("revision_summary")
    @classmethod
    def validate_non_empty_summary(cls, value: str) -> str:
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("revision_summary must be non-empty.")
        return trimmed[:600]


# ---------------------------------------------------------------------------
# Lean Provider-Side Gemini Wire Schema (avoids FSM state-limit 400 errors)
# ---------------------------------------------------------------------------


class GeminiRequirementOpWire(BaseModel):
    pid: str
    act: Literal["add", "modify", "remove"]
    tid: Optional[str] = None
    title: Optional[str] = None
    desc: Optional[str] = None
    cat: Optional[str] = None
    prio: Optional[Literal["HIGH", "MEDIUM", "LOW"]] = None
    status: Optional[Literal["CONFIRMED", "UNCLEAR"]] = None
    why: Optional[str] = None


class GeminiDeliverableOpWire(BaseModel):
    pid: str
    act: Literal["add", "modify"]
    did: Optional[str] = None
    rid: Optional[str] = None
    title: str
    desc: Optional[str] = None
    hrs: Optional[float] = None


class GeminiBriefPatchWire(BaseModel):
    pid: str
    sec: BriefPatchSection
    op: BriefPatchOperation
    match: Optional[str] = None
    text: Optional[str] = None
    items: List[str] = Field(default_factory=list)


class GeminiSuggestedDecisionWire(BaseModel):
    pid: str
    title: str
    cat: Optional[str] = None
    impact: Literal["HIGH", "MEDIUM", "LOW"] = "MEDIUM"
    why: str
    q: Optional[str] = None
    rids: List[str] = Field(default_factory=list)


class GeminiFlagWire(BaseModel):
    pid: str
    kind: Literal["ambiguity", "contradiction"]
    summary: str
    rids: List[str] = Field(default_factory=list)
    q: Optional[str] = None


class GeminiDeltaWireOutput(BaseModel):
    req_ops: List[GeminiRequirementOpWire] = Field(default_factory=list)
    del_ops: List[GeminiDeliverableOpWire] = Field(default_factory=list)
    brief_ops: List[GeminiBriefPatchWire] = Field(default_factory=list)
    decisions: List[GeminiSuggestedDecisionWire] = Field(default_factory=list)
    flags: List[GeminiFlagWire] = Field(default_factory=list)
    summary: str


_VALID_REQUIREMENT_CATEGORIES = frozenset(get_args(RequirementCategory))


def _normalize_requirement_category(raw: Optional[str]) -> Optional[RequirementCategory]:
    if raw is None:
        return None
    cleaned = raw.strip().lower()
    if not cleaned:
        return None
    if cleaned in _VALID_REQUIREMENT_CATEGORIES:
        return cleaned  # type: ignore[return-value]
    return "other"


def convert_wire_delta_to_canonical(
    wire: GeminiDeltaWireOutput,
) -> LLMFeedbackRevisionDeltaOutput:
    """Map compact Gemini wire output into the strictly bounded canonical delta model."""
    return LLMFeedbackRevisionDeltaOutput.model_validate(
        {
            "requirement_ops": [
                {
                    "source_proposal_id": op.pid.strip(),
                    "action": op.act,
                    "target_requirement_id": (
                        op.tid.strip() if isinstance(op.tid, str) and op.tid.strip() else None
                    ),
                    "title": op.title,
                    "description": op.desc,
                    "category": _normalize_requirement_category(op.cat),
                    "priority": op.prio,
                    "proposed_status": op.status,
                    "rationale": (op.why or "").strip()[:1000],
                }
                for op in wire.req_ops
            ],
            "deliverable_ops": [
                {
                    "source_proposal_id": op.pid.strip(),
                    "action": op.act,
                    "target_deliverable_id": (
                        op.did.strip() if isinstance(op.did, str) and op.did.strip() else None
                    ),
                    "source_requirement_id": (
                        op.rid.strip() if isinstance(op.rid, str) and op.rid.strip() else None
                    ),
                    "title": op.title.strip(),
                    "description": (op.desc or "").strip()[:2000],
                    "estimated_hours": op.hrs,
                }
                for op in wire.del_ops
            ],
            "brief_section_patches": [
                {
                    "source_proposal_id": patch.pid.strip(),
                    "section": patch.sec,
                    "operation": patch.op,
                    "match_text": patch.match,
                    "overview_text": patch.text,
                    "items": patch.items,
                }
                for patch in wire.brief_ops
            ],
            "suggested_decisions": [
                {
                    "source_proposal_id": dec.pid.strip(),
                    "title": dec.title.strip(),
                    "category": (dec.cat or "Scope").strip()[:80] or "Scope",
                    "impact": dec.impact,
                    "why_it_matters": dec.why.strip(),
                    "clarification_question": (dec.q or "").strip()[:1000],
                    "linked_requirement_ids": dec.rids,
                }
                for dec in wire.decisions
            ],
            "ambiguity_and_conflict_flags": [
                {
                    "source_proposal_id": flag.pid.strip(),
                    "kind": flag.kind,
                    "summary": flag.summary.strip(),
                    "related_requirement_ids": flag.rids,
                    "suggested_question": (flag.q or "").strip()[:1000],
                }
                for flag in wire.flags
            ],
            "revision_summary": wire.summary.strip(),
        }
    )


class FeedbackDraftGenerateRequest(BaseModel):
    """Owner trigger containing identifiers and explicit safety flags only."""

    expected_project_version: int = Field(ge=1)
    selected_proposal_ids: Optional[
        List[Annotated[str, Field(min_length=4, max_length=128)]]
    ] = Field(default=None, max_length=100)
    replace_existing_draft: bool = False
    allow_stale_batch_rebase: bool = False
    privacy_acknowledged: bool = False
    turnstile_token: Optional[str] = Field(default=None, max_length=2048)
    label: str = Field(default="", max_length=200)

    @field_validator("selected_proposal_ids")
    @classmethod
    def validate_selected_proposal_ids(
        cls, values: Optional[List[str]]
    ) -> Optional[List[str]]:
        if values is None:
            return None
        if len(values) == 0:
            raise ValueError("selected_proposal_ids cannot be an empty list when provided.")
        cleaned: List[str] = []
        seen: set[str] = set()
        for item in values:
            trimmed = item.strip()
            if len(trimmed) < 4:
                raise ValueError("Selected feedback proposal identifiers must be valid.")
            if trimmed in seen:
                raise ValueError("Duplicate proposal identifiers are not permitted.")
            seen.add(trimmed)
            cleaned.append(trimmed)
        return cleaned

    @field_validator("label")
    @classmethod
    def normalize_label(cls, value: str) -> str:
        return value.strip()[:200]


class FeedbackSkippedProposalItem(BaseModel):
    """Explicit explanation when an eligible proposal was not applied to the draft delta."""

    proposal_id: str
    code: str
    reason: str


class FeedbackSkippedOperationItem(BaseModel):
    """Explicit explanation when an individual operation inside a proposal produced no change."""

    proposal_id: str
    operation_type: str
    target_id: Optional[str] = None
    code: str
    reason: str


class FeedbackDeliverableChangeItem(BaseModel):
    """Deliverable delta summary returned with the generated draft preview."""

    deliverable_id: str
    title: str
    action: Literal["added", "modified", "removed"]
    estimated_hours: Optional[float] = None
    source_proposal_id: str


class RevisionReviewMetadata(BaseModel):
    """Immutable Phase 4 review context persisted at draft generation (without duplicate raw comments)."""

    batch_id: Optional[str] = None
    revision_summary: str = ""
    applied_proposal_ids: List[str] = Field(default_factory=list)
    skipped_proposals: List[FeedbackSkippedProposalItem] = Field(default_factory=list)
    skipped_operations: List[FeedbackSkippedOperationItem] = Field(default_factory=list)
    reapproval_decision_ids: List[str] = Field(default_factory=list)
    deliverable_changes: List[FeedbackDeliverableChangeItem] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)
    source_snapshot_warnings: List[str] = Field(default_factory=list)
    model_used: Optional[str] = None
    readiness_before: Optional[ReadinessAssessment] = None
    readiness_after: Optional[ReadinessAssessment] = None
    generated_at: Optional[str] = None
    stale_batch_rebase_used: bool = False


class FeedbackDraftGenerateResponse(BaseModel):
    """Complete Phase 3 draft generation result and preview metadata."""

    revision: ProjectRevisionRecord
    revision_summary: str
    applied_proposal_ids: List[str] = Field(default_factory=list)
    skipped_proposals: List[FeedbackSkippedProposalItem] = Field(default_factory=list)
    skipped_operations: List[FeedbackSkippedOperationItem] = Field(default_factory=list)
    added_requirement_ids: List[str] = Field(default_factory=list)
    modified_requirement_ids: List[str] = Field(default_factory=list)
    removed_requirement_ids: List[str] = Field(default_factory=list)
    deliverable_changes: List[FeedbackDeliverableChangeItem] = Field(default_factory=list)
    readiness_before: ReadinessAssessment
    readiness_after: ReadinessAssessment
    reapproval_decision_ids: List[str] = Field(default_factory=list)
    brief_merge_conflicts: List[Dict[str, Any]] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)
    model_used: Optional[str] = None
    usage_metadata: Optional[TokenUsageMetadata] = None


class ComparisonReviewLinkSummary(BaseModel):
    """Lightweight immutable snapshot metadata for review links referenced by feedback provenance."""

    id: str
    snapshot_version: int = 1
    snapshot_hash: str
    created_at: str
    expires_at: str
    revoked_at: Optional[str] = None


class RevisionCompareResponse(BaseModel):
    """Authoritative Phase 4 read-only comparison payload reconstructed purely from DB records."""

    project_id: str
    current_revision_id: Optional[str] = None
    current_project_version: int = Field(ge=1)
    current_state_hash: Optional[str] = None
    revision: ProjectRevisionRecord
    baseline_available: bool
    baseline_exact: bool
    baseline_source: Literal[
        "revision_baseline",
        "parent_revision_hash_match",
        "unavailable",
    ]
    baseline_unavailable_reason: Optional[str] = None
    baseline_state: Optional[PersistedProjectStatePayload] = None
    baseline_project_metadata: Optional[BaselineProjectMetadata] = None
    review_metadata: RevisionReviewMetadata
    applied_lineage_proposal_ids: List[str] = Field(default_factory=list)
    applied_proposals: List[FeedbackProposalRecord] = Field(default_factory=list)
    skipped_proposals: List[FeedbackProposalRecord] = Field(default_factory=list)
    source_responses: List[SourceFeedbackResponseRecord] = Field(default_factory=list)
    review_links: List[ComparisonReviewLinkSummary] = Field(default_factory=list)
    is_stale_draft: bool = False
    stale_reasons: List[str] = Field(default_factory=list)
    lineage_mismatch_warning: Optional[str] = None
