"""Pydantic schemas for BriefReady requests, intelligence outputs, and responses."""

from typing import List, Literal, Optional
from pydantic import BaseModel, Field, field_validator, model_validator


ClassificationStatus = Literal["CONFIRMED", "UNCLEAR", "MISSING"]
DecisionStatus = Literal[
    "Unresolved",
    "Question Prepared",
    "Awaiting Client",
    "Confirmed",
    "Rejected",
    "Deferred",
]
RiskSeverity = Literal["HIGH", "MEDIUM", "LOW"]
ReadinessClassification = Literal[
    "Not Ready",
    "Needs Clarification",
    "Ready for Estimation",
    "Ready for Agreement",
]
PriorityLevel = Literal["HIGH", "MEDIUM", "LOW"]
RequirementCategory = Literal[
    "objective",
    "deliverable",
    "functional",
    "design",
    "technical",
    "scope",
    "deadline",
    "quantitative",
    "responsibility",
    "quality",
    "dependency",
    "other",
]
ProjectDomain = Literal[
    "website",
    "ecommerce",
    "mobile_app",
    "software_platform",
    "general",
]

MAX_REQUEST_CHARS = 12000


class EvidenceMatch(BaseModel):
    """Exact character span within the original submitted request."""

    start: int = Field(ge=0)
    end: int = Field(gt=0)
    matched_text: str


class FeedbackProvenance(BaseModel):
    """Verified provenance tying a feedback-derived requirement change back to Phase 2."""

    batch_id: str
    proposal_id: str
    source_response_id: str
    source_review_link_id: str
    source_snapshot_hash: str
    verbatim_quote: str
    quote_verified: bool = True
    owner_status: Literal["accepted", "edited"]
    feedback_updated_at: Optional[str] = None


class Requirement(BaseModel):
    """Extracted project requirement with verified source evidence."""

    id: str
    title: str
    description: str
    category: RequirementCategory = "other"
    status: ClassificationStatus
    proposed_status: ClassificationStatus
    evidence_quote: Optional[str] = None
    evidence_matches: List[EvidenceMatch] = Field(default_factory=list)
    evidence_verified: bool = False
    verification_note: Optional[str] = None
    explanation: str
    priority: Optional[PriorityLevel] = None
    manually_reviewed: bool = False
    evidence_source: Literal["original_request", "client_feedback"] = "original_request"
    feedback_provenance: Optional[FeedbackProvenance] = None


class MissingDecision(BaseModel):
    """Unresolved project decision that is absent or insufficiently specified."""

    id: str
    title: str
    category: str
    reason: str
    priority: PriorityLevel
    priority_reason: str
    suggested_question: str
    related_requirement_ids: List[str] = Field(default_factory=list)


class VagueTerm(BaseModel):
    """Ambiguous phrase detected in the request requiring contextual evaluation."""

    id: str
    term: str
    evidence_quote: str
    evidence_matches: List[EvidenceMatch] = Field(default_factory=list)
    needs_clarification: bool
    reason: str
    suggested_clarification: str
    related_requirement_ids: List[str] = Field(default_factory=list)


class ContradictionEvidence(BaseModel):
    """Verified evidence supporting one side of a potential contradiction."""

    requirement_id: str
    quote: str
    evidence_matches: List[EvidenceMatch] = Field(default_factory=list)


class Contradiction(BaseModel):
    """Candidate conflict between extracted requirements requiring human review."""

    id: str
    description: str
    requirement_ids: List[str]
    supporting_evidence: List[ContradictionEvidence] = Field(default_factory=list)
    suggested_resolution_question: str
    needs_human_review: bool = True
    status_label: str = "Potential contradiction — needs review"


class DependencyEdge(BaseModel):
    """Dependency relationship explaining how one unresolved decision affects another."""

    id: str
    source_id: str
    source_label: str
    target_id: str
    target_label: str
    relationship: str
    impact_explanation: str


class ClarificationQuestion(BaseModel):
    """Prioritised plain-language question tied to an unresolved decision."""

    id: str
    question: str
    reason: str
    priority: PriorityLevel
    related_decision_id: Optional[str] = None
    related_requirement_ids: List[str] = Field(default_factory=list)
    suggested_options: List[str] = Field(default_factory=list)


class DeliverableChecklistItem(BaseModel):
    """Structured deliverable checklist item derived from validated scope."""

    id: str
    title: str
    confirmed: bool
    status_label: str
    source_requirement_id: Optional[str] = None
    completed: bool = False
    estimated_hours: Optional[float] = Field(default=None, ge=0, le=10000)


class GeneratedBrief(BaseModel):
    """Structured editable brief assembled deterministically from validated data."""

    project_overview: str
    project_objectives: List[str] = Field(default_factory=list)
    confirmed_requirements: List[str] = Field(default_factory=list)
    confirmed_deliverables: List[str] = Field(default_factory=list)
    functional_features: List[str] = Field(default_factory=list)
    constraints_and_deadlines: List[str] = Field(default_factory=list)
    responsibilities: List[str] = Field(default_factory=list)
    outstanding_decisions: List[str] = Field(default_factory=list)
    draft_acceptance_criteria_suggestions: List[str] = Field(default_factory=list)
    optional_ai_suggestions: List[str] = Field(default_factory=list)
    traceability_notes: List[str] = Field(default_factory=list)


class AnalysisCounts(BaseModel):
    """Real analysis counts derived directly from validated outputs."""

    confirmed_requirements: int = 0
    unclear_requirements: int = 0
    missing_decisions: int = 0
    potential_contradictions: int = 0


class TokenUsageMetadata(BaseModel):
    """Actual Gemini token usage reported by provider metadata, when available."""

    model_used: Optional[str] = None
    provider_calls_attempted: int = 0
    provider_calls_succeeded: int = 0
    usage_metadata_available: bool = False
    prompt_tokens: Optional[int] = None
    output_tokens: Optional[int] = None
    total_tokens: Optional[int] = None


class AnalysisRequest(BaseModel):
    """Incoming request payload for project-request analysis."""

    original_request: str
    optional_project_type: Optional[str] = None
    turnstile_token: Optional[str] = Field(default=None, max_length=2048)
    privacy_acknowledged: bool = False

    @field_validator("original_request")
    @classmethod
    def validate_original_request(cls, value: str) -> str:
        """Preserve original spacing/text while rejecting empty or oversized inputs."""
        if not value or not value.strip():
            raise ValueError("Project request cannot be empty or whitespace-only.")
        if len(value) > MAX_REQUEST_CHARS:
            raise ValueError(
                f"Project request exceeds the maximum limit of {MAX_REQUEST_CHARS} characters."
            )
        return value

    @field_validator("optional_project_type")
    @classmethod
    def normalize_project_type(cls, value: Optional[str]) -> Optional[str]:
        """Normalize blank optional project type strings to None."""
        if value is None:
            return None
        stripped = value.strip()
        return stripped if stripped else None


class AnalysisResponse(BaseModel):
    """Complete structured intelligence payload returned to the frontend."""

    analysis_id: str
    mode: Literal["live_gemini", "sample_demo"] = "live_gemini"
    model_used: Optional[str] = None
    original_request: str
    project_type: str
    project_summary: str
    counts: AnalysisCounts
    requirements: List[Requirement] = Field(default_factory=list)
    missing_decisions: List[MissingDecision] = Field(default_factory=list)
    vague_terms: List[VagueTerm] = Field(default_factory=list)
    contradictions: List[Contradiction] = Field(default_factory=list)
    dependencies: List[DependencyEdge] = Field(default_factory=list)
    clarification_questions: List[ClarificationQuestion] = Field(default_factory=list)
    deliverables_checklist: List[DeliverableChecklistItem] = Field(default_factory=list)
    generated_brief: GeneratedBrief
    analysis_warnings: List[str] = Field(default_factory=list)
    usage_metadata: Optional[TokenUsageMetadata] = None
    disclosure: str = (
        "Your project request is processed using the Google Gemini API. When using "
        "the Gemini Free Tier, submitted content may be used by Google to improve its "
        "products. Do not submit confidential client information unless you have "
        "permission to share it."
    )


class DecisionResolutionSummary(BaseModel):
    """Decision Ledger record synchronized with BriefRebuild and Readiness checks."""

    id: str
    title: str
    status: DecisionStatus
    client_response: str = ""
    decision_summary: str = ""
    category: str = "Scope"
    impact: RiskSeverity = "MEDIUM"
    linked_missing_decision_id: Optional[str] = None
    linked_question_id: Optional[str] = None
    linked_contradiction_id: Optional[str] = None
    linked_requirement_ids: List[str] = Field(default_factory=list)
    evidence_quote: str = ""
    owner: Optional[str] = None

    @model_validator(mode="after")
    def validate_confirmed_requires_client_response(self) -> "DecisionResolutionSummary":
        """Ensure Confirmed decisions strictly carry explicit non-empty client response text."""
        if self.status == "Confirmed" and not self.client_response.strip():
            raise ValueError(
                f"Decision {self.id} cannot be marked Confirmed without an explicit non-empty client confirmation response."
            )
        return self


class ReadinessDimensionResult(BaseModel):
    """Weighted readiness score breakdown for one deterministic dimension."""

    key: Literal[
        "scope_clarity",
        "decision_completeness",
        "dependency_resolution",
        "delivery_definition",
    ]
    label: str
    weight: float
    status: Literal["Assessed", "Insufficiently Assessed"]
    score: Optional[int] = Field(default=None, ge=0, le=100)
    summary: str


class ScopeRiskItem(BaseModel):
    """Deterministic project scope risk linked directly to a Decision Ledger entry."""

    id: str
    title: str
    description: str
    severity: RiskSeverity
    status: Literal["OPEN", "RESOLVED", "MONITORING"]
    category: str
    linked_decision_id: Optional[str] = None
    linked_requirement_ids: List[str] = Field(default_factory=list)
    linked_contradiction_id: Optional[str] = None
    evidence_quote: str = ""
    mitigation_note: str = ""


class ReadinessAssessment(BaseModel):
    """Complete deterministic Scope Risk & Readiness Assessment result."""

    overall_score: int = Field(ge=0, le=100)
    raw_score: int = Field(ge=0, le=100)
    classification: ReadinessClassification
    insufficiently_assessed: bool = False
    blocker_cap_applied: bool = False
    blocker_reasons: List[str] = Field(default_factory=list)
    open_high_risks: int = 0
    open_medium_risks: int = 0
    open_low_risks: int = 0
    unresolved_decisions_count: int = 0
    confirmed_decisions_count: int = 0
    dimensions: List[ReadinessDimensionResult] = Field(default_factory=list)
    risks: List[ScopeRiskItem] = Field(default_factory=list)


class BriefRebuildRequest(BaseModel):
    """Payload to deterministically rebuild a brief after human review or confirmed answers."""

    original_request: str
    project_type: str
    project_summary: str
    requirements: List[Requirement]
    missing_decisions: List[MissingDecision]
    clarification_questions: List[ClarificationQuestion]
    confirmed_client_answers: dict[str, str] = Field(default_factory=dict)
    confirmed_decisions: List[DecisionResolutionSummary] = Field(default_factory=list)
    draft_acceptance_criteria_suggestions: List[str] = Field(default_factory=list)
    optional_ai_suggestions: List[str] = Field(default_factory=list)
    contradictions_count: int = Field(default=0, ge=0)


class BriefRebuildResponse(BaseModel):
    """Rebuilt brief and checklist reflecting reviewed requirements and confirmed answers."""

    counts: AnalysisCounts
    generated_brief: GeneratedBrief
    deliverables_checklist: List[DeliverableChecklistItem]
