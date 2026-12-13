import type {
  AnalysisResponse,
  ClarificationResponseState,
  DecisionHistoryEvent,
  DecisionLedgerEntry,
  DecisionResolutionSummaryPayload,
  DecisionStatus,
  RiskSeverity,
} from "@/types/analysis";

export const DECISION_STATUS_ORDER: DecisionStatus[] = [
  "Unresolved",
  "Question Prepared",
  "Awaiting Client",
  "Confirmed",
  "Rejected",
  "Deferred",
];

function nowIso(): string {
  return new Date().toISOString();
}

function makeEvent(
  action: string,
  note: string,
  actor: DecisionHistoryEvent["actor"],
  fromStatus: DecisionStatus | null,
  toStatus: DecisionStatus | null,
  timestamp = nowIso()
): DecisionHistoryEvent {
  return {
    id: `evt_${Math.random().toString(36).slice(2, 10)}`,
    timestamp,
    actor,
    action,
    fromStatus,
    toStatus,
    note,
  };
}

export function inferDecisionCategory(rawCategory: string, text: string): string {
  const lower = `${rawCategory} ${text}`.toLowerCase();
  if (lower.includes("payment") || lower.includes("stripe") || lower.includes("checkout")) {
    return "Payments";
  }
  if (lower.includes("deadline") || lower.includes("timeline") || lower.includes("launch") || lower.includes("asap")) {
    return "Timeline";
  }
  if (lower.includes("budget") || lower.includes("cost") || lower.includes("pricing")) {
    return "Budget";
  }
  if (lower.includes("contradiction") || lower.includes("conflict")) {
    return "Contradiction";
  }
  if (lower.includes("offline") || lower.includes("api") || lower.includes("hosting") || lower.includes("architecture") || lower.includes("technical")) {
    return "Architecture";
  }
  if (lower.includes("deliverable") || lower.includes("qa") || lower.includes("handover")) {
    return "Delivery";
  }
  return "Scope";
}

export function isDecisionClosed(status: DecisionStatus): boolean {
  return status === "Confirmed" || status === "Rejected";
}

export function validateDecisionStatusChange(
  nextStatus: DecisionStatus,
  clientResponse: string
): { valid: boolean; error: string | null } {
  if (nextStatus === "Confirmed" && !clientResponse.trim()) {
    return {
      valid: false,
      error:
        "Explicit non-empty client confirmation response is required before marking a decision Confirmed.",
    };
  }
  return { valid: true, error: null };
}

/**
 * Seeds deterministic Decision Ledger entries from an analysed project payload.
 * Never marks any AI-extracted item as Confirmed automatically.
 */
export function buildInitialDecisionLedger(
  analysis: AnalysisResponse,
  clarifications: Record<string, ClarificationResponseState> = {}
): DecisionLedgerEntry[] {
  const timestamp = nowIso();
  const entries: DecisionLedgerEntry[] = [];
  const coveredQuestionIds = new Set<string>();
  const reqById = new Map(analysis.requirements.map((r) => [r.id, r]));

  let counter = 1;
  const nextId = () => `DEC-${String(counter++).padStart(3, "0")}`;

  // 1. Seed from Missing Decisions
  for (const md of analysis.missing_decisions) {
    const linkedQuestion = analysis.clarification_questions.find(
      (q) => q.related_decision_id === md.id
    );
    if (linkedQuestion) {
      coveredQuestionIds.add(linkedQuestion.id);
    }
    const relatedReq = md.related_requirement_ids
      .map((id) => reqById.get(id))
      .find(Boolean);
    const clarState = linkedQuestion ? clarifications[linkedQuestion.id] : undefined;
    const isClarConfirmed = Boolean(
      clarState?.confirmedByClient && clarState.confirmedResponse.trim()
    );
    const initialStatus: DecisionStatus = isClarConfirmed
      ? "Confirmed"
      : clarState?.clientResponseDraft.trim()
        ? "Awaiting Client"
        : linkedQuestion
          ? "Question Prepared"
          : "Unresolved";

    const id = nextId();
    entries.push({
      id,
      projectId: analysis.analysis_id,
      title: md.title,
      category: inferDecisionCategory(md.category, `${md.title} ${md.reason}`),
      impact: md.priority as RiskSeverity,
      status: initialStatus,
      whyItMatters: md.reason,
      evidenceQuote: relatedReq?.evidence_quote ?? "",
      evidenceVerified: Boolean(relatedReq?.evidence_verified),
      linkedRequirementIds: [...md.related_requirement_ids],
      linkedQuestionId: linkedQuestion?.id ?? null,
      linkedMissingDecisionId: md.id,
      linkedContradictionId: null,
      clarificationQuestion: linkedQuestion?.question ?? "",
      clientResponse: isClarConfirmed
        ? clarState!.confirmedResponse
        : clarState?.clientResponseDraft ?? "",
      decisionSummary: isClarConfirmed
        ? `Confirmed: ${clarState!.confirmedResponse}`
        : md.reason,
      owner: "",
      notes: clarState?.developerNote ?? "",
      aiSuggestedOptions: (linkedQuestion?.suggested_options ?? []).filter(
        (opt, idx, arr) => opt.trim().length > 0 && arr.indexOf(opt) === idx
      ),
      createdAt: timestamp,
      updatedAt: timestamp,
      confirmedAt: isClarConfirmed ? clarState?.confirmedAt ?? timestamp : null,
      history: [
        makeEvent(
          "Created from analysis",
          `Seeded from ${md.id}${linkedQuestion ? ` linked to ${linkedQuestion.id}` : ""}.`,
          "system",
          null,
          initialStatus,
          timestamp
        ),
      ],
    });
  }

  // 2. Seed from Contradictions requiring explicit conflict resolution
  for (const con of analysis.contradictions) {
    const id = nextId();
    const quote = con.supporting_evidence[0]?.quote ?? "";
    const linkedQuestion = analysis.clarification_questions.find((q) =>
      q.related_requirement_ids.some((rid) => con.requirement_ids.includes(rid))
    );
    if (linkedQuestion) {
      coveredQuestionIds.add(linkedQuestion.id);
    }
    entries.push({
      id,
      projectId: analysis.analysis_id,
      title: `Resolve Scope Contradiction (${con.id})`,
      category: "Contradiction",
      impact: "HIGH",
      status: linkedQuestion ? "Question Prepared" : "Unresolved",
      whyItMatters: con.description,
      evidenceQuote: quote,
      evidenceVerified: con.supporting_evidence.length > 0,
      linkedRequirementIds: [...con.requirement_ids],
      linkedQuestionId: linkedQuestion?.id ?? null,
      linkedMissingDecisionId: null,
      linkedContradictionId: con.id,
      clarificationQuestion:
        linkedQuestion?.question ?? con.suggested_resolution_question ?? "",
      clientResponse: "",
      decisionSummary: con.description,
      owner: "",
      notes: "",
      aiSuggestedOptions: linkedQuestion?.suggested_options ?? [],
      createdAt: timestamp,
      updatedAt: timestamp,
      confirmedAt: null,
      history: [
        makeEvent(
          "Created from contradiction",
          `Detected conflict across ${con.requirement_ids.join(", ") || "scope items"}.`,
          "system",
          null,
          linkedQuestion ? "Question Prepared" : "Unresolved",
          timestamp
        ),
      ],
    });
  }

  // 3. Seed remaining clarification questions not yet bound to a Missing Decision / Contradiction
  for (const q of analysis.clarification_questions) {
    if (coveredQuestionIds.has(q.id)) continue;
    const relatedReq = q.related_requirement_ids
      .map((id) => reqById.get(id))
      .find(Boolean);
    const clarState = clarifications[q.id];
    const isClarConfirmed = Boolean(
      clarState?.confirmedByClient && clarState.confirmedResponse.trim()
    );
    const initialStatus: DecisionStatus = isClarConfirmed
      ? "Confirmed"
      : clarState?.clientResponseDraft.trim()
        ? "Awaiting Client"
        : "Question Prepared";
    const id = nextId();
    entries.push({
      id,
      projectId: analysis.analysis_id,
      title: relatedReq ? `Clarify ${relatedReq.title}` : `Clarify ${q.id}`,
      category: inferDecisionCategory(
        relatedReq?.category ?? "scope",
        `${q.question} ${q.reason}`
      ),
      impact: q.priority as RiskSeverity,
      status: initialStatus,
      whyItMatters: q.reason,
      evidenceQuote: relatedReq?.evidence_quote ?? "",
      evidenceVerified: Boolean(relatedReq?.evidence_verified),
      linkedRequirementIds: [...q.related_requirement_ids],
      linkedQuestionId: q.id,
      linkedMissingDecisionId: q.related_decision_id ?? null,
      linkedContradictionId: null,
      clarificationQuestion: q.question,
      clientResponse: isClarConfirmed
        ? clarState!.confirmedResponse
        : clarState?.clientResponseDraft ?? "",
      decisionSummary: isClarConfirmed
        ? `Confirmed: ${clarState!.confirmedResponse}`
        : q.reason,
      owner: "",
      notes: clarState?.developerNote ?? "",
      aiSuggestedOptions: q.suggested_options ?? [],
      createdAt: timestamp,
      updatedAt: timestamp,
      confirmedAt: isClarConfirmed ? clarState?.confirmedAt ?? timestamp : null,
      history: [
        makeEvent(
          "Created from clarification question",
          `Linked to ${q.id}.`,
          "system",
          null,
          initialStatus,
          timestamp
        ),
      ],
    });
  }

  return entries;
}

export interface DecisionEntryPatch {
  title?: string;
  category?: string;
  impact?: RiskSeverity;
  status?: DecisionStatus;
  whyItMatters?: string;
  clarificationQuestion?: string;
  clientResponse?: string;
  decisionSummary?: string;
  owner?: string;
  notes?: string;
  needsReapproval?: boolean;
  reapprovalReason?: string | null;
  internalReviewAcknowledged?: boolean;
  internalReviewAcknowledgedAt?: string | null;
}

export function applyDecisionEntryUpdate(
  entry: DecisionLedgerEntry,
  patch: DecisionEntryPatch,
  actor: DecisionHistoryEvent["actor"] = "user"
): { updated: DecisionLedgerEntry; error: string | null } {
  const nextStatus = patch.status ?? entry.status;
  const nextClientResponse =
    patch.clientResponse !== undefined ? patch.clientResponse : entry.clientResponse;

  const check = validateDecisionStatusChange(nextStatus, nextClientResponse);
  if (!check.valid) {
    return { updated: entry, error: check.error };
  }

  // Guardrail: an internal team update can never clear a pending client re-approval flag
  // on a Confirmed decision without an explicit non-empty client_confirmation record.
  if (
    entry.needsReapproval &&
    patch.needsReapproval === false &&
    nextStatus === "Confirmed" &&
    (actor !== "client_confirmation" || !nextClientResponse.trim())
  ) {
    return {
      updated: entry,
      error:
        "Client re-approval requires an explicit non-empty client re-confirmation response.",
    };
  }

  const ts = nowIso();
  const events: DecisionHistoryEvent[] = [...entry.history];

  if (nextStatus !== entry.status) {
    events.push(
      makeEvent(
        `Status changed: ${entry.status} -> ${nextStatus}`,
        nextStatus === "Confirmed"
          ? `Confirmed with client response: "${nextClientResponse.trim()}"`
          : patch.decisionSummary?.trim() ||
              `Status updated from ${entry.status} to ${nextStatus}.`,
        nextStatus === "Confirmed" ? "client_confirmation" : actor,
        entry.status,
        nextStatus,
        ts
      )
    );
  } else {
    const editedFields: string[] = [];
    if (patch.title !== undefined && patch.title !== entry.title) editedFields.push("title");
    if (patch.owner !== undefined && patch.owner !== entry.owner) editedFields.push("owner");
    if (patch.notes !== undefined && patch.notes !== entry.notes) editedFields.push("notes");
    if (patch.decisionSummary !== undefined && patch.decisionSummary !== entry.decisionSummary)
      editedFields.push("decision summary");
    if (patch.clarificationQuestion !== undefined && patch.clarificationQuestion !== entry.clarificationQuestion)
      editedFields.push("question");
    if (patch.clientResponse !== undefined && patch.clientResponse !== entry.clientResponse)
      editedFields.push("client response");
    if (patch.impact !== undefined && patch.impact !== entry.impact)
      editedFields.push("impact");

    if (editedFields.length > 0) {
      events.push(
        makeEvent(
          `Updated ${editedFields.join(", ")}`,
          patch.decisionSummary?.trim() ||
            patch.notes?.trim() ||
            `Modified ${editedFields.join(", ")}.`,
          actor,
          entry.status,
          nextStatus,
          ts
        )
      );
    }
  }

  const nextSummary =
    patch.decisionSummary !== undefined
      ? patch.decisionSummary
      : nextStatus === "Confirmed" && nextClientResponse.trim()
        ? `Confirmed: ${nextClientResponse.trim()}`
        : entry.decisionSummary;

  const clientReconfirmedViaClarification =
    actor === "client_confirmation" &&
    nextStatus === "Confirmed" &&
    Boolean(nextClientResponse.trim()) &&
    (Boolean(entry.needsReapproval) ||
      nextClientResponse.trim() !== entry.clientResponse.trim());

  const nextNeedsReapproval =
    nextStatus !== "Confirmed"
      ? false
      : patch.needsReapproval !== undefined
        ? patch.needsReapproval
        : clientReconfirmedViaClarification
          ? false
          : Boolean(entry.needsReapproval);

  const nextReapprovalReason = nextNeedsReapproval
    ? patch.reapprovalReason !== undefined
      ? patch.reapprovalReason
      : entry.reapprovalReason ?? null
    : null;

  const nextInternalAck = nextNeedsReapproval
    ? patch.internalReviewAcknowledged ?? Boolean(entry.internalReviewAcknowledged)
    : false;
  const nextInternalAckAt = nextNeedsReapproval
    ? patch.internalReviewAcknowledgedAt !== undefined
      ? patch.internalReviewAcknowledgedAt
      : entry.internalReviewAcknowledgedAt ?? null
    : null;

  return {
    error: null,
    updated: {
      ...entry,
      ...patch,
      needsReapproval: Boolean(nextNeedsReapproval),
      reapprovalReason: nextReapprovalReason,
      internalReviewAcknowledged: Boolean(nextInternalAck),
      internalReviewAcknowledgedAt: nextInternalAckAt,
      status: nextStatus,
      clientResponse: nextClientResponse,
      decisionSummary: nextSummary,
      updatedAt: ts,
      confirmedAt:
        nextStatus === "Confirmed"
          ? entry.confirmedAt ?? ts
          : nextStatus === entry.status
            ? entry.confirmedAt
            : null,
      history: events,
    },
  };
}

export function createManualDecisionEntry(params: {
  projectId: string;
  existingEntries: DecisionLedgerEntry[];
  title: string;
  category: string;
  impact: RiskSeverity;
  whyItMatters: string;
  clarificationQuestion?: string;
  owner?: string;
  linkedRequirementIds?: string[];
  evidenceQuote?: string;
  evidenceVerified?: boolean;
  linkedContradictionId?: string | null;
}): DecisionLedgerEntry {
  const ts = nowIso();
  const numericIds = params.existingEntries
    .map((e) => Number.parseInt(e.id.replace(/\D+/g, ""), 10))
    .filter((n) => Number.isFinite(n));
  const nextNum = (numericIds.length > 0 ? Math.max(...numericIds) : 0) + 1;
  const id = `DEC-${String(nextNum).padStart(3, "0")}`;
  const hasQuestion = Boolean(params.clarificationQuestion?.trim());
  const initialStatus: DecisionStatus = hasQuestion ? "Question Prepared" : "Unresolved";

  return {
    id,
    projectId: params.projectId,
    title: params.title.trim(),
    category: params.category.trim() || "Scope",
    impact: params.impact,
    status: initialStatus,
    whyItMatters: params.whyItMatters.trim(),
    evidenceQuote: params.evidenceQuote ?? "",
    evidenceVerified: Boolean(params.evidenceVerified),
    linkedRequirementIds: params.linkedRequirementIds ? [...params.linkedRequirementIds] : [],
    linkedQuestionId: null,
    linkedMissingDecisionId: null,
    linkedContradictionId: params.linkedContradictionId ?? null,
    clarificationQuestion: params.clarificationQuestion?.trim() ?? "",
    clientResponse: "",
    decisionSummary: params.whyItMatters.trim(),
    owner: params.owner?.trim() ?? "",
    notes: "",
    aiSuggestedOptions: [],
    createdAt: ts,
    updatedAt: ts,
    confirmedAt: null,
    history: [
      makeEvent(
        "Added to Decision Ledger",
        `Decision logged under ${params.category || "Scope"}${
          params.linkedRequirementIds && params.linkedRequirementIds.length > 0
            ? ` (linked: ${params.linkedRequirementIds.join(", ")})`
            : ""
        }.`,
        "user",
        null,
        initialStatus,
        ts
      ),
    ],
  };
}

export function toDecisionResolutionPayloads(
  entries: DecisionLedgerEntry[]
): DecisionResolutionSummaryPayload[] {
  return entries
    .filter((e) => e.status !== "Confirmed" || e.clientResponse.trim().length > 0)
    .map((e) => ({
      id: e.id,
      title: e.title,
      status: e.status,
      client_response: e.clientResponse,
      decision_summary: e.decisionSummary,
      category: e.category,
      impact: e.impact,
      linked_missing_decision_id: e.linkedMissingDecisionId,
      linked_question_id: e.linkedQuestionId,
      linked_contradiction_id: e.linkedContradictionId,
      linked_requirement_ids: e.linkedRequirementIds,
      evidence_quote: e.evidenceQuote,
      owner: e.owner || null,
    }));
}
