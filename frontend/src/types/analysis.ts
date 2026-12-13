export type ClassificationStatus = "CONFIRMED" | "UNCLEAR" | "MISSING";

export type PriorityLevel = "HIGH" | "MEDIUM" | "LOW";

export type RequirementCategory =
  | "objective"
  | "deliverable"
  | "functional"
  | "design"
  | "technical"
  | "scope"
  | "deadline"
  | "quantitative"
  | "responsibility"
  | "quality"
  | "dependency"
  | "other";

export interface EvidenceMatch {
  start: number;
  end: number;
  matched_text: string;
}

export interface Requirement {
  id: string;
  title: string;
  description: string;
  category: RequirementCategory;
  status: ClassificationStatus;
  proposed_status: ClassificationStatus;
  evidence_quote: string | null;
  evidence_matches: EvidenceMatch[];
  evidence_verified: boolean;
  verification_note: string | null;
  explanation: string;
  priority: PriorityLevel | null;
  manually_reviewed: boolean;
}

export interface MissingDecision {
  id: string;
  title: string;
  category: string;
  reason: string;
  priority: PriorityLevel;
  priority_reason: string;
  suggested_question: string;
  related_requirement_ids: string[];
}

export interface VagueTerm {
  id: string;
  term: string;
  evidence_quote: string;
  evidence_matches: EvidenceMatch[];
  needs_clarification: boolean;
  reason: string;
  suggested_clarification: string;
  related_requirement_ids: string[];
}

export interface ContradictionEvidence {
  requirement_id: string;
  quote: string;
  evidence_matches: EvidenceMatch[];
}

export interface Contradiction {
  id: string;
  description: string;
  requirement_ids: string[];
  supporting_evidence: ContradictionEvidence[];
  suggested_resolution_question: string;
  needs_human_review: boolean;
  status_label: string;
}

export interface DependencyEdge {
  id: string;
  source_id: string;
  source_label: string;
  target_id: string;
  target_label: string;
  relationship: string;
  impact_explanation: string;
}

export interface ClarificationQuestion {
  id: string;
  question: string;
  reason: string;
  priority: PriorityLevel;
  related_decision_id: string | null;
  related_requirement_ids: string[];
  suggested_options: string[];
}

export interface DeliverableChecklistItem {
  id: string;
  title: string;
  confirmed: boolean;
  status_label: string;
  source_requirement_id: string | null;
  completed: boolean;
  estimated_hours?: number | null;
}

export interface GeneratedBrief {
  project_overview: string;
  project_objectives: string[];
  confirmed_requirements: string[];
  confirmed_deliverables: string[];
  functional_features: string[];
  constraints_and_deadlines: string[];
  responsibilities: string[];
  outstanding_decisions: string[];
  draft_acceptance_criteria_suggestions: string[];
  optional_ai_suggestions: string[];
  traceability_notes: string[];
}

export interface AnalysisCounts {
  confirmed_requirements: number;
  unclear_requirements: number;
  missing_decisions: number;
  potential_contradictions: number;
}

export interface TokenUsageMetadata {
  model_used: string | null;
  provider_calls_attempted: number;
  provider_calls_succeeded: number;
  usage_metadata_available: boolean;
  prompt_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
}

export interface AnalysisRequestPayload {
  original_request: string;
  optional_project_type?: string | null;
  turnstile_token?: string | null;
  privacy_acknowledged: boolean;
}

export interface AnalysisResponse {
  analysis_id: string;
  mode: "live_gemini" | "sample_demo";
  model_used: string | null;
  original_request: string;
  project_type: string;
  project_summary: string;
  counts: AnalysisCounts;
  requirements: Requirement[];
  missing_decisions: MissingDecision[];
  vague_terms: VagueTerm[];
  contradictions: Contradiction[];
  dependencies: DependencyEdge[];
  clarification_questions: ClarificationQuestion[];
  deliverables_checklist: DeliverableChecklistItem[];
  generated_brief: GeneratedBrief;
  analysis_warnings: string[];
  usage_metadata?: TokenUsageMetadata | null;
  disclosure: string;
}

export interface SampleRequestPreset {
  id: string;
  title: string;
  subtitle: string;
  optional_project_type: string;
  original_request: string;
  is_illustrative: boolean;
}

export interface BackendHealth {
  status: string;
  service: string;
  version: string;
  app_env?: string;
  gemini_configured: boolean;
  gemini_model: string | null;
  turnstile_enabled?: boolean;
  turnstile_ready?: boolean;
  config_message: string | null;
}

export interface BackendReadiness {
  ready: boolean;
  app_env: string;
  checks: Record<string, boolean | null>;
  issues: string[];
}

export type BackendConnectionState =
  | "connecting"
  | "ready"
  | "degraded"
  | "error";

export interface ClarificationResponseState {
  developerNote: string;
  selectedSuggestion: string;
  clientResponseDraft: string;
  confirmedByClient: boolean;
  confirmedResponse: string;
  confirmedAt: string | null;
}

export type DecisionStatus =
  | "Unresolved"
  | "Question Prepared"
  | "Awaiting Client"
  | "Confirmed"
  | "Rejected"
  | "Deferred";

export type RiskSeverity = "HIGH" | "MEDIUM" | "LOW";

export type ReadinessClassification =
  | "Not Ready"
  | "Needs Clarification"
  | "Ready for Estimation"
  | "Ready for Agreement";

export interface DecisionHistoryEvent {
  id: string;
  timestamp: string;
  actor: "system" | "user" | "client_confirmation";
  action: string;
  fromStatus: DecisionStatus | null;
  toStatus: DecisionStatus | null;
  note: string;
}

export interface DecisionLedgerEntry {
  id: string;
  projectId: string;
  title: string;
  category: string;
  impact: RiskSeverity;
  status: DecisionStatus;
  whyItMatters: string;
  evidenceQuote: string;
  evidenceVerified: boolean;
  linkedRequirementIds: string[];
  linkedQuestionId: string | null;
  linkedMissingDecisionId: string | null;
  linkedContradictionId: string | null;
  clarificationQuestion: string;
  clientResponse: string;
  decisionSummary: string;
  owner: string;
  notes: string;
  aiSuggestedOptions: string[];
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  needsReapproval?: boolean;
  reapprovalReason?: string | null;
  internalReviewAcknowledged?: boolean;
  internalReviewAcknowledgedAt?: string | null;
  history: DecisionHistoryEvent[];
}

export interface DecisionResolutionSummaryPayload {
  id: string;
  title: string;
  status: DecisionStatus;
  client_response: string;
  decision_summary: string;
  category: string;
  impact: RiskSeverity;
  linked_missing_decision_id: string | null;
  linked_question_id: string | null;
  linked_contradiction_id: string | null;
  linked_requirement_ids: string[];
  evidence_quote: string;
  owner: string | null;
}

export interface ReadinessDimensionResult {
  key:
    | "scope_clarity"
    | "decision_completeness"
    | "dependency_resolution"
    | "delivery_definition";
  label: string;
  weight: number;
  status: "Assessed" | "Insufficiently Assessed";
  score: number | null;
  summary: string;
}

export interface ScopeRiskItem {
  id: string;
  title: string;
  description: string;
  severity: RiskSeverity;
  status: "OPEN" | "RESOLVED" | "MONITORING";
  category: string;
  linked_decision_id: string | null;
  linked_requirement_ids: string[];
  linked_contradiction_id: string | null;
  evidence_quote: string;
  mitigation_note: string;
}

export interface ReadinessAssessment {
  overall_score: number;
  raw_score: number;
  classification: ReadinessClassification;
  insufficiently_assessed: boolean;
  blocker_cap_applied: boolean;
  blocker_reasons: string[];
  open_high_risks: number;
  open_medium_risks: number;
  open_low_risks: number;
  unresolved_decisions_count: number;
  confirmed_decisions_count: number;
  dimensions: ReadinessDimensionResult[];
  risks: ScopeRiskItem[];
}

export type EditableBriefFieldsMap = Partial<
  Record<keyof GeneratedBrief, boolean>
>;

export interface BriefMergeConflict {
  id: string;
  field: keyof GeneratedBrief;
  fieldLabel: string;
  userEditedLines: string[];
  newlyConfirmedLines: string[];
  message: string;
  createdAt: string;
}

export interface PersistedProjectSummary {
  projectId: string;
  projectName?: string;
  projectType: string;
  snippet: string;
  updatedAt: string;
  lastOpenedAt?: string | null;
  archived?: boolean;
  archivedAt?: string | null;
  readinessScore: number;
  readinessClassification: ReadinessClassification;
  unresolvedDecisions: number;
  totalDecisions: number;
}

export interface BriefRebuildRequestPayload {
  original_request: string;
  project_type: string;
  project_summary: string;
  requirements: Requirement[];
  missing_decisions: MissingDecision[];
  clarification_questions: ClarificationQuestion[];
  confirmed_client_answers: Record<string, string>;
  confirmed_decisions?: DecisionResolutionSummaryPayload[];
  draft_acceptance_criteria_suggestions: string[];
  optional_ai_suggestions: string[];
  contradictions_count: number;
}

export interface BriefRebuildResponsePayload {
  counts: AnalysisCounts;
  generated_brief: GeneratedBrief;
  deliverables_checklist: DeliverableChecklistItem[];
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
}

export interface UserProfile {
  id: string;
  email: string;
  display_name: string;
  created_at: string | null;
}

export type TraceabilityEdgeOrigin =
  | "explicit"
  | "user_approved"
  | "unapproved_suggestion";

export type TraceabilityEntityType =
  | "requirement"
  | "clarification"
  | "missing_decision"
  | "decision"
  | "contradiction"
  | "risk"
  | "deliverable";

export interface UserTraceabilityLink {
  id: string;
  requirementId: string;
  targetType: "deliverable" | "decision" | "requirement";
  targetId: string;
  relationship: string;
  rationale: string;
  approvedByUser: true;
  createdAt: string;
}

export interface TraceabilityLinkEdge {
  id: string;
  sourceType: TraceabilityEntityType;
  sourceId: string;
  sourceLabel: string;
  targetType: TraceabilityEntityType;
  targetId: string;
  targetLabel: string;
  relationship: string;
  origin: TraceabilityEdgeOrigin;
  explanation: string;
}

export interface DanglingTraceabilityReference {
  id: string;
  sourceType: TraceabilityEntityType;
  sourceId: string;
  missingTargetType: TraceabilityEntityType | "unknown";
  missingTargetId: string;
  detail: string;
}

export interface RequirementTraceSummary {
  requirementId: string;
  title: string;
  status: ClassificationStatus;
  evidenceQuote: string | null;
  evidenceVerified: boolean;
  linkedQuestionIds: string[];
  linkedMissingDecisionIds: string[];
  linkedDecisionIds: string[];
  linkedContradictionIds: string[];
  linkedRiskIds: string[];
  linkedDeliverableIds: string[];
  downstreamRequirementIds: string[];
  upstreamRequirementIds: string[];
  edges: TraceabilityLinkEdge[];
  hasIncompleteTraceability: boolean;
}

export interface ProjectTraceabilityGraph {
  tracesByRequirementId: Record<string, RequirementTraceSummary>;
  allEdges: TraceabilityLinkEdge[];
  unlinkedRequirements: Requirement[];
  unlinkedDeliverables: DeliverableChecklistItem[];
  danglingReferences: DanglingTraceabilityReference[];
}

export interface EffortImpactSummary {
  status: "quantified" | "partial" | "unknown";
  affectedDeliverablesCount: number;
  estimatedDeliverablesCount: number;
  unestimatedDeliverablesCount: number;
  totalEstimatedHours: number | null;
  note: string;
}

export interface ScopeChangeImpactPreview {
  requirementId: string;
  currentTitle: string;
  currentDescription: string;
  currentStatus: ClassificationStatus;
  proposedTitle: string;
  proposedDescription: string;
  proposedStatus: ClassificationStatus;
  changeSummary: string;
  directlyAffectedIds: string[];
  transitivelyAffectedIds: string[];
  impactedRequirementIds: string[];
  impactedDecisionIds: string[];
  impactedClarificationIds: string[];
  impactedRiskIds: string[];
  impactedDeliverableIds: string[];
  confirmedDecisionsRequiringReapproval: string[];
  ripplePaths: string[];
  effortImpact: EffortImpactSummary;
  readinessBefore: ReadinessAssessment;
  readinessAfter: ReadinessAssessment;
}

export interface ScopeChangeRecord {
  id: string;
  requirementId: string;
  previousTitle: string;
  previousDescription: string;
  previousStatus: ClassificationStatus;
  proposedTitle: string;
  proposedDescription: string;
  proposedStatus: ClassificationStatus;
  changeSummary: string;
  affectedRequirementIds: string[];
  affectedDecisionIds: string[];
  affectedClarificationIds: string[];
  affectedRiskIds: string[];
  affectedDeliverableIds: string[];
  reapprovalDecisionIds: string[];
  ripplePaths: string[];
  effortImpact: EffortImpactSummary;
  readinessScoreBefore: number;
  readinessScoreAfter: number;
  createdAt: string;
  appliedAt: string | null;
  status: "proposed" | "applied" | "cancelled";
}

export interface PersistedProjectState {
  version: 1;
  projectTitle?: string | null;
  archived?: boolean;
  archivedAt?: string | null;
  lastOpenedAt?: string | null;
  analysis: AnalysisResponse;
  clarificationResponses: Record<string, ClarificationResponseState>;
  decisionLedger: DecisionLedgerEntry[];
  editableBrief: GeneratedBrief | null;
  checklist: DeliverableChecklistItem[];
  editedBriefFields?: EditableBriefFieldsMap;
  removedChecklistIds?: string[];
  briefMergeConflicts?: BriefMergeConflict[];
  traceabilityLinks?: UserTraceabilityLink[];
  scopeChangeHistory?: ScopeChangeRecord[];
  updatedAt: string;
}

export interface CloudProjectSummary {
  id: string;
  owner_id: string;
  project_name: string;
  project_type: string;
  snippet: string;
  schema_version: number;
  version: number;
  readiness_score: number;
  readiness_classification: ReadinessClassification;
  unresolved_decisions: number;
  total_decisions: number;
  is_example: boolean;
  archived?: boolean;
  archived_at?: string | null;
  last_opened_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CloudProjectRecord extends CloudProjectSummary {
  state: PersistedProjectState;
}

export interface ProjectCreateOrUpdatePayload {
  project_name?: string | null;
  schema_version?: number;
  expected_version?: number | null;
  is_example?: boolean;
  state: PersistedProjectState;
}

export interface ProjectMigrationItemResult {
  project_id: string;
  original_project_id: string;
  status: "migrated" | "skipped_duplicate" | "conflict" | "error";
  detail: string;
  project: CloudProjectRecord | null;
}

export interface ProjectMigrationResponse {
  results: ProjectMigrationItemResult[];
  migrated_count: number;
  skipped_count: number;
  conflict_count: number;
  error_count: number;
}

export type CloudSyncStatus =
  | "idle"
  | "saving"
  | "saved"
  | "pending"
  | "offline"
  | "error"
  | "conflict";

export type ReviewLinkStoredStatus =
  | "pending"
  | "approved"
  | "changes_requested"
  | "commented";

export type ReviewLinkEffectiveStatus =
  | ReviewLinkStoredStatus
  | "expired"
  | "revoked";

export type ReviewResponseType = "approve_scope" | "request_changes" | "comment";
export type ReviewTargetType = "overall" | "requirement" | "deliverable" | "decision";

export interface ReviewRequirementSnapshot {
  id: string;
  title: string;
  description: string;
  category: string;
  status: ClassificationStatus;
  evidence_quote?: string | null;
}

export interface ReviewDeliverableSnapshot {
  id: string;
  title: string;
  status_label: string;
  confirmed: boolean;
  estimated_hours?: number | null;
}

export interface ReviewDecisionSnapshot {
  id: string;
  title: string;
  category: string;
  status: DecisionStatus;
  clarification_question: string;
  decision_summary: string;
  client_response: string;
}

export interface ClientReviewSnapshotPayload {
  project_title: string;
  project_type: string;
  review_instructions: string;
  project_overview: string;
  project_objectives: string[];
  requirements: ReviewRequirementSnapshot[];
  deliverables: ReviewDeliverableSnapshot[];
  decisions_for_review: ReviewDecisionSnapshot[];
  constraints_and_deadlines: string[];
  responsibilities: string[];
}

export interface CreateReviewLinkRequest {
  expires_in_days?: number;
  review_instructions?: string;
  included_requirement_ids?: string[] | null;
  included_deliverable_ids?: string[] | null;
  included_decision_ids?: string[] | null;
  include_effort_estimates?: boolean;
  revoke_existing_active?: boolean;
}

export interface PublicClientReviewResponseItem {
  id: string;
  review_link_id: string;
  snapshot_hash: string;
  response_type: ReviewResponseType;
  client_display_name: string;
  comment: string;
  target_item_type: ReviewTargetType;
  target_item_id: string | null;
  created_at: string;
}

export interface ClientReviewResponseItem extends PublicClientReviewResponseItem {
  applied_to_ledger: boolean;
  applied_at: string | null;
}

export interface OwnerReviewLinkRecord {
  id: string;
  project_id: string;
  snapshot_version: number;
  snapshot_hash: string;
  snapshot_is_latest: boolean;
  status: ReviewLinkStoredStatus;
  effective_status: ReviewLinkEffectiveStatus;
  expires_at: string;
  revoked_at: string | null;
  replaced_by_id: string | null;
  latest_response_at: string | null;
  created_at: string;
  updated_at: string;
  snapshot_payload: ClientReviewSnapshotPayload;
  responses: ClientReviewResponseItem[];
}

export interface CreateReviewLinkResponse {
  review_link: OwnerReviewLinkRecord;
  raw_token: string;
  share_fragment_path: string;
}

export interface ReviewLinkPreviewResponse {
  project_id: string;
  snapshot_version: number;
  snapshot_hash: string;
  snapshot_payload: ClientReviewSnapshotPayload;
}

export interface ProjectReviewLinksListResponse {
  project_id: string;
  current_project_version: number;
  review_links: OwnerReviewLinkRecord[];
}

export interface PublicReviewInspectResponse {
  review_id: string;
  status: ReviewLinkStoredStatus;
  snapshot_version: number;
  snapshot_hash: string;
  snapshot_is_latest: boolean;
  expires_at: string;
  created_at: string;
  latest_response_at: string | null;
  snapshot_payload: ClientReviewSnapshotPayload;
  responses: PublicClientReviewResponseItem[];
}

export interface PublicReviewSubmitRequest {
  token: string;
  response_type: ReviewResponseType;
  client_display_name?: string;
  comment?: string;
  target_item_type?: ReviewTargetType;
  target_item_id?: string | null;
  submission_key?: string | null;
  turnstile_token?: string | null;
}

export interface PublicReviewSubmitResponse {
  ok: boolean;
  duplicate: boolean;
  review_status: ReviewLinkStoredStatus;
  response: PublicClientReviewResponseItem;
}
