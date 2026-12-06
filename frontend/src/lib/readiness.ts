import type {
  AnalysisResponse,
  DecisionLedgerEntry,
  DeliverableChecklistItem,
  GeneratedBrief,
  ReadinessAssessment,
  ReadinessClassification,
  ReadinessDimensionResult,
  ScopeRiskItem,
} from "@/types/analysis";
import { isDecisionClosed } from "@/lib/decisionLedger";

export const DIMENSION_WEIGHTS = {
  scope_clarity: 0.35,
  decision_completeness: 0.30,
  dependency_resolution: 0.20,
  delivery_definition: 0.15,
} as const;

const DECISION_STATUS_CREDIT: Record<DecisionLedgerEntry["status"], number> = {
  Confirmed: 1.0,
  Rejected: 0.8,
  Deferred: 0.45,
  "Awaiting Client": 0.25,
  "Question Prepared": 0.2,
  Unresolved: 0.0,
};

const IMPACT_WEIGHT: Record<DecisionLedgerEntry["impact"], number> = {
  HIGH: 2.0,
  MEDIUM: 1.4,
  LOW: 1.0,
};

export function classifyReadinessScore(score: number): ReadinessClassification {
  if (score >= 85) return "Ready for Agreement";
  if (score >= 70) return "Ready for Estimation";
  if (score >= 40) return "Needs Clarification";
  return "Not Ready";
}

export function roundReadinessScore(value: number): number {
  const clamped = Math.max(
    0,
    Math.min(100, Number.isFinite(value) ? value : 0)
  );
  return Math.round(Number(clamped.toFixed(9)));
}

function clampScore(value: number): number {
  return roundReadinessScore(value);
}

function evaluateScopeClarity(
  analysis: AnalysisResponse,
  decisions: DecisionLedgerEntry[]
): ReadinessDimensionResult {
  const { requirements, vague_terms: vagueTerms, contradictions } = analysis;
  if (requirements.length === 0 && vagueTerms.length === 0) {
    return {
      key: "scope_clarity",
      label: "Scope Clarity",
      weight: DIMENSION_WEIGHTS.scope_clarity,
      status: "Insufficiently Assessed",
      score: null,
      summary: "No requirements or language signals assessed yet.",
    };
  }

  const rejectedReqIds = new Set<string>();
  const explicitlyConfirmedReqIds = new Set<string>();
  const deferredReqIds = new Set<string>();
  const resolvedContradictionIds = new Set<string>();

  for (const dec of decisions) {
    if (dec.status === "Rejected") {
      dec.linkedRequirementIds.forEach((id) => rejectedReqIds.add(id));
      if (dec.linkedContradictionId) {
        resolvedContradictionIds.add(dec.linkedContradictionId);
      }
    } else if (dec.status === "Confirmed" && dec.clientResponse.trim()) {
      dec.linkedRequirementIds.forEach((id) => explicitlyConfirmedReqIds.add(id));
      if (dec.linkedContradictionId) {
        resolvedContradictionIds.add(dec.linkedContradictionId);
      }
    } else if (dec.status === "Deferred") {
      dec.linkedRequirementIds.forEach((id) => deferredReqIds.add(id));
    }
  }

  const confirmedReqIds = new Set<string>();
  for (const req of requirements) {
    if (req.status === "CONFIRMED" && !rejectedReqIds.has(req.id)) {
      confirmedReqIds.add(req.id);
    }
  }
  explicitlyConfirmedReqIds.forEach((id) => {
    if (!rejectedReqIds.has(id)) confirmedReqIds.add(id);
  });

  const cleanDeferredReqIds = new Set<string>();
  deferredReqIds.forEach((id) => {
    if (!confirmedReqIds.has(id) && !rejectedReqIds.has(id)) {
      cleanDeferredReqIds.add(id);
    }
  });

  let baseScore = 70;
  let confirmedCount = 0;
  let rejectedCount = 0;
  let deferredCount = 0;
  let unresolvedCount = 0;

  if (requirements.length > 0) {
    let total = 0;
    for (const req of requirements) {
      if (rejectedReqIds.has(req.id)) {
        rejectedCount += 1;
        // Explicitly excluded scope removes ambiguity without counting as confirmed scope.
        total += req.evidence_verified ? 1.0 : 0.85;
      } else if (confirmedReqIds.has(req.id)) {
        confirmedCount += 1;
        total += req.evidence_verified ? 1.0 : 0.7;
      } else if (cleanDeferredReqIds.has(req.id)) {
        deferredCount += 1;
        total += req.evidence_verified ? 0.5 : 0.35;
      } else {
        unresolvedCount += 1;
        total += req.evidence_verified ? 0.25 : 0.0;
      }
    }
    baseScore = (total / requirements.length) * 100;
  }

  let unresolvedVagueCount = 0;
  for (const vt of vagueTerms) {
    if (!vt.needs_clarification) continue;
    const termLower = vt.term.toLowerCase();
    const resolved = decisions.some(
      (dec) =>
        isDecisionClosed(dec.status) &&
        (dec.status !== "Confirmed" || dec.clientResponse.trim().length > 0) &&
        (dec.title.toLowerCase().includes(termLower) ||
          dec.evidenceQuote.toLowerCase().includes(termLower))
    );
    if (!resolved) unresolvedVagueCount += 1;
  }

  const openContradictions = contradictions.filter(
    (c) => !resolvedContradictionIds.has(c.id)
  );
  const penalty =
    Math.min(35, unresolvedVagueCount * 7) +
    Math.min(35, openContradictions.length * 14);

  return {
    key: "scope_clarity",
    label: "Scope Clarity",
    weight: DIMENSION_WEIGHTS.scope_clarity,
    status: "Assessed",
    score: clampScore(baseScore - penalty),
    summary: `${confirmedCount}/${requirements.length} confirmed, ${rejectedCount} excluded, ${deferredCount} deferred, ${unresolvedCount} unresolved; ${unresolvedVagueCount} open vague terms; ${openContradictions.length} open contradictions.`,
  };
}

function evaluateDecisionCompleteness(
  decisions: DecisionLedgerEntry[]
): ReadinessDimensionResult {
  if (decisions.length === 0) {
    return {
      key: "decision_completeness",
      label: "Decision Completeness",
      weight: DIMENSION_WEIGHTS.decision_completeness,
      status: "Insufficiently Assessed",
      score: null,
      summary: "No Decision Ledger entries tracked for completeness evaluation.",
    };
  }

  let weightedSum = 0;
  let weightTotal = 0;
  let closedCount = 0;
  let confirmedOnly = 0;
  let rejectedOnly = 0;
  for (const dec of decisions) {
    const w = IMPACT_WEIGHT[dec.impact] ?? 1.4;
    const credit = DECISION_STATUS_CREDIT[dec.status] ?? 0;
    weightedSum += credit * w;
    weightTotal += w;
    if (isDecisionClosed(dec.status)) closedCount += 1;
    if (dec.status === "Confirmed") confirmedOnly += 1;
    else if (dec.status === "Rejected") rejectedOnly += 1;
  }

  return {
    key: "decision_completeness",
    label: "Decision Completeness",
    weight: DIMENSION_WEIGHTS.decision_completeness,
    status: "Assessed",
    score: weightTotal > 0 ? clampScore((weightedSum / weightTotal) * 100) : 0,
    summary: `${closedCount}/${decisions.length} tracked decisions resolved (${confirmedOnly} confirmed, ${rejectedOnly} excluded).`,
  };
}

function evaluateDependencyResolution(
  analysis: AnalysisResponse,
  decisions: DecisionLedgerEntry[]
): ReadinessDimensionResult {
  const { dependencies, contradictions, requirements } = analysis;
  if (dependencies.length === 0 && contradictions.length === 0) {
    return {
      key: "dependency_resolution",
      label: "Dependency Resolution",
      weight: DIMENSION_WEIGHTS.dependency_resolution,
      status: "Insufficiently Assessed",
      score: null,
      summary: "No explicit dependencies or cross-scope conflicts detected to assess.",
    };
  }

  const rejectedReqIds = new Set<string>();
  for (const dec of decisions) {
    if (dec.status === "Rejected") {
      dec.linkedRequirementIds.forEach((id) => rejectedReqIds.add(id));
    }
  }

  const closedSourceIds = new Set<string>();
  for (const req of requirements) {
    if (req.status === "CONFIRMED" && !rejectedReqIds.has(req.id)) {
      closedSourceIds.add(req.id);
    }
  }
  for (const dec of decisions) {
    if (isDecisionClosed(dec.status)) {
      closedSourceIds.add(dec.id);
      if (dec.linkedMissingDecisionId) closedSourceIds.add(dec.linkedMissingDecisionId);
      if (dec.linkedContradictionId) closedSourceIds.add(dec.linkedContradictionId);
      dec.linkedRequirementIds.forEach((id) => closedSourceIds.add(id));
    }
  }

  let resolvedEdges = 0;
  let edgeScore = 100;
  if (dependencies.length > 0) {
    resolvedEdges = dependencies.filter((edge) =>
      closedSourceIds.has(edge.source_id)
    ).length;
    edgeScore = (resolvedEdges / dependencies.length) * 100;
  }

  const unresolvedContradictions = contradictions.filter(
    (c) => !closedSourceIds.has(c.id)
  );
  const penalty = Math.min(40, unresolvedContradictions.length * 20);

  return {
    key: "dependency_resolution",
    label: "Dependency Resolution",
    weight: DIMENSION_WEIGHTS.dependency_resolution,
    status: "Assessed",
    score: clampScore(edgeScore - penalty),
    summary: `${resolvedEdges}/${dependencies.length} dependency links resolved; ${unresolvedContradictions.length} unresolved conflicts.`,
  };
}

function evaluateDeliveryDefinition(
  checklist: DeliverableChecklistItem[],
  analysis: AnalysisResponse,
  decisions: DecisionLedgerEntry[],
  brief: GeneratedBrief | null
): ReadinessDimensionResult {
  const deliveryReqs = analysis.requirements.filter((r) =>
    ["deliverable", "deadline", "responsibility", "scope"].includes(r.category)
  );
  const deliveryDecisions = decisions.filter((d) =>
    ["timeline", "budget", "scope", "delivery"].includes(d.category.toLowerCase())
  );

  if (
    checklist.length === 0 &&
    deliveryReqs.length === 0 &&
    deliveryDecisions.length === 0 &&
    brief === null
  ) {
    return {
      key: "delivery_definition",
      label: "Delivery Definition",
      weight: DIMENSION_WEIGHTS.delivery_definition,
      status: "Insufficiently Assessed",
      score: null,
      summary: "No deliverables checklist, timeline, or acceptance definition available.",
    };
  }

  const parts: number[] = [];
  const confirmedChecklistCount = checklist.filter((i) => i.confirmed).length;
  if (checklist.length > 0) {
    parts.push((confirmedChecklistCount / checklist.length) * 100);
  }

  const rejectedReqIds = new Set<string>();
  for (const dec of decisions) {
    if (dec.status === "Rejected") {
      dec.linkedRequirementIds.forEach((id) => rejectedReqIds.add(id));
    }
  }

  if (deliveryReqs.length > 0) {
    const activeDeliveryReqs = deliveryReqs.filter(
      (r) => !rejectedReqIds.has(r.id)
    );
    if (activeDeliveryReqs.length > 0) {
      const resolvedReqs = activeDeliveryReqs.filter(
        (r) =>
          r.status === "CONFIRMED" ||
          decisions.some(
            (d) =>
              d.status === "Confirmed" &&
              d.clientResponse.trim().length > 0 &&
              d.linkedRequirementIds.includes(r.id)
          )
      ).length;
      parts.push((resolvedReqs / activeDeliveryReqs.length) * 100);
    } else {
      parts.push(100);
    }
  }

  if (deliveryDecisions.length > 0) {
    const avg =
      deliveryDecisions.reduce(
        (acc, d) => acc + (DECISION_STATUS_CREDIT[d.status] ?? 0) * 100,
        0
      ) / deliveryDecisions.length;
    parts.push(avg);
  }

  if (brief) {
    const concreteDeliverables = brief.confirmed_deliverables.some(
      (l) => !l.includes("To be confirmed")
    );
    const concreteConstraints = brief.constraints_and_deadlines.some(
      (l) => !l.includes("To be confirmed")
    );
    parts.push((concreteDeliverables ? 50 : 0) + (concreteConstraints ? 50 : 0));
  }

  const score =
    parts.length > 0
      ? clampScore(parts.reduce((a, b) => a + b, 0) / parts.length)
      : 0;

  return {
    key: "delivery_definition",
    label: "Delivery Definition",
    weight: DIMENSION_WEIGHTS.delivery_definition,
    status: "Assessed",
    score,
    summary: `${confirmedChecklistCount}/${checklist.length} deliverables confirmed; ${deliveryDecisions.length} delivery/timeline decisions tracked.`,
  };
}

export function buildScopeRisks(
  analysis: AnalysisResponse,
  decisions: DecisionLedgerEntry[]
): ScopeRiskItem[] {
  const risks: ScopeRiskItem[] = [];
  const decisionByContradiction = new Map<string, DecisionLedgerEntry>();
  const decisionByReq = new Map<string, string>();

  for (const dec of decisions) {
    if (dec.linkedContradictionId) {
      decisionByContradiction.set(dec.linkedContradictionId, dec);
    }
    for (const reqId of dec.linkedRequirementIds) {
      if (!decisionByReq.has(reqId)) decisionByReq.set(reqId, dec.id);
    }
  }

  // 1. Decision-linked risks (isolated 1-to-1 per decision)
  for (const dec of decisions) {
    let status: ScopeRiskItem["status"] = "OPEN";
    let mitigation = `Decision Ledger status is '${dec.status}'. Explicit client confirmation required.`;

    if (dec.status === "Confirmed") {
      status = "RESOLVED";
      mitigation = `Resolved via client confirmation: ${dec.clientResponse.trim()}`;
    } else if (dec.status === "Rejected") {
      status = "RESOLVED";
      mitigation = `Excluded / rejected: ${dec.decisionSummary.trim() || "Removed from scope"}`;
    } else if (dec.status === "Deferred") {
      status = dec.impact === "HIGH" ? "OPEN" : "MONITORING";
      mitigation = dec.decisionSummary.trim() || "Deferred; impact still monitored.";
    }

    risks.push({
      id: `RSK-DEC-${dec.id}`,
      title: `Decision Exposure: ${dec.title}`,
      description:
        dec.decisionSummary.trim() ||
        `Unconfirmed decision '${dec.title}' creates estimation and delivery uncertainty.`,
      severity: dec.impact,
      status,
      category: dec.category,
      linked_decision_id: dec.id,
      linked_requirement_ids: [...dec.linkedRequirementIds],
      linked_contradiction_id: dec.linkedContradictionId,
      evidence_quote: dec.evidenceQuote,
      mitigation_note: mitigation,
    });
  }

  // 2. Contradictions not already covered directly
  const coveredContradictions = new Set(
    risks.map((r) => r.linked_contradiction_id).filter(Boolean)
  );
  for (const con of analysis.contradictions) {
    if (coveredContradictions.has(con.id)) continue;
    const linkedDec = decisionByContradiction.get(con.id);
    const closed = Boolean(linkedDec && isDecisionClosed(linkedDec.status));
    risks.push({
      id: `RSK-CON-${con.id}`,
      title: `Scope Conflict (${con.id})`,
      description: con.description,
      severity: "HIGH",
      status: closed ? "RESOLVED" : "OPEN",
      category: "Contradiction",
      linked_decision_id: linkedDec?.id ?? null,
      linked_requirement_ids: [...con.requirement_ids],
      linked_contradiction_id: con.id,
      evidence_quote: con.supporting_evidence[0]?.quote ?? "",
      mitigation_note: closed
        ? "Resolved via Decision Ledger confirmation."
        : "Potential contradiction remains unconfirmed.",
    });
  }

  // 3. Unclear / unverified requirements not already resolved via Decision Ledger
  for (const req of analysis.requirements) {
    const linkedDecId = decisionByReq.get(req.id) ?? null;
    const decResolved = Boolean(
      linkedDecId &&
        decisions.some((d) => d.id === linkedDecId && isDecisionClosed(d.status))
    );
    if ((req.status === "UNCLEAR" || !req.evidence_verified) && !decResolved) {
      risks.push({
        id: `RSK-REQ-${req.id}`,
        title: `Requirement Ambiguity: ${req.title}`,
        description: req.explanation || req.description,
        severity: !req.evidence_verified || req.priority === "HIGH" ? "HIGH" : "MEDIUM",
        status: "OPEN",
        category: "Scope",
        linked_decision_id: linkedDecId,
        linked_requirement_ids: [req.id],
        linked_contradiction_id: null,
        evidence_quote: req.evidence_quote ?? "",
        mitigation_note:
          "Requires verbatim evidence review or explicit clarification.",
      });
    }
  }

  const sevOrder = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  const statusOrder = { OPEN: 0, MONITORING: 1, RESOLVED: 2 };
  risks.sort(
    (a, b) =>
      statusOrder[a.status] - statusOrder[b.status] ||
      sevOrder[a.severity] - sevOrder[b.severity] ||
      a.id.localeCompare(b.id)
  );
  return risks;
}

export function computeReadinessAssessment(params: {
  analysis: AnalysisResponse;
  decisions: DecisionLedgerEntry[];
  checklist: DeliverableChecklistItem[];
  brief: GeneratedBrief | null;
}): ReadinessAssessment {
  const { analysis, decisions, checklist, brief } = params;
  const dimensions: ReadinessDimensionResult[] = [
    evaluateScopeClarity(analysis, decisions),
    evaluateDecisionCompleteness(decisions),
    evaluateDependencyResolution(analysis, decisions),
    evaluateDeliveryDefinition(checklist, analysis, decisions, brief),
  ];

  const assessed = dimensions.filter(
    (d) => d.status === "Assessed" && d.score !== null
  );
  const insufficientCount = dimensions.length - assessed.length;
  const risks = buildScopeRisks(analysis, decisions);

  const openHigh = risks.filter((r) => r.status === "OPEN" && r.severity === "HIGH");
  const openMedium = risks.filter(
    (r) => r.status === "OPEN" && r.severity === "MEDIUM"
  );
  const openLow = risks.filter((r) => r.status === "OPEN" && r.severity === "LOW");
  const unresolvedDecisions = decisions.filter((d) => !isDecisionClosed(d.status));
  const confirmedDecisions = decisions.filter((d) => d.status === "Confirmed");

  if (assessed.length === 0) {
    return {
      overall_score: 0,
      raw_score: 0,
      classification: "Not Ready",
      insufficiently_assessed: true,
      blocker_cap_applied: false,
      blocker_reasons: ["All four scoping dimensions lack assessment data."],
      open_high_risks: openHigh.length,
      open_medium_risks: openMedium.length,
      open_low_risks: openLow.length,
      unresolved_decisions_count: unresolvedDecisions.length,
      confirmed_decisions_count: confirmedDecisions.length,
      dimensions,
      risks,
    };
  }

  const totalWeight = assessed.reduce((acc, d) => acc + d.weight, 0);
  const rawScore = clampScore(
    assessed.reduce((acc, d) => acc + (d.score ?? 0) * d.weight, 0) / totalWeight
  );

  const blockerReasons: string[] = [];
  let finalScore = rawScore;
  let blockerCapApplied = false;

  if (openHigh.length > 0) {
    blockerCapApplied = true;
    const topBlockers = openHigh
      .slice(0, 3)
      .map((r) => r.id)
      .join(", ");
    blockerReasons.push(
      `${openHigh.length} unresolved critical/high risk(s) (${topBlockers}) cap readiness below Estimation/Agreement.`
    );
    finalScore = Math.min(finalScore, 64);
  } else if (unresolvedDecisions.length > 0 || openMedium.length > 0) {
    if (rawScore >= 85) {
      blockerCapApplied = true;
      blockerReasons.push(
        `${unresolvedDecisions.length} unclosed decision(s) prevent 'Ready for Agreement' status.`
      );
    }
    finalScore = Math.min(finalScore, 84);
  }

  if (insufficientCount >= 2) {
    blockerCapApplied = true;
    blockerReasons.push(
      `${insufficientCount} dimension(s) are Insufficiently Assessed, capping agreement readiness.`
    );
    finalScore = Math.min(finalScore, 69);
  } else if (insufficientCount === 1 && finalScore >= 85) {
    blockerCapApplied = true;
    blockerReasons.push(
      "1 dimension is Insufficiently Assessed, preventing 'Ready for Agreement'."
    );
    finalScore = Math.min(finalScore, 84);
  }

  return {
    overall_score: finalScore,
    raw_score: rawScore,
    classification: classifyReadinessScore(finalScore),
    insufficiently_assessed: false,
    blocker_cap_applied: blockerCapApplied,
    blocker_reasons: blockerReasons,
    open_high_risks: openHigh.length,
    open_medium_risks: openMedium.length,
    open_low_risks: openLow.length,
    unresolved_decisions_count: unresolvedDecisions.length,
    confirmed_decisions_count: confirmedDecisions.length,
    dimensions,
    risks,
  };
}
