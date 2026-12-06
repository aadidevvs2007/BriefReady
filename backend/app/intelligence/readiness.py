"""Deterministic Scope Risk & Readiness Assessment engine.

Computes weighted readiness scores across four project-scoping dimensions
with explicit handling of insufficient assessment data and critical blocker caps.
Never lets unverified AI suggestions inflate readiness or close unrelated risks.
"""

from decimal import Decimal, ROUND_HALF_UP
from typing import Dict, List, Optional, Sequence, Set, Tuple
from app.schemas.analysis import (
    ClarificationQuestion,
    Contradiction,
    DecisionResolutionSummary,
    DeliverableChecklistItem,
    DependencyEdge,
    GeneratedBrief,
    MissingDecision,
    ReadinessAssessment,
    ReadinessClassification,
    ReadinessDimensionResult,
    Requirement,
    RiskSeverity,
    ScopeRiskItem,
    VagueTerm,
)

DIMENSION_WEIGHTS = {
    "scope_clarity": 0.35,
    "decision_completeness": 0.30,
    "dependency_resolution": 0.20,
    "delivery_definition": 0.15,
}

DECISION_STATUS_CREDIT: Dict[str, float] = {
    "Confirmed": 1.0,
    "Rejected": 0.8,
    "Deferred": 0.45,
    "Awaiting Client": 0.25,
    "Question Prepared": 0.2,
    "Unresolved": 0.0,
}

IMPACT_WEIGHT: Dict[str, float] = {
    "HIGH": 2.0,
    "MEDIUM": 1.4,
    "LOW": 1.0,
}


def classify_readiness_score(score: int) -> ReadinessClassification:
    """Map numeric 0-100 readiness score to classification label."""
    if score >= 85:
        return "Ready for Agreement"
    if score >= 70:
        return "Ready for Estimation"
    if score >= 40:
        return "Needs Clarification"
    return "Not Ready"


def round_readiness_score(value: float) -> int:
    """Clamp floating score into [0, 100] and round half-up matching TypeScript."""
    clamped = max(0.0, min(100.0, float(value)))
    return int(Decimal(f"{clamped:.9f}").quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _clamp_score(value: float) -> int:
    """Clamp floating score into integer [0, 100] using explicit half-up rounding."""
    return round_readiness_score(value)


def _is_decision_closed(status: str) -> bool:
    """Return True only when a decision is explicitly finalized (Confirmed or Rejected)."""
    return status in {"Confirmed", "Rejected"}


def _evaluate_scope_clarity(
    requirements: Sequence[Requirement],
    vague_terms: Sequence[VagueTerm],
    contradictions: Sequence[Contradiction],
    decisions: Sequence[DecisionResolutionSummary],
) -> ReadinessDimensionResult:
    """Score Scope Clarity (35%): requirement confirmation ratio, verification, vague terms, contradictions."""
    if not requirements and not vague_terms:
        return ReadinessDimensionResult(
            key="scope_clarity",
            label="Scope Clarity",
            weight=DIMENSION_WEIGHTS["scope_clarity"],
            status="Insufficiently Assessed",
            score=None,
            summary="No requirements or language signals assessed yet.",
        )

    rejected_req_ids = {
        req_id
        for dec in decisions
        if dec.status == "Rejected"
        for req_id in dec.linked_requirement_ids
    }
    explicitly_confirmed_req_ids = {
        req_id
        for dec in decisions
        if dec.status == "Confirmed" and dec.client_response.strip()
        for req_id in dec.linked_requirement_ids
    }
    confirmed_req_ids = (
        {req.id for req in requirements if req.status == "CONFIRMED"}
        | explicitly_confirmed_req_ids
    ) - rejected_req_ids
    deferred_req_ids = (
        {
            req_id
            for dec in decisions
            if dec.status == "Deferred"
            for req_id in dec.linked_requirement_ids
        }
        - confirmed_req_ids
        - rejected_req_ids
    )
    resolved_contradiction_ids = {
        dec.linked_contradiction_id
        for dec in decisions
        if dec.linked_contradiction_id
        and (
            dec.status == "Rejected"
            or (dec.status == "Confirmed" and bool(dec.client_response.strip()))
        )
    }

    confirmed_count = 0
    rejected_count = 0
    deferred_count = 0
    unresolved_count = 0

    if requirements:
        req_total = 0.0
        for req in requirements:
            if req.id in rejected_req_ids:
                rejected_count += 1
                # Explicitly excluded scope removes ambiguity without counting as confirmed scope.
                req_total += 1.0 if req.evidence_verified else 0.85
            elif req.id in confirmed_req_ids:
                confirmed_count += 1
                req_total += 1.0 if req.evidence_verified else 0.7
            elif req.id in deferred_req_ids:
                deferred_count += 1
                req_total += 0.5 if req.evidence_verified else 0.35
            else:
                unresolved_count += 1
                req_total += 0.25 if req.evidence_verified else 0.0
        base_score = (req_total / len(requirements)) * 100.0
    else:
        base_score = 70.0

    # Vague terms still needing clarification degrade clarity
    unclarified_vague = [vt for vt in vague_terms if vt.needs_clarification]
    # Reduce penalty only if matching decision mentioning vague term is explicitly closed
    unresolved_vague_count = 0
    for vt in unclarified_vague:
        vt_resolved = any(
            _is_decision_closed(dec.status)
            and (dec.status != "Confirmed" or bool(dec.client_response.strip()))
            and (
                vt.term.lower() in dec.title.lower()
                or vt.term.lower() in dec.evidence_quote.lower()
            )
            for dec in decisions
        )
        if not vt_resolved:
            unresolved_vague_count += 1

    open_contradictions = [
        c for c in contradictions if c.id not in resolved_contradiction_ids
    ]

    penalty = min(35.0, unresolved_vague_count * 7.0) + min(
        35.0, len(open_contradictions) * 14.0
    )
    score = _clamp_score(base_score - penalty)
    return ReadinessDimensionResult(
        key="scope_clarity",
        label="Scope Clarity",
        weight=DIMENSION_WEIGHTS["scope_clarity"],
        status="Assessed",
        score=score,
        summary=(
            f"{confirmed_count}/{len(requirements)} confirmed, {rejected_count} excluded, "
            f"{deferred_count} deferred, {unresolved_count} unresolved; "
            f"{unresolved_vague_count} open vague terms; {len(open_contradictions)} open contradictions."
        ),
    )


def _evaluate_decision_completeness(
    decisions: Sequence[DecisionResolutionSummary],
) -> ReadinessDimensionResult:
    """Score Decision Completeness (30%) strictly from tracked Decision Ledger records."""
    if not decisions:
        return ReadinessDimensionResult(
            key="decision_completeness",
            label="Decision Completeness",
            weight=DIMENSION_WEIGHTS["decision_completeness"],
            status="Insufficiently Assessed",
            score=None,
            summary="No Decision Ledger entries tracked for completeness evaluation.",
        )

    weighted_sum = 0.0
    weight_total = 0.0
    confirmed_or_closed = 0
    confirmed_only = 0
    rejected_only = 0
    for dec in decisions:
        w = IMPACT_WEIGHT.get(dec.impact, 1.4)
        credit = DECISION_STATUS_CREDIT.get(dec.status, 0.0)
        weighted_sum += credit * w
        weight_total += w
        if _is_decision_closed(dec.status):
            confirmed_or_closed += 1
        if dec.status == "Confirmed":
            confirmed_only += 1
        elif dec.status == "Rejected":
            rejected_only += 1

    score = _clamp_score((weighted_sum / weight_total) * 100.0) if weight_total else 0
    return ReadinessDimensionResult(
        key="decision_completeness",
        label="Decision Completeness",
        weight=DIMENSION_WEIGHTS["decision_completeness"],
        status="Assessed",
        score=score,
        summary=(
            f"{confirmed_or_closed}/{len(decisions)} tracked decisions resolved "
            f"({confirmed_only} confirmed, {rejected_only} excluded)."
        ),
    )


def _evaluate_dependency_resolution(
    dependencies: Sequence[DependencyEdge],
    contradictions: Sequence[Contradiction],
    requirements: Sequence[Requirement],
    decisions: Sequence[DecisionResolutionSummary],
) -> ReadinessDimensionResult:
    """Score Dependency Resolution (20%) across mapped dependency edges and conflicts."""
    if not dependencies and not contradictions:
        return ReadinessDimensionResult(
            key="dependency_resolution",
            label="Dependency Resolution",
            weight=DIMENSION_WEIGHTS["dependency_resolution"],
            status="Insufficiently Assessed",
            score=None,
            summary="No explicit dependencies or cross-scope conflicts detected to assess.",
        )

    rejected_req_ids = {
        req_id
        for dec in decisions
        if dec.status == "Rejected"
        for req_id in dec.linked_requirement_ids
    }
    confirmed_req_ids = {
        r.id for r in requirements if r.status == "CONFIRMED"
    } - rejected_req_ids
    closed_source_ids: Set[str] = set()
    for dec in decisions:
        if _is_decision_closed(dec.status):
            closed_source_ids.add(dec.id)
            if dec.linked_missing_decision_id:
                closed_source_ids.add(dec.linked_missing_decision_id)
            if dec.linked_contradiction_id:
                closed_source_ids.add(dec.linked_contradiction_id)
            closed_source_ids.update(dec.linked_requirement_ids)
    closed_source_ids.update(confirmed_req_ids)

    if dependencies:
        resolved_edges = sum(
            1
            for edge in dependencies
            if edge.source_id in closed_source_ids
        )
        edge_score = (resolved_edges / len(dependencies)) * 100.0
    else:
        resolved_edges = 0
        edge_score = 100.0

    unresolved_contradictions = [
        c for c in contradictions if c.id not in closed_source_ids
    ]
    penalty = min(40.0, len(unresolved_contradictions) * 20.0)
    score = _clamp_score(edge_score - penalty)
    return ReadinessDimensionResult(
        key="dependency_resolution",
        label="Dependency Resolution",
        weight=DIMENSION_WEIGHTS["dependency_resolution"],
        status="Assessed",
        score=score,
        summary=(
            f"{resolved_edges}/{len(dependencies)} dependency links resolved; "
            f"{len(unresolved_contradictions)} unresolved conflicts."
        ),
    )


def _evaluate_delivery_definition(
    checklist: Sequence[DeliverableChecklistItem],
    requirements: Sequence[Requirement],
    decisions: Sequence[DecisionResolutionSummary],
    brief: Optional[GeneratedBrief],
) -> ReadinessDimensionResult:
    """Score Delivery Definition (15%) using deliverables checklist, timeline/constraints, and acceptance criteria."""
    delivery_reqs = [
        r for r in requirements if r.category in {"deliverable", "deadline", "responsibility", "scope"}
    ]
    delivery_decisions = [
        d for d in decisions if d.category.lower() in {"timeline", "budget", "scope", "delivery"}
    ]
    if not checklist and not delivery_reqs and not delivery_decisions and brief is None:
        return ReadinessDimensionResult(
            key="delivery_definition",
            label="Delivery Definition",
            weight=DIMENSION_WEIGHTS["delivery_definition"],
            status="Insufficiently Assessed",
            score=None,
            summary="No deliverables checklist, timeline, or acceptance definition available.",
        )

    score_parts: List[float] = []
    if checklist:
        confirmed_items = sum(1 for item in checklist if item.confirmed)
        score_parts.append((confirmed_items / len(checklist)) * 100.0)

    rejected_req_ids = {
        req_id
        for dec in decisions
        if dec.status == "Rejected"
        for req_id in dec.linked_requirement_ids
    }
    if delivery_reqs:
        confirmed_delivery_reqs = sum(
            1
            for r in delivery_reqs
            if r.id not in rejected_req_ids
            and (
                r.status == "CONFIRMED"
                or any(
                    d.status == "Confirmed"
                    and bool(d.client_response.strip())
                    and r.id in d.linked_requirement_ids
                    for d in decisions
                )
            )
        )
        rejected_delivery_reqs = sum(
            1 for r in delivery_reqs if r.id in rejected_req_ids
        )
        active_delivery_count = len(delivery_reqs) - rejected_delivery_reqs
        if active_delivery_count > 0:
            score_parts.append((confirmed_delivery_reqs / active_delivery_count) * 100.0)
        else:
            score_parts.append(100.0)

    if delivery_decisions:
        avg_dec = sum(
            DECISION_STATUS_CREDIT.get(d.status, 0.0) * 100.0
            for d in delivery_decisions
        ) / len(delivery_decisions)
        score_parts.append(avg_dec)

    if brief is not None:
        # Check concrete confirmed deliverables and non-placeholder deadlines
        concrete_deliverables = [
            line for line in brief.confirmed_deliverables if "To be confirmed" not in line
        ]
        concrete_constraints = [
            line for line in brief.constraints_and_deadlines if "To be confirmed" not in line
        ]
        brief_signal = 0.0
        if concrete_deliverables:
            brief_signal += 50.0
        if concrete_constraints:
            brief_signal += 50.0
        score_parts.append(brief_signal)

    score = _clamp_score(sum(score_parts) / len(score_parts)) if score_parts else 0
    return ReadinessDimensionResult(
        key="delivery_definition",
        label="Delivery Definition",
        weight=DIMENSION_WEIGHTS["delivery_definition"],
        status="Assessed",
        score=score,
        summary=(
            f"{sum(1 for i in checklist if i.confirmed)}/{len(checklist)} deliverables confirmed; "
            f"{len(delivery_decisions)} delivery/timeline decisions tracked."
        ),
    )


def build_scope_risks(
    decisions: Sequence[DecisionResolutionSummary],
    contradictions: Sequence[Contradiction],
    requirements: Sequence[Requirement],
) -> List[ScopeRiskItem]:
    """Generate structured H/M/L scope risks deterministically linked to Decision Ledger IDs."""
    risks: List[ScopeRiskItem] = []

    decision_by_contradiction: Dict[str, DecisionResolutionSummary] = {
        d.linked_contradiction_id: d
        for d in decisions
        if d.linked_contradiction_id
    }
    decision_by_req: Dict[str, str] = {}
    for dec in decisions:
        for req_id in dec.linked_requirement_ids:
            decision_by_req.setdefault(req_id, dec.id)

    # 1. Decision-linked risks (1-to-1 isolation: resolving one NEVER closes unrelated risks)
    for dec in decisions:
        if dec.status in {"Confirmed", "Rejected"}:
            status = "RESOLVED"
            mitigation = (
                f"Resolved via client confirmation: {dec.client_response.strip()}"
                if dec.status == "Confirmed"
                else f"Excluded / rejected: {dec.decision_summary.strip() or 'Removed from scope'}"
            )
        elif dec.status == "Deferred":
            status = "OPEN" if dec.impact == "HIGH" else "MONITORING"
            mitigation = dec.decision_summary.strip() or "Deferred; impact still monitored."
        else:
            status = "OPEN"
            mitigation = f"Decision Ledger status is '{dec.status}'. Explicit client confirmation required."

        risks.append(
            ScopeRiskItem(
                id=f"RSK-DEC-{dec.id}",
                title=f"Decision Exposure: {dec.title}",
                description=(
                    dec.decision_summary.strip()
                    or f"Unconfirmed decision '{dec.title}' creates estimation and delivery uncertainty."
                ),
                severity=dec.impact,
                status=status,
                category=dec.category,
                linked_decision_id=dec.id,
                linked_requirement_ids=list(dec.linked_requirement_ids),
                linked_contradiction_id=dec.linked_contradiction_id,
                evidence_quote=dec.evidence_quote,
                mitigation_note=mitigation,
            )
        )

    # 2. Contradictions not already covered directly as a contradiction ledger entry
    covered_contradiction_ids = {
        r.linked_contradiction_id for r in risks if r.linked_contradiction_id
    }
    for con in contradictions:
        if con.id in covered_contradiction_ids:
            continue
        linked_dec = decision_by_contradiction.get(con.id)
        closed = bool(linked_dec and _is_decision_closed(linked_dec.status))
        risks.append(
            ScopeRiskItem(
                id=f"RSK-CON-{con.id}",
                title=f"Scope Conflict ({con.id})",
                description=con.description,
                severity="HIGH",
                status="RESOLVED" if closed else "OPEN",
                category="Contradiction",
                linked_decision_id=linked_dec.id if linked_dec else None,
                linked_requirement_ids=list(con.requirement_ids),
                linked_contradiction_id=con.id,
                evidence_quote=(
                    con.supporting_evidence[0].quote
                    if con.supporting_evidence
                    else ""
                ),
                mitigation_note=(
                    "Resolved via Decision Ledger confirmation."
                    if closed
                    else "Potential contradiction remains unconfirmed."
                ),
            )
        )

    # 3. Unverified / unclear HIGH or MEDIUM requirements not already resolved via decision ledger
    for req in requirements:
        linked_dec_id = decision_by_req.get(req.id)
        dec_resolved = any(
            d.id == linked_dec_id and _is_decision_closed(d.status)
            for d in decisions
        )
        if (req.status == "UNCLEAR" or not req.evidence_verified) and not dec_resolved:
            sev: RiskSeverity = (
                "HIGH"
                if (not req.evidence_verified or req.priority == "HIGH")
                else "MEDIUM"
            )
            risks.append(
                ScopeRiskItem(
                    id=f"RSK-REQ-{req.id}",
                    title=f"Requirement Ambiguity: {req.title}",
                    description=req.explanation or req.description,
                    severity=sev,
                    status="OPEN",
                    category="Scope",
                    linked_decision_id=linked_dec_id,
                    linked_requirement_ids=[req.id],
                    linked_contradiction_id=None,
                    evidence_quote=req.evidence_quote or "",
                    mitigation_note=(
                        "Requires verbatim evidence review or explicit clarification."
                    ),
                )
            )

    severity_rank = {"HIGH": 0, "MEDIUM": 1, "LOW": 2}
    status_rank = {"OPEN": 0, "MONITORING": 1, "RESOLVED": 2}
    risks.sort(key=lambda r: (status_rank[r.status], severity_rank[r.severity], r.id))
    return risks


def compute_readiness_assessment(
    requirements: Sequence[Requirement],
    vague_terms: Sequence[VagueTerm],
    contradictions: Sequence[Contradiction],
    dependencies: Sequence[DependencyEdge],
    checklist: Sequence[DeliverableChecklistItem],
    decisions: Sequence[DecisionResolutionSummary],
    brief: Optional[GeneratedBrief] = None,
) -> ReadinessAssessment:
    """Compute complete weighted readiness score, critical blocker caps, and linked risk items."""
    dimensions = [
        _evaluate_scope_clarity(requirements, vague_terms, contradictions, decisions),
        _evaluate_decision_completeness(decisions),
        _evaluate_dependency_resolution(dependencies, contradictions, requirements, decisions),
        _evaluate_delivery_definition(checklist, requirements, decisions, brief),
    ]

    assessed = [d for d in dimensions if d.status == "Assessed" and d.score is not None]
    insufficient_count = len(dimensions) - len(assessed)

    if not assessed:
        risks = build_scope_risks(decisions, contradictions, requirements)
        return ReadinessAssessment(
            overall_score=0,
            raw_score=0,
            classification="Not Ready",
            insufficiently_assessed=True,
            blocker_cap_applied=False,
            blocker_reasons=["All four scoping dimensions lack assessment data."],
            open_high_risks=sum(1 for r in risks if r.status == "OPEN" and r.severity == "HIGH"),
            open_medium_risks=sum(1 for r in risks if r.status == "OPEN" and r.severity == "MEDIUM"),
            open_low_risks=sum(1 for r in risks if r.status == "OPEN" and r.severity == "LOW"),
            unresolved_decisions_count=sum(1 for d in decisions if not _is_decision_closed(d.status)),
            confirmed_decisions_count=sum(1 for d in decisions if d.status == "Confirmed"),
            dimensions=dimensions,
            risks=risks,
        )

    total_weight = sum(d.weight for d in assessed)
    raw_score = _clamp_score(
        sum((d.score or 0) * d.weight for d in assessed) / total_weight
    )

    risks = build_scope_risks(decisions, contradictions, requirements)
    open_high = [r for r in risks if r.status == "OPEN" and r.severity == "HIGH"]
    open_medium = [r for r in risks if r.status == "OPEN" and r.severity == "MEDIUM"]
    open_low = [r for r in risks if r.status == "OPEN" and r.severity == "LOW"]
    unresolved_decisions = [d for d in decisions if not _is_decision_closed(d.status)]

    blocker_reasons: List[str] = []
    final_score = raw_score
    blocker_cap_applied = False

    if open_high:
        blocker_cap_applied = True
        top_blockers = ", ".join(r.id for r in open_high[:3])
        blocker_reasons.append(
            f"{len(open_high)} unresolved critical/high risk(s) ({top_blockers}) cap readiness below Estimation/Agreement."
        )
        final_score = min(final_score, 64)
    elif len(unresolved_decisions) > 0 or len(open_medium) > 0:
        if raw_score >= 85:
            blocker_cap_applied = True
            blocker_reasons.append(
                f"{len(unresolved_decisions)} unclosed decision(s) prevent 'Ready for Agreement' status."
            )
        final_score = min(final_score, 84)

    if insufficient_count >= 2:
        blocker_cap_applied = True
        blocker_reasons.append(
            f"{insufficient_count} dimension(s) are Insufficiently Assessed, capping agreement readiness."
        )
        final_score = min(final_score, 69)
    elif insufficient_count == 1 and final_score >= 85:
        blocker_cap_applied = True
        blocker_reasons.append(
            "1 dimension is Insufficiently Assessed, preventing 'Ready for Agreement'."
        )
        final_score = min(final_score, 84)

    classification = classify_readiness_score(final_score)

    return ReadinessAssessment(
        overall_score=final_score,
        raw_score=raw_score,
        classification=classification,
        insufficiently_assessed=False,
        blocker_cap_applied=blocker_cap_applied,
        blocker_reasons=blocker_reasons,
        open_high_risks=len(open_high),
        open_medium_risks=len(open_medium),
        open_low_risks=len(open_low),
        unresolved_decisions_count=len(unresolved_decisions),
        confirmed_decisions_count=sum(1 for d in decisions if d.status == "Confirmed"),
        dimensions=dimensions,
        risks=risks,
    )
