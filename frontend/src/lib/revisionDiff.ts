import type {
  BriefMergeConflict,
  ComparisonReviewLinkSummary,
  DecisionLedgerEntry,
  DeliverableChecklistItem,
  FeedbackDeliverableChangeItem,
  FeedbackProposalRecord,
  FeedbackSkippedOperationItem,
  FeedbackSkippedProposalItem,
  GeneratedBrief,
  PersistedProjectState,
  ReadinessAssessment,
  ReadinessDimensionResult,
  RemovedRequirementRecord,
  Requirement,
  RevisionCompareResponse,
  RevisionReviewMetadata,
  ScopeChangeRecord,
  SourceFeedbackResponseRecord,
  UserTraceabilityLink,
} from "@/types/analysis";
import { getChecklistDeletionKey } from "@/lib/briefMerge";
import { computeReadinessAssessment } from "@/lib/readiness";

export interface ProposalProvenanceSummary {
  proposalId: string;
  batchId: string;
  proposalType: FeedbackProposalRecord["proposal_type"] | null;
  ownerStatus: FeedbackProposalRecord["owner_status"] | null;
  effectiveTitle: string;
  effectiveDescription: string;
  verbatimQuote: string;
  quoteVerified: boolean;
  sourceResponseId: string;
  sourceClientName: string;
  sourceComment: string;
  sourceReviewLinkId: string;
  sourceSnapshotHash: string;
  sourceSnapshotVersion: number | null;
  sourceLinkRevokedAt: string | null;
}

export interface RequirementFieldDelta {
  field: string;
  before: string;
  after: string;
}

export interface RequirementDiffItem {
  id: string;
  changeType: "added" | "modified" | "removed";
  before: Requirement | null;
  after: Requirement | null;
  tombstone: RemovedRequirementRecord | null;
  fieldDeltas: RequirementFieldDelta[];
  provenance: ProposalProvenanceSummary | null;
}

export interface ChecklistDiffItem {
  stableKey: string;
  changeType: "added" | "modified" | "removed";
  isCustom: boolean;
  before: DeliverableChecklistItem | null;
  after: DeliverableChecklistItem | null;
  changedFields: Array<"title" | "completed" | "estimated_hours" | "confirmed" | "status_label" | "source_requirement_id">;
  sourceProposalId: string | null;
  provenance: ProposalProvenanceSummary | null;
}

export interface BriefSectionDiffItem {
  field: keyof GeneratedBrief;
  label: string;
  isOverview: boolean;
  hasChanges: boolean;
  beforeOverview: string;
  afterOverview: string;
  addedLines: string[];
  removedLines: string[];
  unchangedLines: string[];
}

export interface ReapprovalDecisionDiffItem {
  decisionId: string;
  title: string;
  category: string;
  originalClientResponse: string;
  originalConfirmedAt: string | null;
  reapprovalReason: string;
  decisionSummary: string;
}

export interface SuggestedUnresolvedDecisionDiffItem {
  decisionId: string;
  title: string;
  category: string;
  impact: DecisionLedgerEntry["impact"];
  whyItMatters: string;
  clarificationQuestion: string;
  evidenceQuote: string | null;
  notes: string;
  status: DecisionLedgerEntry["status"];
}

export interface TraceabilityLinkDiffItem {
  link: UserTraceabilityLink;
  changeType: "added" | "removed";
  removalCause:
    | "side_effect_of_removed_requirement"
    | "explicit_link_removal"
    | null;
  removedRequirementId: string | null;
}

export interface MergeConflictDiffItem {
  conflict: BriefMergeConflict;
  preservedManualContent: string | string[] | null;
}

export interface ReadinessDimensionDiffItem {
  key: ReadinessDimensionResult["key"];
  label: string;
  weightPercent: number;
  beforeScore: number | null;
  afterScore: number | null;
  delta: number | null;
  beforeStatus: string;
  afterStatus: string;
}

export interface ReadinessDiffSummary {
  before: ReadinessAssessment;
  after: ReadinessAssessment;
  overallDelta: number;
  rawDelta: number;
  classificationChanged: boolean;
  blockerCapChanged: boolean;
  dimensions: ReadinessDimensionDiffItem[];
}

export interface SkippedProposalDisplayItem {
  proposalId: string;
  code: string;
  reason: string;
  title: string;
  provenance: ProposalProvenanceSummary | null;
}

export interface RevisionDiffResult {
  baselineAvailable: boolean;
  baselineExact: boolean;
  baselineUnavailableReason: string | null;
  projectTitleBefore: string;
  projectTitleAfter: string;
  projectTitleChanged: boolean;
  requirements: {
    added: RequirementDiffItem[];
    modified: RequirementDiffItem[];
    removed: RequirementDiffItem[];
    unchangedCount: number;
  };
  deliverables: {
    added: ChecklistDiffItem[];
    modified: ChecklistDiffItem[];
    removed: ChecklistDiffItem[];
    unchangedCount: number;
    preservedCustomCount: number;
    deliverableChangesMeta: FeedbackDeliverableChangeItem[];
  };
  briefSections: BriefSectionDiffItem[];
  decisions: {
    reapprovalRequired: ReapprovalDecisionDiffItem[];
    newlySuggestedUnresolved: SuggestedUnresolvedDecisionDiffItem[];
    otherModifiedCount: number;
  };
  traceability: {
    addedLinks: TraceabilityLinkDiffItem[];
    removedExplicitLinks: TraceabilityLinkDiffItem[];
    removedByRequirementCleanup: TraceabilityLinkDiffItem[];
    dependencyEdgesRemovedCount: number;
  };
  manualEdits: {
    preservedFieldKeys: string[];
    newlyIntroducedConflicts: MergeConflictDiffItem[];
    totalConflictsInDraft: number;
  };
  scopeChangeHistory: {
    addedEntries: ScopeChangeRecord[];
  };
  readiness: ReadinessDiffSummary | null;
  proposals: {
    applied: ProposalProvenanceSummary[];
    skipped: SkippedProposalDisplayItem[];
    skippedOperations: FeedbackSkippedOperationItem[];
  };
}

const BRIEF_SECTION_ORDER: Array<{
  field: keyof GeneratedBrief;
  label: string;
  isOverview?: boolean;
}> = [
  { field: "project_overview", label: "1. Project Overview", isOverview: true },
  { field: "project_objectives", label: "2. Project Objectives" },
  { field: "confirmed_requirements", label: "3. Confirmed Requirements" },
  { field: "confirmed_deliverables", label: "4. Confirmed Deliverables" },
  { field: "functional_features", label: "5. Functional Features" },
  { field: "constraints_and_deadlines", label: "6. Constraints and Deadlines" },
  { field: "responsibilities", label: "7. Responsibilities" },
  { field: "outstanding_decisions", label: "8. Outstanding Decisions (Pending Client)" },
  {
    field: "draft_acceptance_criteria_suggestions",
    label: "9. Draft Acceptance Criteria Suggestions",
  },
  { field: "optional_ai_suggestions", label: "10. Optional AI Suggestions" },
  { field: "traceability_notes", label: "11. Traceability Notes" },
];

const DIMENSION_ORDER: Array<{
  key: ReadinessDimensionResult["key"];
  label: string;
  weightPercent: number;
}> = [
  { key: "scope_clarity", label: "Scope Clarity", weightPercent: 35 },
  { key: "decision_completeness", label: "Decision Completeness", weightPercent: 30 },
  { key: "dependency_resolution", label: "Dependency Resolution", weightPercent: 20 },
  { key: "delivery_definition", label: "Delivery Definition", weightPercent: 15 },
];

function normStr(val: string | null | undefined): string {
  return (val ?? "").trim();
}

function normalizedSetSignature(items: Array<string | number> | null | undefined): string {
  if (!items || items.length === 0) return "";
  return Array.from(new Set(items.map((x) => String(x).trim()).filter(Boolean)))
    .sort()
    .join("\u0001");
}

function normalizedChecklistStableKey(
  item: DeliverableChecklistItem,
  seenKeys: Map<string, number>
): string {
  let base: string;
  if (item.id.startsWith("DEL-CUSTOM-")) {
    base = `custom:${item.id}`;
  } else if (item.source_requirement_id) {
    base = `req:${item.source_requirement_id}`;
  } else {
    base = getChecklistDeletionKey(item);
  }
  const count = seenKeys.get(base) ?? 0;
  seenKeys.set(base, count + 1);
  return count === 0 ? base : `${base}#${count}`;
}

function resolveBrief(state: PersistedProjectState): GeneratedBrief {
  return state.editableBrief ?? state.analysis.generated_brief;
}

function resolveChecklist(state: PersistedProjectState): DeliverableChecklistItem[] {
  if (state.checklist && state.checklist.length > 0) {
    return state.checklist;
  }
  return state.analysis.deliverables_checklist ?? [];
}

function diffMultisetLines(
  beforeLines: string[],
  afterLines: string[]
): { added: string[]; removed: string[]; unchanged: string[] } {
  const normBefore = beforeLines.map((s) => s.trim()).filter(Boolean);
  const normAfter = afterLines.map((s) => s.trim()).filter(Boolean);

  const afterCounts = new Map<string, number>();
  for (const line of normAfter) {
    afterCounts.set(line, (afterCounts.get(line) ?? 0) + 1);
  }

  const unchanged: string[] = [];
  const removed: string[] = [];
  const consumedFromAfter = new Map<string, number>();

  for (const line of normBefore) {
    const remaining = (afterCounts.get(line) ?? 0) - (consumedFromAfter.get(line) ?? 0);
    if (remaining > 0) {
      unchanged.push(line);
      consumedFromAfter.set(line, (consumedFromAfter.get(line) ?? 0) + 1);
    } else {
      removed.push(line);
    }
  }

  const beforeConsumed = new Map<string, number>(consumedFromAfter);
  const added: string[] = [];
  for (const line of normAfter) {
    const skip = beforeConsumed.get(line) ?? 0;
    if (skip > 0) {
      beforeConsumed.set(line, skip - 1);
    } else {
      added.push(line);
    }
  }

  return { added, removed, unchanged };
}

function buildProvenanceResolver(
  proposals: FeedbackProposalRecord[],
  sourceResponses: SourceFeedbackResponseRecord[],
  reviewLinks: ComparisonReviewLinkSummary[]
): {
  byId: Map<string, ProposalProvenanceSummary>;
  resolve: (proposalId?: string | null) => ProposalProvenanceSummary | null;
} {
  const respById = new Map(sourceResponses.map((r) => [r.id, r]));
  const linkById = new Map(reviewLinks.map((l) => [l.id, l]));
  const byId = new Map<string, ProposalProvenanceSummary>();

  for (const p of proposals) {
    const resp = respById.get(p.source_response_id);
    const link = linkById.get(p.source_review_link_id);
    const effectiveTitle = p.owner_edited_title
      ? p.owner_edited_title
      : p.proposed_title;
    const effectiveDescription =
      p.owner_edited_description !== null
        ? p.owner_edited_description
        : p.proposed_description;

    byId.set(p.id, {
      proposalId: p.id,
      batchId: p.batch_id,
      proposalType: p.proposal_type,
      ownerStatus: p.owner_status,
      effectiveTitle,
      effectiveDescription,
      verbatimQuote: p.verbatim_quote,
      quoteVerified: p.quote_verified,
      sourceResponseId: p.source_response_id,
      sourceClientName:
        resp?.client_display_name || p.source_client_display_name || "Client reviewer",
      sourceComment: resp?.comment || p.source_comment || "",
      sourceReviewLinkId: p.source_review_link_id,
      sourceSnapshotHash: p.source_snapshot_hash,
      sourceSnapshotVersion: link?.snapshot_version ?? resp?.snapshot_version ?? null,
      sourceLinkRevokedAt: link?.revoked_at ?? null,
    });
  }

  return {
    byId,
    resolve: (proposalId?: string | null) =>
      proposalId ? byId.get(proposalId) ?? null : null,
  };
}

export function computeRevisionDiff(input: {
  baselineState: PersistedProjectState | null;
  baselineAvailable: boolean;
  baselineExact: boolean;
  baselineUnavailableReason?: string | null;
  draftState: PersistedProjectState;
  reviewMetadata?: RevisionReviewMetadata | null;
  appliedProposals?: FeedbackProposalRecord[];
  skippedProposals?: FeedbackProposalRecord[];
  sourceResponses?: SourceFeedbackResponseRecord[];
  reviewLinks?: ComparisonReviewLinkSummary[];
}): RevisionDiffResult {
  const allProposals = [
    ...(input.appliedProposals ?? []),
    ...(input.skippedProposals ?? []),
  ];
  const { byId: provMap, resolve: resolveProv } = buildProvenanceResolver(
    allProposals,
    input.sourceResponses ?? [],
    input.reviewLinks ?? []
  );

  const reviewMeta = input.reviewMetadata ?? {};
  const appliedList: ProposalProvenanceSummary[] = [];
  const appliedSeen = new Set<string>();
  const orderedAppliedIds =
    reviewMeta.applied_proposal_ids && reviewMeta.applied_proposal_ids.length > 0
      ? reviewMeta.applied_proposal_ids
      : (input.appliedProposals ?? []).map((p) => p.id);
  for (const pid of orderedAppliedIds) {
    if (appliedSeen.has(pid)) continue;
    appliedSeen.add(pid);
    const prov = provMap.get(pid);
    if (prov) appliedList.push(prov);
  }

  const skippedList: SkippedProposalDisplayItem[] = (
    reviewMeta.skipped_proposals ?? []
  ).map((sp: FeedbackSkippedProposalItem) => {
    const prov = provMap.get(sp.proposal_id) ?? null;
    return {
      proposalId: sp.proposal_id,
      code: sp.code,
      reason: sp.reason,
      title: prov?.effectiveTitle || sp.proposal_id,
      provenance: prov,
    };
  });

  if (!input.baselineAvailable || !input.baselineState) {
    return {
      baselineAvailable: false,
      baselineExact: false,
      baselineUnavailableReason:
        input.baselineUnavailableReason ??
        "Exact baseline snapshot is unavailable for this revision.",
      projectTitleBefore: "",
      projectTitleAfter:
        normStr(input.draftState.projectTitle) ||
        normStr(input.draftState.analysis.project_type),
      projectTitleChanged: false,
      requirements: { added: [], modified: [], removed: [], unchangedCount: 0 },
      deliverables: {
        added: [],
        modified: [],
        removed: [],
        unchangedCount: 0,
        preservedCustomCount: 0,
        deliverableChangesMeta: reviewMeta.deliverable_changes ?? [],
      },
      briefSections: [],
      decisions: {
        reapprovalRequired: [],
        newlySuggestedUnresolved: [],
        otherModifiedCount: 0,
      },
      traceability: {
        addedLinks: [],
        removedExplicitLinks: [],
        removedByRequirementCleanup: [],
        dependencyEdgesRemovedCount: 0,
      },
      manualEdits: {
        preservedFieldKeys: [],
        newlyIntroducedConflicts: [],
        totalConflictsInDraft: input.draftState.briefMergeConflicts?.length ?? 0,
      },
      scopeChangeHistory: { addedEntries: [] },
      readiness: null,
      proposals: {
        applied: appliedList,
        skipped: skippedList,
        skippedOperations: reviewMeta.skipped_operations ?? [],
      },
    };
  }

  const base = input.baselineState;
  const draft = input.draftState;

  const projectTitleBefore =
    normStr(base.projectTitle) || normStr(base.analysis.project_type);
  const projectTitleAfter =
    normStr(draft.projectTitle) || normStr(draft.analysis.project_type);

  // 1. Requirements diff keyed strictly by Requirement.id
  const baseReqs = new Map(base.analysis.requirements.map((r) => [r.id, r]));
  const draftReqs = new Map(draft.analysis.requirements.map((r) => [r.id, r]));
  const tombstonesById = new Map(
    (draft.removedRequirements ?? []).map((rr) => [rr.id, rr])
  );

  const reqAdded: RequirementDiffItem[] = [];
  const reqModified: RequirementDiffItem[] = [];
  const reqRemoved: RequirementDiffItem[] = [];
  let reqUnchangedCount = 0;

  for (const [id, dReq] of draftReqs.entries()) {
    const bReq = baseReqs.get(id);
    if (!bReq) {
      reqAdded.push({
        id,
        changeType: "added",
        before: null,
        after: dReq,
        tombstone: null,
        fieldDeltas: [],
        provenance: resolveProv(dReq.feedback_provenance?.proposal_id),
      });
      continue;
    }

    const deltas: RequirementFieldDelta[] = [];
    if (normStr(bReq.title) !== normStr(dReq.title)) {
      deltas.push({ field: "Title", before: bReq.title, after: dReq.title });
    }
    if (normStr(bReq.description) !== normStr(dReq.description)) {
      deltas.push({
        field: "Description",
        before: bReq.description,
        after: dReq.description,
      });
    }
    if (bReq.status !== dReq.status) {
      deltas.push({ field: "Status", before: bReq.status, after: dReq.status });
    }
    if (bReq.category !== dReq.category) {
      deltas.push({
        field: "Category",
        before: bReq.category,
        after: dReq.category,
      });
    }
    if (normStr(bReq.priority) !== normStr(dReq.priority)) {
      deltas.push({
        field: "Priority",
        before: normStr(bReq.priority) || "(none)",
        after: normStr(dReq.priority) || "(none)",
      });
    }
    if (normStr(bReq.evidence_quote) !== normStr(dReq.evidence_quote)) {
      deltas.push({
        field: "Evidence Quote",
        before: normStr(bReq.evidence_quote),
        after: normStr(dReq.evidence_quote),
      });
    }
    const provBefore = bReq.feedback_provenance?.proposal_id ?? "";
    const provAfter = dReq.feedback_provenance?.proposal_id ?? "";
    if (deltas.length > 0 || (provAfter && provAfter !== provBefore)) {
      reqModified.push({
        id,
        changeType: "modified",
        before: bReq,
        after: dReq,
        tombstone: null,
        fieldDeltas: deltas,
        provenance: resolveProv(dReq.feedback_provenance?.proposal_id),
      });
    } else {
      reqUnchangedCount += 1;
    }
  }

  const removedReqIdSet = new Set<string>();
  for (const [id, bReq] of baseReqs.entries()) {
    if (draftReqs.has(id)) continue;
    removedReqIdSet.add(id);
    const tomb = tombstonesById.get(id) ?? null;
    reqRemoved.push({
      id,
      changeType: "removed",
      before: bReq,
      after: null,
      tombstone: tomb,
      fieldDeltas: [],
      provenance: resolveProv(
        tomb?.removed_by_proposal_id ?? tomb?.feedback_provenance?.proposal_id
      ),
    });
  }

  // 2. Deliverables & Checklist diff keyed by stable identity (never shifting positional DEL-001/DEL-002!)
  const baseClSeen = new Map<string, number>();
  const draftClSeen = new Map<string, number>();
  const baseClMap = new Map<string, DeliverableChecklistItem>();
  const draftClMap = new Map<string, DeliverableChecklistItem>();
  for (const item of resolveChecklist(base)) {
    baseClMap.set(normalizedChecklistStableKey(item, baseClSeen), item);
  }
  for (const item of resolveChecklist(draft)) {
    draftClMap.set(normalizedChecklistStableKey(item, draftClSeen), item);
  }

  const delChangesByTarget = new Map<string, FeedbackDeliverableChangeItem>();
  for (const dc of reviewMeta.deliverable_changes ?? []) {
    delChangesByTarget.set(dc.deliverable_id, dc);
  }

  const delAdded: ChecklistDiffItem[] = [];
  const delModified: ChecklistDiffItem[] = [];
  const delRemoved: ChecklistDiffItem[] = [];
  let delUnchangedCount = 0;
  let preservedCustomCount = 0;

  for (const [key, dItem] of draftClMap.entries()) {
    const isCustom = dItem.id.startsWith("DEL-CUSTOM-");
    const bItem = baseClMap.get(key);
    const linkedMeta =
      (dItem.source_requirement_id
        ? delChangesByTarget.get(dItem.source_requirement_id)
        : undefined) ?? delChangesByTarget.get(dItem.id);
    const propId =
      linkedMeta?.source_proposal_id ??
      (dItem.source_requirement_id
        ? draftReqs.get(dItem.source_requirement_id)?.feedback_provenance?.proposal_id
        : undefined) ??
      null;

    if (!bItem) {
      delAdded.push({
        stableKey: key,
        changeType: "added",
        isCustom,
        before: null,
        after: dItem,
        changedFields: [],
        sourceProposalId: propId,
        provenance: resolveProv(propId),
      });
      continue;
    }

    const changedFields: ChecklistDiffItem["changedFields"] = [];
    if (normStr(bItem.title) !== normStr(dItem.title)) {
      changedFields.push("title");
    }
    if (Boolean(bItem.completed) !== Boolean(dItem.completed)) {
      changedFields.push("completed");
    }
    if ((bItem.estimated_hours ?? null) !== (dItem.estimated_hours ?? null)) {
      changedFields.push("estimated_hours");
    }
    if (Boolean(bItem.confirmed) !== Boolean(dItem.confirmed)) {
      changedFields.push("confirmed");
    }
    if (normStr(bItem.status_label) !== normStr(dItem.status_label)) {
      changedFields.push("status_label");
    }
    if (
      normStr(bItem.source_requirement_id) !==
      normStr(dItem.source_requirement_id)
    ) {
      changedFields.push("source_requirement_id");
    }

    if (changedFields.length > 0) {
      delModified.push({
        stableKey: key,
        changeType: "modified",
        isCustom,
        before: bItem,
        after: dItem,
        changedFields,
        sourceProposalId: propId,
        provenance: resolveProv(propId),
      });
    } else {
      delUnchangedCount += 1;
      if (isCustom) preservedCustomCount += 1;
    }
  }

  for (const [key, bItem] of baseClMap.entries()) {
    if (draftClMap.has(key)) continue;
    const isCustom = bItem.id.startsWith("DEL-CUSTOM-");
    const removedMeta =
      delChangesByTarget.get(`req:${bItem.source_requirement_id ?? ""}`) ??
      delChangesByTarget.get(bItem.id);
    const propId =
      removedMeta?.source_proposal_id ??
      (bItem.source_requirement_id
        ? tombstonesById.get(bItem.source_requirement_id)?.removed_by_proposal_id
        : undefined) ??
      null;
    delRemoved.push({
      stableKey: key,
      changeType: "removed",
      isCustom,
      before: bItem,
      after: null,
      changedFields: [],
      sourceProposalId: propId,
      provenance: resolveProv(propId),
    });
  }

  // 3. Brief sections diff (order- & whitespace-normalized)
  const baseBrief = resolveBrief(base);
  const draftBrief = resolveBrief(draft);
  const briefSections: BriefSectionDiffItem[] = BRIEF_SECTION_ORDER.map(
    ({ field, label, isOverview }) => {
      if (isOverview) {
        const beforeOv = normStr(
          typeof baseBrief[field] === "string" ? (baseBrief[field] as string) : ""
        );
        const afterOv = normStr(
          typeof draftBrief[field] === "string" ? (draftBrief[field] as string) : ""
        );
        return {
          field,
          label,
          isOverview: true,
          hasChanges: beforeOv !== afterOv,
          beforeOverview: beforeOv,
          afterOverview: afterOv,
          addedLines: [],
          removedLines: [],
          unchangedLines: beforeOv === afterOv && beforeOv ? [afterOv] : [],
        };
      }
      const beforeArr = Array.isArray(baseBrief[field])
        ? (baseBrief[field] as string[])
        : [];
      const afterArr = Array.isArray(draftBrief[field])
        ? (draftBrief[field] as string[])
        : [];
      const { added, removed, unchanged } = diffMultisetLines(
        beforeArr,
        afterArr
      );
      return {
        field,
        label,
        isOverview: false,
        hasChanges: added.length > 0 || removed.length > 0,
        beforeOverview: "",
        afterOverview: "",
        addedLines: added,
        removedLines: removed,
        unchangedLines: unchanged,
      };
    }
  );

  // 4. Decision Ledger diff
  const baseDecs = new Map((base.decisionLedger ?? []).map((d) => [d.id, d]));
  const draftDecs = new Map((draft.decisionLedger ?? []).map((d) => [d.id, d]));
  const reapprovalRequired: ReapprovalDecisionDiffItem[] = [];
  const newlySuggestedUnresolved: SuggestedUnresolvedDecisionDiffItem[] = [];
  let otherModifiedCount = 0;

  for (const [id, dDec] of draftDecs.entries()) {
    const bDec = baseDecs.get(id);
    if (!bDec) {
      if (dDec.status !== "Confirmed" && dDec.status !== "Rejected") {
        newlySuggestedUnresolved.push({
          decisionId: id,
          title: dDec.title,
          category: dDec.category,
          impact: dDec.impact,
          whyItMatters: dDec.whyItMatters,
          clarificationQuestion: dDec.clarificationQuestion,
          evidenceQuote: dDec.evidenceQuote ?? null,
          notes: dDec.notes ?? "",
          status: dDec.status,
        });
      } else {
        otherModifiedCount += 1;
      }
      continue;
    }

    const newlyFlaggedReapproval =
      dDec.status === "Confirmed" &&
      Boolean(dDec.needsReapproval) &&
      (!bDec.needsReapproval ||
        normStr(bDec.reapprovalReason) !== normStr(dDec.reapprovalReason));
    if (newlyFlaggedReapproval) {
      reapprovalRequired.push({
        decisionId: id,
        title: dDec.title,
        category: dDec.category,
        originalClientResponse: dDec.clientResponse,
        originalConfirmedAt: dDec.confirmedAt ?? null,
        reapprovalReason:
          dDec.reapprovalReason || "Impacted by accepted client feedback changes.",
        decisionSummary: dDec.decisionSummary,
      });
      continue;
    }

    const decChanged =
      normStr(bDec.title) !== normStr(dDec.title) ||
      bDec.status !== dDec.status ||
      normStr(bDec.clientResponse) !== normStr(dDec.clientResponse) ||
      normStr(bDec.decisionSummary) !== normStr(dDec.decisionSummary) ||
      normStr(bDec.whyItMatters) !== normStr(dDec.whyItMatters) ||
      normStr(bDec.clarificationQuestion) !== normStr(dDec.clarificationQuestion) ||
      normalizedSetSignature(bDec.linkedRequirementIds) !==
        normalizedSetSignature(dDec.linkedRequirementIds);
    if (decChanged) {
      otherModifiedCount += 1;
    }
  }

  // 5. Traceability links (explicitly separated from removed requirement tombstones)
  const baseLinks = new Map((base.traceabilityLinks ?? []).map((l) => [l.id, l]));
  const draftLinks = new Map((draft.traceabilityLinks ?? []).map((l) => [l.id, l]));
  const addedLinks: TraceabilityLinkDiffItem[] = [];
  const removedExplicitLinks: TraceabilityLinkDiffItem[] = [];
  const removedByRequirementCleanup: TraceabilityLinkDiffItem[] = [];

  for (const [id, link] of draftLinks.entries()) {
    if (!baseLinks.has(id)) {
      addedLinks.push({
        link,
        changeType: "added",
        removalCause: null,
        removedRequirementId: null,
      });
    }
  }
  for (const [id, link] of baseLinks.entries()) {
    if (draftLinks.has(id)) continue;
    const removedReqRef = removedReqIdSet.has(link.requirementId)
      ? link.requirementId
      : link.targetType === "requirement" && removedReqIdSet.has(link.targetId)
      ? link.targetId
      : null;
    if (removedReqRef) {
      removedByRequirementCleanup.push({
        link,
        changeType: "removed",
        removalCause: "side_effect_of_removed_requirement",
        removedRequirementId: removedReqRef,
      });
    } else {
      removedExplicitLinks.push({
        link,
        changeType: "removed",
        removalCause: "explicit_link_removal",
        removedRequirementId: null,
      });
    }
  }

  const baseEdges = base.analysis.dependencies ?? [];
  const draftEdgeKeys = new Set(
    (draft.analysis.dependencies ?? []).map(
      (e) => `${e.source_id}=>${e.target_id}:${e.relationship}`
    )
  );
  const dependencyEdgesRemovedCount = baseEdges.filter(
    (e) => !draftEdgeKeys.has(`${e.source_id}=>${e.target_id}:${e.relationship}`)
  ).length;

  // 6. Manual edits & merge conflicts
  const baseConflictIds = new Set(
    (base.briefMergeConflicts ?? []).map((c) => c.id)
  );
  const newlyIntroducedConflicts: MergeConflictDiffItem[] = (
    draft.briefMergeConflicts ?? []
  )
    .filter((c) => !baseConflictIds.has(c.id))
    .map((conflict) => {
      const val = draftBrief[conflict.field as keyof GeneratedBrief];
      return {
        conflict,
        preservedManualContent:
          typeof val === "string" || Array.isArray(val) ? val : null,
      };
    });
  const preservedFieldKeys = (
    Object.keys(draft.editedBriefFields ?? {}) as Array<keyof GeneratedBrief>
  ).filter((k) => Boolean(draft.editedBriefFields?.[k]));

  // 7. Scope change history additions keyed by id
  const baseHistoryIds = new Set(
    (base.scopeChangeHistory ?? []).map((s) => s.id)
  );
  const addedEntries = (draft.scopeChangeHistory ?? []).filter(
    (s) => !baseHistoryIds.has(s.id)
  );

  // 8. Readiness comparison (live deterministic computation matching 35/30/20/15 weights)
  const beforeAssessment =
    reviewMeta.readiness_before ??
    computeReadinessAssessment({
      analysis: base.analysis,
      decisions: base.decisionLedger ?? [],
      checklist: resolveChecklist(base),
      brief: baseBrief,
    });
  const afterAssessment =
    reviewMeta.readiness_after ??
    computeReadinessAssessment({
      analysis: draft.analysis,
      decisions: draft.decisionLedger ?? [],
      checklist: resolveChecklist(draft),
      brief: draftBrief,
    });

  const beforeDimMap = new Map(
    beforeAssessment.dimensions.map((d) => [d.key, d])
  );
  const afterDimMap = new Map(
    afterAssessment.dimensions.map((d) => [d.key, d])
  );
  const dimensions: ReadinessDimensionDiffItem[] = DIMENSION_ORDER.map((meta) => {
    const bd = beforeDimMap.get(meta.key);
    const ad = afterDimMap.get(meta.key);
    const bScore = bd?.score ?? null;
    const aScore = ad?.score ?? null;
    return {
      key: meta.key,
      label: meta.label,
      weightPercent: meta.weightPercent,
      beforeScore: bScore,
      afterScore: aScore,
      delta: bScore !== null && aScore !== null ? aScore - bScore : null,
      beforeStatus: bd?.status ?? "Insufficiently Assessed",
      afterStatus: ad?.status ?? "Insufficiently Assessed",
    };
  });

  return {
    baselineAvailable: true,
    baselineExact: input.baselineExact,
    baselineUnavailableReason: null,
    projectTitleBefore,
    projectTitleAfter,
    projectTitleChanged: projectTitleBefore !== projectTitleAfter,
    requirements: {
      added: reqAdded,
      modified: reqModified,
      removed: reqRemoved,
      unchangedCount: reqUnchangedCount,
    },
    deliverables: {
      added: delAdded,
      modified: delModified,
      removed: delRemoved,
      unchangedCount: delUnchangedCount,
      preservedCustomCount,
      deliverableChangesMeta: reviewMeta.deliverable_changes ?? [],
    },
    briefSections,
    decisions: {
      reapprovalRequired,
      newlySuggestedUnresolved,
      otherModifiedCount,
    },
    traceability: {
      addedLinks,
      removedExplicitLinks,
      removedByRequirementCleanup,
      dependencyEdgesRemovedCount,
    },
    manualEdits: {
      preservedFieldKeys,
      newlyIntroducedConflicts,
      totalConflictsInDraft: draft.briefMergeConflicts?.length ?? 0,
    },
    scopeChangeHistory: { addedEntries },
    readiness: {
      before: beforeAssessment,
      after: afterAssessment,
      overallDelta:
        afterAssessment.overall_score - beforeAssessment.overall_score,
      rawDelta: afterAssessment.raw_score - beforeAssessment.raw_score,
      classificationChanged:
        beforeAssessment.classification !== afterAssessment.classification,
      blockerCapChanged:
        beforeAssessment.blocker_cap_applied !==
        afterAssessment.blocker_cap_applied,
      dimensions,
    },
    proposals: {
      applied: appliedList,
      skipped: skippedList,
      skippedOperations: reviewMeta.skipped_operations ?? [],
    },
  };
}

export function computeDiffFromComparePayload(
  compare: RevisionCompareResponse
): RevisionDiffResult {
  return computeRevisionDiff({
    baselineState: compare.baseline_state,
    baselineAvailable: compare.baseline_available,
    baselineExact: compare.baseline_exact,
    baselineUnavailableReason: compare.baseline_unavailable_reason,
    draftState: compare.revision.snapshot_state,
    reviewMetadata: compare.review_metadata,
    appliedProposals: compare.applied_proposals,
    skippedProposals: compare.skipped_proposals,
    sourceResponses: compare.source_responses,
    reviewLinks: compare.review_links,
  });
}
