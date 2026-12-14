"""Deterministic project brief and deliverables checklist builder.

Assembles the working brief strictly from validated, human-reviewable data.
Never asks an LLM to freely rewrite scope or fabricate deadlines/quantities.
"""

from typing import Dict, List, Optional, Sequence
from app.schemas.analysis import (
    AnalysisCounts,
    ClarificationQuestion,
    DecisionResolutionSummary,
    DeliverableChecklistItem,
    GeneratedBrief,
    MissingDecision,
    Requirement,
)


def compute_counts(
    requirements: Sequence[Requirement],
    missing_decisions: Sequence[MissingDecision],
    contradictions_count: int = 0,
    decision_resolutions: Sequence[DecisionResolutionSummary] = (),
) -> AnalysisCounts:
    """Compute real counts from validated requirements, decisions, and contradictions."""
    confirmed = sum(1 for r in requirements if r.status == "CONFIRMED")
    unclear = sum(1 for r in requirements if r.status == "UNCLEAR")

    resolved_missing_ids = {
        d.linked_missing_decision_id
        for d in decision_resolutions
        if d.linked_missing_decision_id and d.status in {"Confirmed", "Rejected"}
    }
    unresolved_missing = sum(
        1 for m in missing_decisions if m.id not in resolved_missing_ids
    )

    resolved_contradiction_ids = {
        d.linked_contradiction_id
        for d in decision_resolutions
        if d.linked_contradiction_id and d.status in {"Confirmed", "Rejected"}
    }
    effective_contradictions = max(
        0, contradictions_count - len(resolved_contradiction_ids)
    )

    return AnalysisCounts(
        confirmed_requirements=confirmed,
        unclear_requirements=unclear,
        missing_decisions=unresolved_missing,
        potential_contradictions=effective_contradictions,
    )


def build_deliverables_checklist(
    requirements: Sequence[Requirement],
    missing_decisions: Sequence[MissingDecision],
    decision_resolutions: Sequence[DecisionResolutionSummary] = (),
) -> List[DeliverableChecklistItem]:
    """Generate structured deliverables checklist using confirmed scope first and marking unresolved items clearly."""
    items: List[DeliverableChecklistItem] = []
    counter = 1
    resolution_by_missing_id = {
        d.linked_missing_decision_id: d
        for d in decision_resolutions
        if d.linked_missing_decision_id
    }
    rejected_req_ids = {
        req_id
        for d in decision_resolutions
        if d.status == "Rejected"
        for req_id in d.linked_requirement_ids
    }

    # Confirmed deliverables & functional/design commitments (excluding rejected scope)
    for req in requirements:
        if req.id in rejected_req_ids:
            continue
        if req.status == "CONFIRMED" and req.category in {
            "deliverable",
            "functional",
            "design",
            "technical",
            "scope",
        }:
            items.append(
                DeliverableChecklistItem(
                    id=f"DEL-{counter:03d}",
                    title=req.title,
                    confirmed=True,
                    status_label="Confirmed",
                    source_requirement_id=req.id,
                    completed=False,
                )
            )
            counter += 1

    # Unclear items that affect deliverables are included explicitly as To be confirmed (unless rejected)
    for req in requirements:
        if req.id in rejected_req_ids:
            continue
        if req.status == "UNCLEAR" and req.category in {
            "deliverable",
            "functional",
            "design",
            "technical",
            "scope",
        }:
            items.append(
                DeliverableChecklistItem(
                    id=f"DEL-{counter:03d}",
                    title=f"{req.title} (To be confirmed)",
                    confirmed=False,
                    status_label="To be confirmed",
                    source_requirement_id=req.id,
                    completed=False,
                )
            )
            counter += 1

    # Missing deliverable-level decisions marked To be confirmed (or Confirmed via Decision Ledger)
    for dec in missing_decisions:
        if dec.category in {"deliverable", "scope"}:
            res = resolution_by_missing_id.get(dec.id)
            if res and res.status == "Rejected":
                continue
            if res and res.status == "Confirmed" and res.client_response.strip():
                items.append(
                    DeliverableChecklistItem(
                        id=f"DEL-{counter:03d}",
                        title=f"{dec.title}: {res.client_response.strip()}",
                        confirmed=True,
                        status_label="Confirmed",
                        source_requirement_id=None,
                        completed=False,
                    )
                )
            else:
                items.append(
                    DeliverableChecklistItem(
                        id=f"DEL-{counter:03d}",
                        title=f"{dec.title} (To be confirmed)",
                        confirmed=False,
                        status_label="To be confirmed",
                        source_requirement_id=None,
                        completed=False,
                    )
                )
            counter += 1

    return items


def build_deterministic_brief(
    project_type: str,
    project_summary: str,
    requirements: Sequence[Requirement],
    missing_decisions: Sequence[MissingDecision],
    clarification_questions: Sequence[ClarificationQuestion],
    confirmed_client_answers: Optional[Dict[str, str]] = None,
    draft_acceptance_criteria_suggestions: Sequence[str] = (),
    optional_ai_suggestions: Sequence[str] = (),
    decision_resolutions: Sequence[DecisionResolutionSummary] = (),
) -> GeneratedBrief:
    """Assemble an editable, evidence-grounded project brief from validated data."""
    answers = confirmed_client_answers or {}
    rejected_req_ids = {
        req_id
        for d in decision_resolutions
        if d.status == "Rejected"
        for req_id in d.linked_requirement_ids
    }

    confirmed_reqs = [
        r
        for r in requirements
        if r.status == "CONFIRMED" and r.id not in rejected_req_ids
    ]
    unclear_reqs = [
        r
        for r in requirements
        if r.status == "UNCLEAR" and r.id not in rejected_req_ids
    ]

    objectives = [
        f"{r.title}: {r.description}"
        for r in confirmed_reqs
        if r.category == "objective"
    ]
    if not objectives:
        objectives = [
            f"Deliver scoped {project_type.lower()} aligned with confirmed client requirements (objectives to be confirmed where unstated)."
        ]

    confirmed_requirement_lines = [
        f"[{r.id}] {r.title} — {r.description}" for r in confirmed_reqs
    ]

    confirmed_deliverables = [
        f"[{r.id}] {r.title}: {r.description}"
        for r in confirmed_reqs
        if r.category in {"deliverable", "scope"}
    ]
    if not confirmed_deliverables:
        confirmed_deliverables = ["Deliverables list: To be confirmed"]

    functional_features = [
        f"[{r.id}] {r.title}: {r.description}"
        for r in confirmed_reqs
        if r.category == "functional"
    ]
    for r in unclear_reqs:
        if r.category == "functional":
            functional_features.append(
                f"[{r.id}] {r.title} — To be confirmed ({r.explanation})"
            )
    if not functional_features:
        functional_features = ["Functional feature set: To be confirmed"]

    constraints_and_deadlines: List[str] = []
    for r in confirmed_reqs:
        if r.category in {"deadline", "quantitative", "technical", "quality", "design"}:
            constraints_and_deadlines.append(f"[{r.id}] {r.title}: {r.description}")
    for r in unclear_reqs:
        if r.category in {"deadline", "quantitative", "technical", "quality", "design"}:
            if (r.evidence_source == "client_feedback" or r.feedback_provenance is not None) and r.description.strip():
                constraints_and_deadlines.append(
                    f"[{r.id}] {r.title}: To be confirmed — {r.description.strip()}"
                )
            else:
                constraints_and_deadlines.append(
                    f"[{r.id}] {r.title}: To be confirmed — '{r.evidence_quote or 'unstated'}'"
                )
    if not any(r.category == "deadline" for r in requirements):
        constraints_and_deadlines.append("Target deadline: To be confirmed")
    if not constraints_and_deadlines:
        constraints_and_deadlines = ["Constraints & deadlines: To be confirmed"]

    responsibilities = [
        f"[{r.id}] {r.title}: {r.description}"
        for r in confirmed_reqs
        if r.category == "responsibility"
    ]
    for r in unclear_reqs:
        if r.category == "responsibility":
            responsibilities.append(f"[{r.id}] {r.title}: To be confirmed")
    if not responsibilities:
        responsibilities = [
            "Client & developer responsibilities (content, assets, hosting): To be confirmed"
        ]

    # Map confirmed client clarification responses & Decision Ledger records cleanly with provenance!
    answered_question_ids = {qid for qid, ans in answers.items() if ans.strip()}
    confirmed_clarification_notes: List[str] = []
    for q in clarification_questions:
        if q.id in answered_question_ids:
            confirmed_clarification_notes.append(
                f"[Confirmed via {q.id}] {q.question} -> Client response: {answers[q.id].strip()}"
            )

    resolution_by_missing_id = {
        d.linked_missing_decision_id: d
        for d in decision_resolutions
        if d.linked_missing_decision_id
    }
    captured_question_ids = set(answered_question_ids)
    confirmed_ledger_notes: List[str] = []
    deferred_or_excluded_notes: List[str] = []
    resolved_requirement_ids: set[str] = set()

    for dec_res in decision_resolutions:
        if dec_res.status == "Confirmed" and dec_res.client_response.strip():
            resolved_requirement_ids.update(dec_res.linked_requirement_ids)
            if dec_res.linked_question_id and dec_res.linked_question_id in captured_question_ids:
                continue
            confirmed_ledger_notes.append(
                f"[Confirmed Decision {dec_res.id}] {dec_res.title} -> Client response: {dec_res.client_response.strip()}"
            )
        elif dec_res.status == "Deferred":
            note = dec_res.decision_summary.strip() or dec_res.client_response.strip() or "Deferred for later phase"
            deferred_or_excluded_notes.append(
                f"[Deferred Decision {dec_res.id}] {dec_res.title} — {note}"
            )
        elif dec_res.status == "Rejected":
            resolved_requirement_ids.update(dec_res.linked_requirement_ids)
            note = dec_res.decision_summary.strip() or dec_res.client_response.strip() or "Excluded by decision review"
            deferred_or_excluded_notes.append(
                f"[Rejected / Excluded {dec_res.id}] {dec_res.title} — {note}"
            )

    outstanding_decisions: List[str] = []
    for r in unclear_reqs:
        if r.id in resolved_requirement_ids:
            continue
        detail = (
            r.description.strip()
            if (r.evidence_source == "client_feedback" or r.feedback_provenance is not None)
            and r.description.strip()
            else r.explanation
        )
        outstanding_decisions.append(
            f"[{r.id} - UNCLEAR] {r.title}: To be confirmed ({detail})"
        )
    for d_res in decision_resolutions:
        if d_res.status in {"Confirmed", "Rejected", "Deferred"}:
            continue
        summary = d_res.decision_summary.strip()
        if not summary:
            continue
        line = f"[{d_res.id} - {d_res.status}] {d_res.title}: {summary} (Pending client confirmation)"
        if line not in outstanding_decisions:
            outstanding_decisions.append(line)
        if (
            d_res.category.strip().lower() == "content"
            or "content" in d_res.title.lower()
            or "responsibility" in d_res.title.lower()
        ):
            resp_line = f"[{d_res.id} - Pending Client Confirmation] {d_res.title}: {summary}"
            if responsibilities == [
                "Client & developer responsibilities (content, assets, hosting): To be confirmed"
            ]:
                responsibilities = [resp_line]
            elif resp_line not in responsibilities:
                responsibilities.append(resp_line)
    for dec in missing_decisions:
        # Check if a linked clarification question or Decision Ledger item has resolved this item
        linked_confirmed = any(
            q.related_decision_id == dec.id and q.id in answered_question_ids
            for q in clarification_questions
        )
        ledger_res = resolution_by_missing_id.get(dec.id)
        if linked_confirmed or (ledger_res and ledger_res.status in {"Confirmed", "Rejected"}):
            continue
        if ledger_res and ledger_res.status == "Deferred":
            note = ledger_res.decision_summary.strip() or "Deferred"
            outstanding_decisions.append(
                f"[{dec.id} - DEFERRED] {dec.title}: Deferred — {note}"
            )
            continue
        outstanding_decisions.append(
            f"[{dec.id} - {dec.priority}] {dec.title}: To be confirmed ({dec.reason})"
        )

    if confirmed_clarification_notes:
        confirmed_requirement_lines.extend(confirmed_clarification_notes)
    if confirmed_ledger_notes:
        confirmed_requirement_lines.extend(confirmed_ledger_notes)

    if not confirmed_requirement_lines:
        confirmed_requirement_lines = [
            "No fully verified requirements confirmed yet — review unclear items below."
        ]

    if not outstanding_decisions:
        outstanding_decisions = ["No unresolved decisions remaining."]

    draft_prefix = "[Draft AI Suggestion — Requires Client Review]"
    draft_criteria = [
        item.strip()
        if item.strip().startswith(draft_prefix)
        else f"{draft_prefix} {item.strip()}"
        for item in draft_acceptance_criteria_suggestions
        if item.strip()
    ]
    if not draft_criteria:
        draft_criteria = [
            "[Draft AI Suggestion — Requires Client Review] Acceptance criteria to be defined jointly once outstanding decisions are confirmed."
        ]

    ai_suggestions = [
        item.strip() for item in optional_ai_suggestions if item.strip()
    ]

    traceability_notes = []
    for r in requirements:
        if r.evidence_source == "client_feedback" and r.feedback_provenance is not None:
            prov = r.feedback_provenance
            traceability_notes.append(
                f'{r.id} ({r.status}): [Client Feedback {prov.proposal_id} / {prov.source_response_id} #{prov.source_snapshot_hash[:8]}] "{prov.verbatim_quote}"'
            )
        elif r.evidence_verified and r.evidence_quote:
            traceability_notes.append(f'{r.id} ({r.status}): "{r.evidence_quote}"')
        else:
            traceability_notes.append(
                f"{r.id} ({r.status}): No verified verbatim quote"
            )
    if deferred_or_excluded_notes:
        traceability_notes.extend(deferred_or_excluded_notes)

    return GeneratedBrief(
        project_overview=project_summary.strip(),
        project_objectives=objectives,
        confirmed_requirements=confirmed_requirement_lines,
        confirmed_deliverables=confirmed_deliverables,
        functional_features=functional_features,
        constraints_and_deadlines=constraints_and_deadlines,
        responsibilities=responsibilities,
        outstanding_decisions=outstanding_decisions,
        draft_acceptance_criteria_suggestions=draft_criteria,
        optional_ai_suggestions=ai_suggestions,
        traceability_notes=traceability_notes,
    )
