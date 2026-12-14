import type {
  AnalysisResponse,
  BriefMergeConflict,
  ClarificationResponseState,
  DecisionLedgerEntry,
  DeliverableChecklistItem,
  EditableBriefFieldsMap,
  GeneratedBrief,
} from "@/types/analysis";

const DESCRIPTIVE_BRIEF_FIELDS: Array<keyof GeneratedBrief> = [
  "project_overview",
  "project_objectives",
  "confirmed_deliverables",
  "functional_features",
  "constraints_and_deadlines",
  "responsibilities",
  "draft_acceptance_criteria_suggestions",
  "optional_ai_suggestions",
];

const BRIEF_FIELD_LABELS: Partial<Record<keyof GeneratedBrief, string>> = {
  project_overview: "1. Project Overview",
  project_objectives: "2. Project Objectives",
  confirmed_requirements: "3. Confirmed Requirements",
  confirmed_deliverables: "4. Confirmed Deliverables",
  functional_features: "5. Functional Features",
  constraints_and_deadlines: "6. Constraints and Deadlines",
  responsibilities: "7. Responsibilities",
  outstanding_decisions: "8. Outstanding Decisions (To Be Confirmed)",
  draft_acceptance_criteria_suggestions: "9. Draft Acceptance Criteria Suggestions",
  optional_ai_suggestions: "10. Optional AI Suggestions",
};

function toBriefLines(value: string | string[]): string[] {
  if (typeof value === "string") {
    return value.trim() ? [value] : [];
  }
  return value.map((item) => String(item));
}

function normalizeStem(title: string): string {
  return title
    .replace(/\s*\(To be confirmed\)\s*$/i, "")
    .split(":")[0]
    .trim()
    .toLowerCase();
}

export function buildLocalFallbackRebuiltBrief(
  analysis: AnalysisResponse,
  responsesMap: Record<string, ClarificationResponseState>,
  ledger: DecisionLedgerEntry[]
): { brief: GeneratedBrief; checklist: DeliverableChecklistItem[] } {
  const rejectedReqIds = new Set<string>();
  const resolvedMissingIds = new Set<string>();
  const resolvedReqIds = new Set<string>();
  const deferredOrRejectedNotes: string[] = [];

  for (const dec of ledger) {
    if (dec.status === "Rejected") {
      dec.linkedRequirementIds.forEach((id) => {
        rejectedReqIds.add(id);
        resolvedReqIds.add(id);
      });
      if (dec.linkedMissingDecisionId) {
        resolvedMissingIds.add(dec.linkedMissingDecisionId);
      }
      deferredOrRejectedNotes.push(
        `[Rejected / Excluded ${dec.id}] ${dec.title} — ${
          dec.decisionSummary.trim() || dec.clientResponse.trim() || "Excluded"
        }`
      );
    }
  }

  const confirmedReqs = analysis.requirements.filter(
    (r) => r.status === "CONFIRMED" && !rejectedReqIds.has(r.id)
  );
  const unclearReqs = analysis.requirements.filter(
    (r) => r.status === "UNCLEAR" && !rejectedReqIds.has(r.id)
  );

  const confirmedLines: string[] = confirmedReqs.map(
    (r) => `[${r.id}] ${r.title} — ${r.description}`
  );

  const capturedQuestions = new Set<string>();
  for (const q of analysis.clarification_questions) {
    const resp = responsesMap[q.id];
    if (resp?.confirmedByClient && resp.confirmedResponse.trim()) {
      capturedQuestions.add(q.id);
      confirmedLines.push(
        `[Confirmed via ${q.id}] ${q.question} -> Client response: ${resp.confirmedResponse.trim()}`
      );
    }
  }

  for (const dec of ledger) {
    if (dec.status === "Confirmed" && dec.clientResponse.trim()) {
      if (dec.linkedMissingDecisionId) {
        resolvedMissingIds.add(dec.linkedMissingDecisionId);
      }
      dec.linkedRequirementIds.forEach((id) => resolvedReqIds.add(id));
      if (dec.linkedQuestionId && capturedQuestions.has(dec.linkedQuestionId)) {
        continue;
      }
      confirmedLines.push(
        `[Confirmed Decision ${dec.id}] ${dec.title} -> Client response: ${dec.clientResponse.trim()}`
      );
    } else if (dec.status === "Deferred") {
      deferredOrRejectedNotes.push(
        `[Deferred Decision ${dec.id}] ${dec.title} — ${
          dec.decisionSummary.trim() || "Deferred"
        }`
      );
    }
  }

  const outstanding: string[] = [];
  for (const r of unclearReqs) {
    if (resolvedReqIds.has(r.id)) continue;
    outstanding.push(
      `[${r.id} - UNCLEAR] ${r.title}: To be confirmed (${r.explanation})`
    );
  }
  for (const dec of analysis.missing_decisions) {
    const linkedQ = analysis.clarification_questions.some(
      (q) => q.related_decision_id === dec.id && capturedQuestions.has(q.id)
    );
    if (linkedQ || resolvedMissingIds.has(dec.id)) continue;
    const ledgerMatch = ledger.find((d) => d.linkedMissingDecisionId === dec.id);
    if (ledgerMatch?.status === "Deferred") {
      outstanding.push(
        `[${dec.id} - DEFERRED] ${dec.title}: Deferred — ${
          ledgerMatch.decisionSummary.trim() || "Deferred"
        }`
      );
    } else {
      outstanding.push(
        `[${dec.id} - ${dec.priority}] ${dec.title}: To be confirmed (${dec.reason})`
      );
    }
  }

  const baseTraceability = analysis.requirements.map((r) => {
    if (r.evidence_source === "client_feedback" && r.feedback_provenance) {
      return `${r.id} (${r.status}): [Client Feedback ${r.feedback_provenance.proposal_id} / ${r.feedback_provenance.source_response_id} #${r.feedback_provenance.source_snapshot_hash.slice(0, 8)}] "${r.feedback_provenance.verbatim_quote}"`;
    }
    return r.evidence_verified && r.evidence_quote
      ? `${r.id} (${r.status}): "${r.evidence_quote}"`
      : `${r.id} (${r.status}): No verified verbatim quote`;
  });

  const brief: GeneratedBrief = {
    ...analysis.generated_brief,
    confirmed_requirements:
      confirmedLines.length > 0
        ? confirmedLines
        : ["No fully verified requirements confirmed yet — review unclear items below."],
    confirmed_deliverables:
      confirmedReqs.filter((r) => r.category === "deliverable" || r.category === "scope")
        .length > 0
        ? confirmedReqs
            .filter((r) => r.category === "deliverable" || r.category === "scope")
            .map((r) => `[${r.id}] ${r.title}: ${r.description}`)
        : ["Deliverables list: To be confirmed"],
    functional_features: [
      ...confirmedReqs
        .filter((r) => r.category === "functional")
        .map((r) => `[${r.id}] ${r.title}: ${r.description}`),
      ...unclearReqs
        .filter((r) => r.category === "functional")
        .map((r) => `[${r.id}] ${r.title} — To be confirmed (${r.explanation})`),
    ],
    outstanding_decisions:
      outstanding.length > 0
        ? outstanding
        : ["No unresolved decisions remaining."],
    traceability_notes: [...baseTraceability, ...deferredOrRejectedNotes],
  };
  if (brief.functional_features.length === 0) {
    brief.functional_features = ["Functional feature set: To be confirmed"];
  }

  // Build aligned checklist excluding rejected scope
  const checklist: DeliverableChecklistItem[] = [];
  let counter = 1;
  const deliverableCats = new Set([
    "deliverable",
    "functional",
    "design",
    "technical",
    "scope",
  ]);
  for (const r of confirmedReqs) {
    if (deliverableCats.has(r.category)) {
      checklist.push({
        id: `DEL-${String(counter++).padStart(3, "0")}`,
        title: r.title,
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: r.id,
        completed: false,
      });
    }
  }
  for (const r of unclearReqs) {
    if (deliverableCats.has(r.category)) {
      checklist.push({
        id: `DEL-${String(counter++).padStart(3, "0")}`,
        title: `${r.title} (To be confirmed)`,
        confirmed: false,
        status_label: "To be confirmed",
        source_requirement_id: r.id,
        completed: false,
      });
    }
  }
  for (const dec of analysis.missing_decisions) {
    if (dec.category === "deliverable" || dec.category === "scope") {
      const res = ledger.find((d) => d.linkedMissingDecisionId === dec.id);
      if (res?.status === "Rejected") continue;
      if (res?.status === "Confirmed" && res.clientResponse.trim()) {
        checklist.push({
          id: `DEL-${String(counter++).padStart(3, "0")}`,
          title: `${dec.title}: ${res.clientResponse.trim()}`,
          confirmed: true,
          status_label: "Confirmed",
          source_requirement_id: null,
          completed: false,
        });
      } else {
        checklist.push({
          id: `DEL-${String(counter++).padStart(3, "0")}`,
          title: `${dec.title} (To be confirmed)`,
          confirmed: false,
          status_label: "To be confirmed",
          source_requirement_id: null,
          completed: false,
        });
      }
    }
  }

  return { brief, checklist };
}

export function mergeBriefPreservingEdits(params: {
  currentBrief: GeneratedBrief | null;
  rebuiltBrief: GeneratedBrief;
  editedFields: EditableBriefFieldsMap;
  existingConflicts: BriefMergeConflict[];
  targetedFields?: Array<keyof GeneratedBrief>;
}): { mergedBrief: GeneratedBrief; conflicts: BriefMergeConflict[] } {
  const {
    currentBrief,
    rebuiltBrief,
    editedFields,
    existingConflicts,
    targetedFields = [],
  } = params;
  if (!currentBrief) {
    return { mergedBrief: rebuiltBrief, conflicts: existingConflicts };
  }

  const mergedBrief: GeneratedBrief = { ...rebuiltBrief };
  const nextConflicts = [...existingConflicts];
  const targetedSet = new Set<keyof GeneratedBrief>(targetedFields);

  // 1. Preserve user-edited descriptive fields cleanly (surface conflict only when directly targeted)
  for (const field of DESCRIPTIVE_BRIEF_FIELDS) {
    if (editedFields[field]) {
      (mergedBrief[field] as GeneratedBrief[typeof field]) = currentBrief[field];
      if (
        targetedSet.has(field) &&
        JSON.stringify(currentBrief[field]) !== JSON.stringify(rebuiltBrief[field])
      ) {
        const fieldLabel = BRIEF_FIELD_LABELS[field] ?? String(field);
        const currentLines = toBriefLines(currentBrief[field]);
        const rebuiltLines = toBriefLines(rebuiltBrief[field]);
        const currentSet = new Set(currentLines);
        const newLines =
          field === "project_overview"
            ? rebuiltLines
            : rebuiltLines.filter((line) => !currentSet.has(line));
        if (newLines.length > 0) {
          const conflictId = `conflict-${String(field).replace(/_/g, "-")}`;
          const conflictObj: BriefMergeConflict = {
            id: conflictId,
            field,
            fieldLabel,
            userEditedLines: currentLines,
            newlyConfirmedLines: newLines,
            message: `You manually edited '${fieldLabel}' while accepted client feedback updated this section. Your manual text was preserved; review and merge the suggested update below.`,
            createdAt: new Date().toISOString(),
          };
          const idx = nextConflicts.findIndex((c) => c.id === conflictId);
          if (idx >= 0) nextConflicts[idx] = conflictObj;
          else nextConflicts.push(conflictObj);
        }
      }
    }
  }

  // 2. Retain user edits AND any newly added traceability notes
  if (editedFields.traceability_notes) {
    const existingSet = new Set(currentBrief.traceability_notes);
    const additions = rebuiltBrief.traceability_notes.filter(
      (line) => !existingSet.has(line)
    );
    mergedBrief.traceability_notes = [
      ...currentBrief.traceability_notes,
      ...additions,
    ];
  }

  // 3. Handle Confirmed Requirements: preserve manual edits and surface conflicts if new confirmations arrive
  if (editedFields.confirmed_requirements) {
    mergedBrief.confirmed_requirements = [...currentBrief.confirmed_requirements];
    const currentSet = new Set(currentBrief.confirmed_requirements);
    const newConfirmations = rebuiltBrief.confirmed_requirements.filter(
      (line) =>
        (line.startsWith("[Confirmed ") ||
          targetedSet.has("confirmed_requirements")) &&
        !currentSet.has(line)
    );
    if (newConfirmations.length > 0) {
      const conflictId = "conflict-confirmed-requirements";
      const conflictObj: BriefMergeConflict = {
        id: conflictId,
        field: "confirmed_requirements",
        fieldLabel: "3. Confirmed Requirements",
        userEditedLines: [...currentBrief.confirmed_requirements],
        newlyConfirmedLines: newConfirmations,
        message:
          "You manually edited '3. Confirmed Requirements' while new client confirmations were recorded. Your manual text was preserved; review and merge the newly confirmed item(s) below.",
        createdAt: new Date().toISOString(),
      };
      const idx = nextConflicts.findIndex((c) => c.id === conflictId);
      if (idx >= 0) nextConflicts[idx] = conflictObj;
      else nextConflicts.push(conflictObj);
    }
  }

  // 4. Handle Outstanding Decisions: preserve manual edits and surface conflict if updates occurred
  if (editedFields.outstanding_decisions) {
    mergedBrief.outstanding_decisions = [...currentBrief.outstanding_decisions];
    const currentJoined = currentBrief.outstanding_decisions.join("\n");
    const rebuiltJoined = rebuiltBrief.outstanding_decisions.join("\n");
    if (currentJoined !== rebuiltJoined) {
      const conflictId = "conflict-outstanding-decisions";
      const conflictObj: BriefMergeConflict = {
        id: conflictId,
        field: "outstanding_decisions",
        fieldLabel: "8. Outstanding Decisions (To Be Confirmed)",
        userEditedLines: [...currentBrief.outstanding_decisions],
        newlyConfirmedLines: [...rebuiltBrief.outstanding_decisions],
        message:
          "You manually edited '8. Outstanding Decisions' while decision status changes occurred. Your edits were preserved; review the updated list below.",
        createdAt: new Date().toISOString(),
      };
      const idx = nextConflicts.findIndex((c) => c.id === conflictId);
      if (idx >= 0) nextConflicts[idx] = conflictObj;
      else nextConflicts.push(conflictObj);
    }
  }

  return { mergedBrief, conflicts: nextConflicts };
}

export function getChecklistDeletionKey(
  item: Pick<DeliverableChecklistItem, "id" | "title" | "source_requirement_id">
): string {
  if (item.source_requirement_id && item.source_requirement_id.trim()) {
    return `req:${item.source_requirement_id.trim()}`;
  }
  if (item.id.startsWith("DEL-CUSTOM-")) {
    return `custom:${item.id}`;
  }
  const stem = normalizeStem(item.title);
  if (stem) {
    return `stem:${stem}`;
  }
  return `title:${item.title.trim().toLowerCase()}`;
}

export function migrateRemovedChecklistKeys(params: {
  rawRemovedKeys: string[];
  originalChecklist: DeliverableChecklistItem[];
  currentChecklist: DeliverableChecklistItem[];
}): string[] {
  const { rawRemovedKeys, originalChecklist, currentChecklist } = params;
  const migrated: string[] = [];
  const seen = new Set<string>();
  const lookupPool = [...currentChecklist, ...originalChecklist];

  const pushUnique = (key: string) => {
    if (!seen.has(key)) {
      seen.add(key);
      migrated.push(key);
    }
  };

  for (const raw of rawRemovedKeys) {
    if (
      raw.startsWith("req:") ||
      raw.startsWith("stem:") ||
      raw.startsWith("custom:") ||
      raw.startsWith("title:")
    ) {
      pushUnique(raw);
      continue;
    }

    // Legacy bare positional ID (e.g., "DEL-002"): map to stable identity from saved baseline
    const match = lookupPool.find((item) => item.id === raw);
    if (match) {
      pushUnique(getChecklistDeletionKey(match));
    }
  }

  return migrated;
}

export function mergeChecklistPreservingState(params: {
  currentChecklist: DeliverableChecklistItem[];
  rebuiltChecklist: DeliverableChecklistItem[];
  removedChecklistIds: string[];
}): DeliverableChecklistItem[] {
  const { currentChecklist, rebuiltChecklist, removedChecklistIds } = params;
  const removedKeys = new Set(
    removedChecklistIds.filter(
      (k) =>
        k.startsWith("req:") ||
        k.startsWith("stem:") ||
        k.startsWith("custom:") ||
        k.startsWith("title:")
    )
  );
  const customItems = currentChecklist.filter((item) =>
    item.id.startsWith("DEL-CUSTOM-")
  );
  const serverPrevItems = currentChecklist.filter(
    (item) => !item.id.startsWith("DEL-CUSTOM-")
  );

  const usedPrevIds = new Set<string>();
  const findPrevMatch = (
    rebuilt: DeliverableChecklistItem
  ): DeliverableChecklistItem | undefined => {
    if (rebuilt.source_requirement_id) {
      const byReq = serverPrevItems.find(
        (p) =>
          !usedPrevIds.has(p.id) &&
          p.source_requirement_id === rebuilt.source_requirement_id
      );
      if (byReq) {
        usedPrevIds.add(byReq.id);
        return byReq;
      }
    }

    const rebuiltLower = rebuilt.title.trim().toLowerCase();
    const byExactTitle = serverPrevItems.find(
      (p) => !usedPrevIds.has(p.id) && p.title.trim().toLowerCase() === rebuiltLower
    );
    if (byExactTitle) {
      usedPrevIds.add(byExactTitle.id);
      return byExactTitle;
    }

    const rebuiltStem = normalizeStem(rebuilt.title);
    if (rebuiltStem) {
      const byStem = serverPrevItems.find(
        (p) =>
          !usedPrevIds.has(p.id) &&
          p.source_requirement_id === null &&
          normalizeStem(p.title) === rebuiltStem
      );
      if (byStem) {
        usedPrevIds.add(byStem.id);
        return byStem;
      }
    }

    const byIdAndStem = serverPrevItems.find(
      (p) =>
        !usedPrevIds.has(p.id) &&
        p.id === rebuilt.id &&
        p.source_requirement_id === rebuilt.source_requirement_id &&
        normalizeStem(p.title) === rebuiltStem
    );
    if (byIdAndStem) {
      usedPrevIds.add(byIdAndStem.id);
      return byIdAndStem;
    }
    return undefined;
  };

  const merged: DeliverableChecklistItem[] = [];
  const seenNormalizedTitles = new Set<string>();
  const seenStableKeys = new Set<string>();

  for (const rebuiltItem of rebuiltChecklist) {
    const stableKey = getChecklistDeletionKey(rebuiltItem);
    const prevMatch = findPrevMatch(rebuiltItem);
    const prevKey = prevMatch ? getChecklistDeletionKey(prevMatch) : null;

    if (removedKeys.has(stableKey) || (prevKey && removedKeys.has(prevKey))) {
      continue;
    }

    const normTitle = rebuiltItem.title.trim().toLowerCase();
    if (seenNormalizedTitles.has(normTitle) || seenStableKeys.has(stableKey)) {
      continue;
    }
    seenNormalizedTitles.add(normTitle);
    seenStableKeys.add(stableKey);

    merged.push({
      ...rebuiltItem,
      id: prevMatch?.id ?? rebuiltItem.id,
      completed: prevMatch ? prevMatch.completed : rebuiltItem.completed,
      estimated_hours:
        prevMatch?.estimated_hours !== undefined
          ? prevMatch.estimated_hours
          : rebuiltItem.estimated_hours ?? null,
    });
  }

  for (const custom of customItems) {
    const customKey = getChecklistDeletionKey(custom);
    if (removedKeys.has(customKey) || removedKeys.has(custom.id)) continue;
    const normTitle = custom.title.trim().toLowerCase();
    if (seenNormalizedTitles.has(normTitle)) continue;
    seenNormalizedTitles.add(normTitle);
    merged.push(custom);
  }

  return merged;
}
