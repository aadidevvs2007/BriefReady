import { computeReadinessAssessment } from "@/lib/readiness";
import type {
  AnalysisResponse,
  ClassificationStatus,
  DanglingTraceabilityReference,
  DecisionLedgerEntry,
  DeliverableChecklistItem,
  EffortImpactSummary,
  GeneratedBrief,
  ProjectTraceabilityGraph,
  Requirement,
  RequirementTraceSummary,
  ScopeChangeImpactPreview,
  ScopeChangeRecord,
  ScopeRiskItem,
  TraceabilityEdgeOrigin,
  TraceabilityEntityType,
  TraceabilityLinkEdge,
  UserTraceabilityLink,
} from "@/types/analysis";

interface AdjNeighbor {
  nextType: TraceabilityEntityType;
  nextId: string;
  viaLabel: string;
  targetLabel: string;
}

/**
 * Normalizes a non-negative user-entered hour estimate; null means unestimated.
 */
export function normalizeEstimatedHours(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > 10000) return null;
  return Math.round(num * 100) / 100;
}

function buildAdjacencyMap(
  edges: TraceabilityLinkEdge[],
  includeOrigins: Set<TraceabilityEdgeOrigin>
): Map<string, AdjNeighbor[]> {
  const adj = new Map<string, AdjNeighbor[]>();
  const addNeighbor = (fromKey: string, neighbor: AdjNeighbor) => {
    const existing = adj.get(fromKey) ?? [];
    if (
      !existing.some(
        (n) =>
          n.nextType === neighbor.nextType &&
          n.nextId === neighbor.nextId &&
          n.viaLabel === neighbor.viaLabel
      )
    ) {
      existing.push(neighbor);
      adj.set(fromKey, existing);
    }
  };

  for (const edge of edges) {
    if (!includeOrigins.has(edge.origin)) continue;
    const srcKey = `${edge.sourceType}:${edge.sourceId}`;
    const dstKey = `${edge.targetType}:${edge.targetId}`;

    // Requirement dependencies traverse forward downstream and across shared conflicts/decisions.
    addNeighbor(srcKey, {
      nextType: edge.targetType,
      nextId: edge.targetId,
      viaLabel: edge.relationship,
      targetLabel: edge.targetLabel,
    });

    // Traverse across conflict/missing-decision/decision hubs to downstream requirements or deliverables.
    if (
      edge.sourceType === "requirement" &&
      (edge.targetType === "contradiction" ||
        edge.targetType === "missing_decision" ||
        edge.targetType === "decision")
    ) {
      addNeighbor(dstKey, {
        nextType: edge.sourceType,
        nextId: edge.sourceId,
        viaLabel: edge.relationship,
        targetLabel: edge.sourceLabel,
      });
    }
  }

  return adj;
}

export function buildProjectTraceabilityGraph(params: {
  analysis: AnalysisResponse;
  decisions: DecisionLedgerEntry[];
  checklist: DeliverableChecklistItem[];
  risks?: ScopeRiskItem[];
  traceabilityLinks?: UserTraceabilityLink[];
}): ProjectTraceabilityGraph {
  const {
    analysis,
    decisions,
    checklist,
    risks = [],
    traceabilityLinks = [],
  } = params;

  const reqById = new Map(analysis.requirements.map((r) => [r.id, r]));
  const delById = new Map(checklist.map((d) => [d.id, d]));
  const decById = new Map(decisions.map((d) => [d.id, d]));
  const qById = new Map(analysis.clarification_questions.map((q) => [q.id, q]));
  const mdById = new Map(analysis.missing_decisions.map((m) => [m.id, m]));
  const conById = new Map(analysis.contradictions.map((c) => [c.id, c]));
  const riskById = new Map(risks.map((r) => [r.id, r]));

  const resolveKnownEntity = (
    id: string
  ): { type: TraceabilityEntityType; label: string } | null => {
    if (reqById.has(id)) {
      const r = reqById.get(id)!;
      return { type: "requirement", label: `${r.id}: ${r.title}` };
    }
    if (mdById.has(id)) {
      const m = mdById.get(id)!;
      return { type: "missing_decision", label: `${m.id}: ${m.title}` };
    }
    if (decById.has(id)) {
      const d = decById.get(id)!;
      return { type: "decision", label: `${d.id}: ${d.title}` };
    }
    if (qById.has(id)) {
      const q = qById.get(id)!;
      return { type: "clarification", label: `${q.id}: ${q.question}` };
    }
    if (conById.has(id)) {
      const c = conById.get(id)!;
      return { type: "contradiction", label: `${c.id}: ${c.description}` };
    }
    if (delById.has(id)) {
      const del = delById.get(id)!;
      return { type: "deliverable", label: `${del.id}: ${del.title}` };
    }
    if (riskById.has(id)) {
      const rsk = riskById.get(id)!;
      return { type: "risk", label: `${rsk.id}: ${rsk.title}` };
    }
    return null;
  };

  const allEdges: TraceabilityLinkEdge[] = [];
  const seenEdgeKeys = new Set<string>();
  const danglingReferences: DanglingTraceabilityReference[] = [];
  const seenDanglingKeys = new Set<string>();

  const pushEdge = (edge: TraceabilityLinkEdge) => {
    const key = `${edge.sourceType}:${edge.sourceId}->${edge.targetType}:${edge.targetId}:${edge.origin}`;
    if (seenEdgeKeys.has(key)) return;
    seenEdgeKeys.add(key);
    allEdges.push(edge);
  };

  const pushDangling = (ref: DanglingTraceabilityReference) => {
    const key = `${ref.sourceType}:${ref.sourceId}->${ref.missingTargetId}`;
    if (seenDanglingKeys.has(key)) return;
    seenDanglingKeys.add(key);
    danglingReferences.push(ref);
  };

  // 1. Deliverables -> Requirements (explicit source_requirement_id)
  for (const item of checklist) {
    if (!item.source_requirement_id) continue;
    const req = reqById.get(item.source_requirement_id);
    if (!req) {
      pushDangling({
        id: `dng-del-${item.id}-${item.source_requirement_id}`,
        sourceType: "deliverable",
        sourceId: item.id,
        missingTargetType: "requirement",
        missingTargetId: item.source_requirement_id,
        detail: `Deliverable ${item.id} ("${item.title}") references missing requirement ${item.source_requirement_id}.`,
      });
      continue;
    }
    pushEdge({
      id: `edge-req-del-${req.id}-${item.id}`,
      sourceType: "requirement",
      sourceId: req.id,
      sourceLabel: `${req.id}: ${req.title}`,
      targetType: "deliverable",
      targetId: item.id,
      targetLabel: `${item.id}: ${item.title}`,
      relationship: item.confirmed ? "delivers" : "candidate_deliverable",
      origin: "explicit",
      explanation: `Deliverable ${item.id} explicitly traces to ${req.id}.`,
    });
  }

  // 2. Missing Decisions -> Requirements
  for (const md of analysis.missing_decisions) {
    for (const reqId of md.related_requirement_ids) {
      const req = reqById.get(reqId);
      if (!req) {
        pushDangling({
          id: `dng-md-${md.id}-${reqId}`,
          sourceType: "missing_decision",
          sourceId: md.id,
          missingTargetType: "requirement",
          missingTargetId: reqId,
          detail: `Missing decision ${md.id} references unknown requirement ${reqId}.`,
        });
        continue;
      }
      pushEdge({
        id: `edge-req-md-${req.id}-${md.id}`,
        sourceType: "requirement",
        sourceId: req.id,
        sourceLabel: `${req.id}: ${req.title}`,
        targetType: "missing_decision",
        targetId: md.id,
        targetLabel: `${md.id}: ${md.title}`,
        relationship: "has_open_gap",
        origin: "explicit",
        explanation: md.reason,
      });
    }
  }

  // 3. Clarification Questions -> Requirements / Missing Decisions
  for (const q of analysis.clarification_questions) {
    const reqIdsForQ = new Set(q.related_requirement_ids);
    if (q.related_decision_id) {
      const md = mdById.get(q.related_decision_id);
      if (md) {
        md.related_requirement_ids.forEach((rid) => reqIdsForQ.add(rid));
      } else if (!decById.has(q.related_decision_id)) {
        pushDangling({
          id: `dng-q-dec-${q.id}-${q.related_decision_id}`,
          sourceType: "clarification",
          sourceId: q.id,
          missingTargetType: "missing_decision",
          missingTargetId: q.related_decision_id,
          detail: `Clarification ${q.id} references unknown decision/gap ${q.related_decision_id}.`,
        });
      }
    }

    for (const reqId of reqIdsForQ) {
      const req = reqById.get(reqId);
      if (!req) {
        pushDangling({
          id: `dng-q-req-${q.id}-${reqId}`,
          sourceType: "clarification",
          sourceId: q.id,
          missingTargetType: "requirement",
          missingTargetId: reqId,
          detail: `Clarification ${q.id} references unknown requirement ${reqId}.`,
        });
        continue;
      }
      pushEdge({
        id: `edge-req-q-${req.id}-${q.id}`,
        sourceType: "requirement",
        sourceId: req.id,
        sourceLabel: `${req.id}: ${req.title}`,
        targetType: "clarification",
        targetId: q.id,
        targetLabel: `${q.id}: ${q.question}`,
        relationship: "clarified_by",
        origin: "explicit",
        explanation: q.reason,
      });
    }
  }

  // 4. Decision Ledger -> Requirements (explicit), MissingDecisions, Questions, Contradictions
  for (const dec of decisions) {
    const linkedReqs = new Set(dec.linkedRequirementIds);
    if (dec.linkedMissingDecisionId) {
      const md = mdById.get(dec.linkedMissingDecisionId);
      if (md) {
        md.related_requirement_ids.forEach((rid) => linkedReqs.add(rid));
      } else {
        pushDangling({
          id: `dng-dec-md-${dec.id}-${dec.linkedMissingDecisionId}`,
          sourceType: "decision",
          sourceId: dec.id,
          missingTargetType: "missing_decision",
          missingTargetId: dec.linkedMissingDecisionId,
          detail: `Decision ${dec.id} references unknown gap ${dec.linkedMissingDecisionId}.`,
        });
      }
    }
    if (dec.linkedContradictionId) {
      const con = conById.get(dec.linkedContradictionId);
      if (con) {
        con.requirement_ids.forEach((rid) => linkedReqs.add(rid));
      } else {
        pushDangling({
          id: `dng-dec-con-${dec.id}-${dec.linkedContradictionId}`,
          sourceType: "decision",
          sourceId: dec.id,
          missingTargetType: "contradiction",
          missingTargetId: dec.linkedContradictionId,
          detail: `Decision ${dec.id} references unknown contradiction ${dec.linkedContradictionId}.`,
        });
      }
    }

    for (const reqId of linkedReqs) {
      const req = reqById.get(reqId);
      if (!req) {
        pushDangling({
          id: `dng-dec-req-${dec.id}-${reqId}`,
          sourceType: "decision",
          sourceId: dec.id,
          missingTargetType: "requirement",
          missingTargetId: reqId,
          detail: `Decision ${dec.id} references unknown requirement ${reqId}.`,
        });
        continue;
      }
      pushEdge({
        id: `edge-req-dec-${req.id}-${dec.id}`,
        sourceType: "requirement",
        sourceId: req.id,
        sourceLabel: `${req.id}: ${req.title}`,
        targetType: "decision",
        targetId: dec.id,
        targetLabel: `${dec.id}: ${dec.title}`,
        relationship: `governed_by_decision (${dec.status})`,
        origin: "explicit",
        explanation: dec.whyItMatters,
      });
    }
  }

  // 5. Contradictions -> Requirements
  for (const con of analysis.contradictions) {
    for (const reqId of con.requirement_ids) {
      const req = reqById.get(reqId);
      if (!req) {
        pushDangling({
          id: `dng-con-${con.id}-${reqId}`,
          sourceType: "contradiction",
          sourceId: con.id,
          missingTargetType: "requirement",
          missingTargetId: reqId,
          detail: `Contradiction ${con.id} references unknown requirement ${reqId}.`,
        });
        continue;
      }
      pushEdge({
        id: `edge-req-con-${req.id}-${con.id}`,
        sourceType: "requirement",
        sourceId: req.id,
        sourceLabel: `${req.id}: ${req.title}`,
        targetType: "contradiction",
        targetId: con.id,
        targetLabel: `${con.id}: ${con.description}`,
        relationship: "conflicts_with",
        origin: "explicit",
        explanation: con.description,
      });
    }
  }

  // 6. Scope Risks -> Requirements
  for (const risk of risks) {
    const reqIdsForRisk = new Set(risk.linked_requirement_ids);
    if (risk.linked_decision_id) {
      const dec = decById.get(risk.linked_decision_id);
      if (dec) {
        dec.linkedRequirementIds.forEach((rid) => reqIdsForRisk.add(rid));
      }
    }
    for (const reqId of reqIdsForRisk) {
      const req = reqById.get(reqId);
      if (!req) {
        pushDangling({
          id: `dng-rsk-${risk.id}-${reqId}`,
          sourceType: "risk",
          sourceId: risk.id,
          missingTargetType: "requirement",
          missingTargetId: reqId,
          detail: `Risk ${risk.id} references unknown requirement ${reqId}.`,
        });
        continue;
      }
      pushEdge({
        id: `edge-req-rsk-${req.id}-${risk.id}`,
        sourceType: "requirement",
        sourceId: req.id,
        sourceLabel: `${req.id}: ${req.title}`,
        targetType: "risk",
        targetId: risk.id,
        targetLabel: `${risk.id}: ${risk.title}`,
        relationship: `carries_risk (${risk.status})`,
        origin: "explicit",
        explanation: risk.description,
      });
    }
  }

  // 7. Explicit DependencyEdges
  for (const dep of analysis.dependencies) {
    const src = resolveKnownEntity(dep.source_id);
    const dst = resolveKnownEntity(dep.target_id);
    if (!src) {
      pushDangling({
        id: `dng-dep-src-${dep.id}-${dep.source_id}`,
        sourceType: "requirement",
        sourceId: dep.id,
        missingTargetType: "unknown",
        missingTargetId: dep.source_id,
        detail: `Dependency ${dep.id} references unknown source entity ${dep.source_id}.`,
      });
    }
    if (!dst) {
      pushDangling({
        id: `dng-dep-dst-${dep.id}-${dep.target_id}`,
        sourceType: "requirement",
        sourceId: dep.id,
        missingTargetType: "unknown",
        missingTargetId: dep.target_id,
        detail: `Dependency ${dep.id} references unknown target entity ${dep.target_id}.`,
      });
    }
    if (src && dst) {
      pushEdge({
        id: `edge-dep-${dep.id}`,
        sourceType: src.type,
        sourceId: dep.source_id,
        sourceLabel: src.label,
        targetType: dst.type,
        targetId: dep.target_id,
        targetLabel: dst.label,
        relationship: dep.relationship || "depends_on",
        origin: "explicit",
        explanation: dep.impact_explanation,
      });
    }
  }

  // 8. User-Approved explicit traceability links
  const userLinkedDeliverableIds = new Set<string>();
  for (const link of traceabilityLinks) {
    const req = reqById.get(link.requirementId);
    if (!req) {
      pushDangling({
        id: `dng-usr-req-${link.id}-${link.requirementId}`,
        sourceType: "requirement",
        sourceId: link.requirementId,
        missingTargetType: "requirement",
        missingTargetId: link.requirementId,
        detail: `Saved traceability link ${link.id} references missing requirement ${link.requirementId}.`,
      });
      continue;
    }

    let targetLabel = "";
    if (link.targetType === "deliverable") {
      const del = delById.get(link.targetId);
      if (!del) {
        pushDangling({
          id: `dng-usr-del-${link.id}-${link.targetId}`,
          sourceType: "requirement",
          sourceId: link.requirementId,
          missingTargetType: "deliverable",
          missingTargetId: link.targetId,
          detail: `Saved traceability link ${link.id} references deleted/missing deliverable ${link.targetId}.`,
        });
        continue;
      }
      userLinkedDeliverableIds.add(del.id);
      targetLabel = `${del.id}: ${del.title}`;
    } else if (link.targetType === "decision") {
      const dec = decById.get(link.targetId);
      if (!dec) {
        pushDangling({
          id: `dng-usr-dec-${link.id}-${link.targetId}`,
          sourceType: "requirement",
          sourceId: link.requirementId,
          missingTargetType: "decision",
          missingTargetId: link.targetId,
          detail: `Saved traceability link ${link.id} references missing decision ${link.targetId}.`,
        });
        continue;
      }
      targetLabel = `${dec.id}: ${dec.title}`;
    } else {
      const targetReq = reqById.get(link.targetId);
      if (!targetReq) {
        pushDangling({
          id: `dng-usr-treq-${link.id}-${link.targetId}`,
          sourceType: "requirement",
          sourceId: link.requirementId,
          missingTargetType: "requirement",
          missingTargetId: link.targetId,
          detail: `Saved traceability link ${link.id} references missing requirement ${link.targetId}.`,
        });
        continue;
      }
      targetLabel = `${targetReq.id}: ${targetReq.title}`;
    }

    pushEdge({
      id: `edge-user-${link.id}`,
      sourceType: "requirement",
      sourceId: req.id,
      sourceLabel: `${req.id}: ${req.title}`,
      targetType: link.targetType,
      targetId: link.targetId,
      targetLabel,
      relationship: link.relationship || "user_linked",
      origin: "user_approved",
      explanation:
        link.rationale ||
        "Explicitly linked and approved by the user in Scope Traceability.",
    });
  }

  // 9. Optional non-binding unapproved structural suggestions ONLY from existing draft suggestions
  // (never invented by wording similarity; strictly flagged unapproved_suggestion)
  for (const item of checklist) {
    if (item.source_requirement_id || userLinkedDeliverableIds.has(item.id)) {
      continue;
    }
    const matchingMd = analysis.missing_decisions.find(
      (md) =>
        item.title.toLowerCase().startsWith(md.title.toLowerCase()) &&
        md.related_requirement_ids.length > 0
    );
    if (matchingMd) {
      for (const reqId of matchingMd.related_requirement_ids) {
        const req = reqById.get(reqId);
        if (!req) continue;
        pushEdge({
          id: `edge-sug-${req.id}-${item.id}`,
          sourceType: "requirement",
          sourceId: req.id,
          sourceLabel: `${req.id}: ${req.title}`,
          targetType: "deliverable",
          targetId: item.id,
          targetLabel: `${item.id}: ${item.title}`,
          relationship: "unapproved_suggested_deliverable",
          origin: "unapproved_suggestion",
          explanation: `Candidate link via ${matchingMd.id} ("${matchingMd.title}") — requires explicit user approval before treating as confirmed trace.`,
        });
      }
    }
  }

  // Build per-requirement summary maps strictly using confirmed (explicit + user_approved) links
  const tracesByRequirementId: Record<string, RequirementTraceSummary> = {};
  const linkedDelIdsOverall = new Set<string>();

  for (const req of analysis.requirements) {
    const reqEdges = allEdges.filter(
      (e) =>
        (e.sourceType === "requirement" && e.sourceId === req.id) ||
        (e.targetType === "requirement" && e.targetId === req.id)
    );
    const approvedOrExplicit = reqEdges.filter(
      (e) => e.origin === "explicit" || e.origin === "user_approved"
    );

    const linkedQuestionIds = new Set<string>();
    const linkedMissingDecisionIds = new Set<string>();
    const linkedDecisionIds = new Set<string>();
    const linkedContradictionIds = new Set<string>();
    const linkedRiskIds = new Set<string>();
    const linkedDeliverableIds = new Set<string>();
    const downstreamRequirementIds = new Set<string>();
    const upstreamRequirementIds = new Set<string>();

    for (const edge of approvedOrExplicit) {
      if (edge.sourceType === "requirement" && edge.sourceId === req.id) {
        if (edge.targetType === "clarification") linkedQuestionIds.add(edge.targetId);
        if (edge.targetType === "missing_decision") linkedMissingDecisionIds.add(edge.targetId);
        if (edge.targetType === "decision") linkedDecisionIds.add(edge.targetId);
        if (edge.targetType === "contradiction") linkedContradictionIds.add(edge.targetId);
        if (edge.targetType === "risk") linkedRiskIds.add(edge.targetId);
        if (edge.targetType === "deliverable") {
          linkedDeliverableIds.add(edge.targetId);
          linkedDelIdsOverall.add(edge.targetId);
        }
        if (edge.targetType === "requirement" && edge.targetId !== req.id) {
          downstreamRequirementIds.add(edge.targetId);
        }
      } else if (edge.targetType === "requirement" && edge.targetId === req.id) {
        if (edge.sourceType === "requirement" && edge.sourceId !== req.id) {
          upstreamRequirementIds.add(edge.sourceId);
        }
      }
    }

    const hasIncompleteTraceability =
      linkedDeliverableIds.size === 0 || !req.evidence_verified;

    tracesByRequirementId[req.id] = {
      requirementId: req.id,
      title: req.title,
      status: req.status,
      evidenceQuote: req.evidence_quote,
      evidenceVerified: req.evidence_verified,
      linkedQuestionIds: Array.from(linkedQuestionIds),
      linkedMissingDecisionIds: Array.from(linkedMissingDecisionIds),
      linkedDecisionIds: Array.from(linkedDecisionIds),
      linkedContradictionIds: Array.from(linkedContradictionIds),
      linkedRiskIds: Array.from(linkedRiskIds),
      linkedDeliverableIds: Array.from(linkedDeliverableIds),
      downstreamRequirementIds: Array.from(downstreamRequirementIds),
      upstreamRequirementIds: Array.from(upstreamRequirementIds),
      edges: reqEdges,
      hasIncompleteTraceability,
    };
  }

  const unlinkedRequirements = analysis.requirements.filter((req) => {
    const tr = tracesByRequirementId[req.id];
    return (
      tr.linkedDeliverableIds.length === 0 &&
      tr.linkedDecisionIds.length === 0 &&
      tr.linkedQuestionIds.length === 0 &&
      tr.linkedMissingDecisionIds.length === 0 &&
      tr.downstreamRequirementIds.length === 0 &&
      tr.upstreamRequirementIds.length === 0
    );
  });

  const unlinkedDeliverables = checklist.filter(
    (item) =>
      !item.source_requirement_id &&
      !userLinkedDeliverableIds.has(item.id) &&
      !linkedDelIdsOverall.has(item.id)
  );

  return {
    tracesByRequirementId,
    allEdges,
    unlinkedRequirements,
    unlinkedDeliverables,
    danglingReferences,
  };
}

export function calculateEffortImpact(params: {
  impactedDeliverables: DeliverableChecklistItem[];
}): EffortImpactSummary {
  const { impactedDeliverables } = params;
  const affectedDeliverablesCount = impactedDeliverables.length;

  let estimatedDeliverablesCount = 0;
  let unestimatedDeliverablesCount = 0;
  let sumHours = 0;

  for (const item of impactedDeliverables) {
    const normalized = normalizeEstimatedHours(item.estimated_hours);
    if (normalized === null) {
      unestimatedDeliverablesCount += 1;
    } else {
      estimatedDeliverablesCount += 1;
      sumHours += normalized;
    }
  }

  sumHours = Math.round(sumHours * 100) / 100;

  if (affectedDeliverablesCount === 0) {
    return {
      status: "unknown",
      affectedDeliverablesCount: 0,
      estimatedDeliverablesCount: 0,
      unestimatedDeliverablesCount: 0,
      totalEstimatedHours: null,
      note: "Affected workload is unknown because no deliverables are linked to this requirement.",
    };
  }

  if (estimatedDeliverablesCount === 0) {
    return {
      status: "unknown",
      affectedDeliverablesCount,
      estimatedDeliverablesCount: 0,
      unestimatedDeliverablesCount,
      totalEstimatedHours: null,
      note: `Affected workload is unknown — ${affectedDeliverablesCount} affected deliverable(s) lack user-entered hour estimates (missing estimates are not treated as 0 hrs).`,
    };
  }

  if (unestimatedDeliverablesCount > 0) {
    return {
      status: "partial",
      affectedDeliverablesCount,
      estimatedDeliverablesCount,
      unestimatedDeliverablesCount,
      totalEstimatedHours: sumHours,
      note: `Partial baseline workload: ${sumHours} est. hrs across ${estimatedDeliverablesCount} estimated deliverable(s); ${unestimatedDeliverablesCount} affected deliverable(s) remain unestimated (existing baseline workload, not additional rework effort).`,
    };
  }

  return {
    status: "quantified",
    affectedDeliverablesCount,
    estimatedDeliverablesCount,
    unestimatedDeliverablesCount: 0,
    totalEstimatedHours: sumHours,
    note: `${sumHours} est. hrs total existing baseline workload across all ${estimatedDeliverablesCount} affected deliverable(s) (baseline estimates only, distinct from completed work and additional rework).`,
  };
}

export function simulateScopeChange(params: {
  requirementId: string;
  proposedTitle: string;
  proposedDescription: string;
  proposedStatus: ClassificationStatus;
  changeSummary: string;
  analysis: AnalysisResponse;
  decisions: DecisionLedgerEntry[];
  checklist: DeliverableChecklistItem[];
  brief: GeneratedBrief;
  traceabilityLinks?: UserTraceabilityLink[];
  readinessBefore?: ReturnType<typeof computeReadinessAssessment>;
}): ScopeChangeImpactPreview | null {
  const {
    requirementId,
    proposedTitle,
    proposedDescription,
    proposedStatus,
    changeSummary,
    analysis,
    decisions,
    checklist,
    brief,
    traceabilityLinks = [],
  } = params;

  const targetReq = analysis.requirements.find((r) => r.id === requirementId);
  if (!targetReq) return null;

  const readinessBefore =
    params.readinessBefore ??
    computeReadinessAssessment({
      analysis,
      decisions,
      checklist,
      brief,
    });

  const graph = buildProjectTraceabilityGraph({
    analysis,
    decisions,
    checklist,
    risks: readinessBefore.risks,
    traceabilityLinks,
  });

  // Strictly traverse explicit and user_approved edges (NEVER unapproved suggestions)
  const adj = buildAdjacencyMap(
    graph.allEdges,
    new Set<TraceabilityEdgeOrigin>(["explicit", "user_approved"])
  );

  const startKey = `requirement:${requirementId}`;
  const visited = new Set<string>([startKey]);
  const queue: Array<{
    type: TraceabilityEntityType;
    id: string;
    depth: number;
    chain: string;
  }> = [{ type: "requirement", id: requirementId, depth: 0, chain: requirementId }];

  const directlyAffected = new Set<string>();
  const transitivelyAffected = new Set<string>();
  const impactedRequirements = new Set<string>();
  const impactedDecisions = new Set<string>();
  const impactedClarifications = new Set<string>();
  const impactedRisks = new Set<string>();
  const impactedDeliverables = new Set<string>();
  const ripplePaths: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const key = `${current.type}:${current.id}`;
    const neighbors = adj.get(key) ?? [];

    for (const neighbor of neighbors) {
      const nextKey = `${neighbor.nextType}:${neighbor.nextId}`;

      if (visited.has(nextKey)) {
        continue;
      }
      visited.add(nextKey);

      const nextChain = `${current.chain} -[${neighbor.viaLabel}]-> ${neighbor.nextId}`;
      const nextDepth = current.depth + 1;
      if (nextDepth === 1) {
        directlyAffected.add(neighbor.nextId);
      } else {
        transitivelyAffected.add(neighbor.nextId);
      }

      if (neighbor.nextType === "requirement") impactedRequirements.add(neighbor.nextId);
      if (neighbor.nextType === "decision") impactedDecisions.add(neighbor.nextId);
      if (neighbor.nextType === "clarification") impactedClarifications.add(neighbor.nextId);
      if (neighbor.nextType === "risk") impactedRisks.add(neighbor.nextId);
      if (neighbor.nextType === "deliverable") impactedDeliverables.add(neighbor.nextId);

      if (ripplePaths.length < 18) {
        ripplePaths.push(nextChain);
      }

      queue.push({
        type: neighbor.nextType,
        id: neighbor.nextId,
        depth: nextDepth,
        chain: nextChain,
      });
    }
  }

  // Include risks linked to any impacted decision even if risk wasn't directly attached to req
  for (const risk of readinessBefore.risks) {
    if (risk.linked_decision_id && impactedDecisions.has(risk.linked_decision_id)) {
      const riskKey = `risk:${risk.id}`;
      if (!visited.has(riskKey) && !impactedRisks.has(risk.id)) {
        visited.add(riskKey);
        impactedRisks.add(risk.id);
        transitivelyAffected.add(risk.id);
        if (ripplePaths.length < 18) {
          ripplePaths.push(
            `${risk.linked_decision_id} -[triggers_risk]-> ${risk.id}`
          );
        }
      }
    }
  }

  // Check Deliverables linked directly to any impacted downstream Requirement
  const checklistById = new Map(checklist.map((item) => [item.id, item]));
  const impactedDeliverableObjects = Array.from(impactedDeliverables)
    .map((id) => checklistById.get(id))
    .filter((item): item is DeliverableChecklistItem => Boolean(item));

  const decisionById = new Map(decisions.map((d) => [d.id, d]));
  const confirmedDecisionsRequiringReapproval = Array.from(impactedDecisions).filter(
    (decId) => decisionById.get(decId)?.status === "Confirmed"
  );

  const effortImpact = calculateEffortImpact({
    impactedDeliverables: impactedDeliverableObjects,
  });

  // Simulate post-change readiness using exact existing readiness engine
  const simulatedRequirements: Requirement[] = analysis.requirements.map((r) =>
    r.id === requirementId
      ? {
          ...r,
          title: proposedTitle.trim() || r.title,
          description: proposedDescription.trim() || r.description,
          status: proposedStatus,
          manually_reviewed: true,
        }
      : r
  );

  const simulatedAnalysis: AnalysisResponse = {
    ...analysis,
    requirements: simulatedRequirements,
  };

  const simulatedChecklist: DeliverableChecklistItem[] = checklist.map((item) =>
    item.source_requirement_id === requirementId &&
    !item.id.startsWith("DEL-CUSTOM-")
      ? {
          ...item,
          confirmed: proposedStatus === "CONFIRMED",
          status_label:
            proposedStatus === "CONFIRMED" ? "Confirmed" : "To be confirmed",
        }
      : item
  );

  const readinessAfter = computeReadinessAssessment({
    analysis: simulatedAnalysis,
    decisions,
    checklist: simulatedChecklist,
    brief,
  });

  return {
    requirementId,
    currentTitle: targetReq.title,
    currentDescription: targetReq.description,
    currentStatus: targetReq.status,
    proposedTitle: proposedTitle.trim() || targetReq.title,
    proposedDescription: proposedDescription.trim() || targetReq.description,
    proposedStatus,
    changeSummary:
      changeSummary.trim() ||
      `Scope revision proposed for ${requirementId} (${targetReq.title})`,
    directlyAffectedIds: Array.from(directlyAffected),
    transitivelyAffectedIds: Array.from(transitivelyAffected),
    impactedRequirementIds: Array.from(impactedRequirements),
    impactedDecisionIds: Array.from(impactedDecisions),
    impactedClarificationIds: Array.from(impactedClarifications),
    impactedRiskIds: Array.from(impactedRisks),
    impactedDeliverableIds: Array.from(impactedDeliverables),
    confirmedDecisionsRequiringReapproval,
    ripplePaths,
    effortImpact,
    readinessBefore,
    readinessAfter,
  };
}

export function createScopeChangeRecord(
  preview: ScopeChangeImpactPreview,
  status: ScopeChangeRecord["status"],
  timestamp = new Date().toISOString()
): ScopeChangeRecord {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id: `CHG-${suffix}`,
    requirementId: preview.requirementId,
    previousTitle: preview.currentTitle,
    previousDescription: preview.currentDescription,
    previousStatus: preview.currentStatus,
    proposedTitle: preview.proposedTitle,
    proposedDescription: preview.proposedDescription,
    proposedStatus: preview.proposedStatus,
    changeSummary: preview.changeSummary,
    affectedRequirementIds: [...preview.impactedRequirementIds],
    affectedDecisionIds: [...preview.impactedDecisionIds],
    affectedClarificationIds: [...preview.impactedClarificationIds],
    affectedRiskIds: [...preview.impactedRiskIds],
    affectedDeliverableIds: [...preview.impactedDeliverableIds],
    reapprovalDecisionIds: [...preview.confirmedDecisionsRequiringReapproval],
    ripplePaths: [...preview.ripplePaths],
    effortImpact: { ...preview.effortImpact },
    readinessScoreBefore: preview.readinessBefore.overall_score,
    readinessScoreAfter: preview.readinessAfter.overall_score,
    createdAt: timestamp,
    appliedAt: status === "applied" ? timestamp : null,
    status,
  };
}
