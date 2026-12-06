"""Deterministic project brief and deliverables checklist builder.

Assembles the working brief strictly from validated, human-reviewable data.
Never asks an LLM to freely rewrite scope or fabricate deadlines/quantities.
"""

from typing import Dict, List, Sequence
from app.schemas.analysis import (
    AnalysisCounts,
    ClarificationQuestion,
    DeliverableChecklistItem,
    GeneratedBrief,
    MissingDecision,
    Requirement,
)


def compute_counts(
    requirements: Sequence[Requirement],
    missing_decisions: Sequence[MissingDecision],
    contradictions_count: int = 0,
) -> AnalysisCounts:
    """Compute real counts from validated requirements, decisions, and contradictions."""
    confirmed = sum(1 for r in requirements if r.status == "CONFIRMED")
    unclear = sum(1 for r in requirements if r.status == "UNCLEAR")
    return AnalysisCounts(
        confirmed_requirements=confirmed,
        unclear_requirements=unclear,
        missing_decisions=len(missing_decisions),
        potential_contradictions=contradictions_count,
    )


def build_deliverables_checklist(
    requirements: Sequence[Requirement],
    missing_decisions: Sequence[MissingDecision],
) -> List[DeliverableChecklistItem]:
    """Generate structured deliverables checklist using confirmed scope first and marking unresolved items clearly."""
    items: List[DeliverableChecklistItem] = []
    counter = 1

    # Confirmed deliverables & functional/design commitments
    for req in requirements:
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

    # Unclear items that affect deliverables are included explicitly as To be confirmed
    for req in requirements:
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

    # Missing deliverable-level decisions marked To be confirmed
    for dec in missing_decisions:
        if dec.category in {"deliverable", "scope"}:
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
    confirmed_client_answers: Dict[str, str] | None = None,
    draft_acceptance_criteria_suggestions: Sequence[str] = (),
    optional_ai_suggestions: Sequence[str] = (),
) -> GeneratedBrief:
    """Assemble an editable, evidence-grounded project brief from validated data."""
    answers = confirmed_client_answers or {}

    confirmed_reqs = [r for r in requirements if r.status == "CONFIRMED"]
    unclear_reqs = [r for r in requirements if r.status == "UNCLEAR"]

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
    if not confirmed_requirement_lines:
        confirmed_requirement_lines = [
            "No fully verified requirements confirmed yet — review unclear items below."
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

    # Map confirmed client clarification responses cleanly with provenance!
    answered_question_ids = {qid for qid, ans in answers.items() if ans.strip()}
    confirmed_clarification_notes: List[str] = []
    for q in clarification_questions:
        if q.id in answered_question_ids:
            confirmed_clarification_notes.append(
                f"[Confirmed via {q.id}] {q.question} -> Client response: {answers[q.id].strip()}"
            )

    outstanding_decisions: List[str] = []
    for r in unclear_reqs:
        outstanding_decisions.append(
            f"[{r.id} - UNCLEAR] {r.title}: To be confirmed ({r.explanation})"
        )
    for dec in missing_decisions:
        # Check if a linked clarification question has been explicitly confirmed by client
        linked_confirmed = any(
            q.related_decision_id == dec.id and q.id in answered_question_ids
            for q in clarification_questions
        )
        if not linked_confirmed:
            outstanding_decisions.append(
                f"[{dec.id} - {dec.priority}] {dec.title}: To be confirmed ({dec.reason})"
            )

    if confirmed_clarification_notes:
        confirmed_requirement_lines.extend(confirmed_clarification_notes)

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

    traceability_notes = [
        f"{r.id} ({r.status}): \"{r.evidence_quote}\""
        if r.evidence_verified and r.evidence_quote
        else f"{r.id} ({r.status}): No verified verbatim quote"
        for r in requirements
    ]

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
