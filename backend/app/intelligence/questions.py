"""Clarification question generator tied strictly to unresolved decisions and conflicts."""

from typing import Dict, List, Sequence
from app.intelligence.prioritisation import PRIORITY_RANK
from app.schemas.analysis import (
    ClarificationQuestion,
    Contradiction,
    MissingDecision,
    PriorityLevel,
    Requirement,
)


SUGGESTED_OPTIONS_BY_TOPIC: Dict[str, List[str]] = {
    "payment gateway": [
        "Stripe (cards, Apple Pay, Google Pay)",
        "PayPal / Braintree",
        "Razorpay (India / UPI / cards)",
        "Another provider (please specify)",
    ],
    "payment": [
        "Stripe (cards & digital wallets)",
        "PayPal",
        "Razorpay",
        "Multiple gateways needed",
    ],
    "deadline": [
        "Fixed hard launch date (specify exact date)",
        "Target MVP launch within 4-6 weeks",
        "Flexible schedule pending scope review",
    ],
    "modern": [
        "Minimalist editorial layout with light palette",
        "Bold product-focused SaaS aesthetic",
        "Client will share 2-3 reference websites",
    ],
    "hosting": [
        "Managed static/SSR hosting (Vercel or Netlify)",
        "Client's existing cloud account (AWS / GCP / Azure)",
        "Developer to recommend and configure hosting",
    ],
    "authentication": [
        "Guest checkout only (no user accounts)",
        "Optional customer accounts + guest checkout",
        "Required accounts before checkout",
    ],
    "platforms": [
        "iOS and Android (cross-platform)",
        "iOS only for Phase 1",
        "Android only for Phase 1",
    ],
    "content": [
        "Client will supply all final copy and images",
        "Client supplies rough notes; developer handles layout/placeholders",
        "Copywriting or asset sourcing needed in scope",
    ],
}


def _match_suggested_options(text: str) -> List[str]:
    lower = text.lower()
    for keyword, options in SUGGESTED_OPTIONS_BY_TOPIC.items():
        if keyword in lower:
            return list(options)
    return []


def generate_clarification_questions(
    requirements: Sequence[Requirement],
    missing_decisions: Sequence[MissingDecision],
    contradictions: Sequence[Contradiction],
) -> List[ClarificationQuestion]:
    """Build prioritised, non-generic clarification questions for client review."""
    questions: List[ClarificationQuestion] = []
    seen_texts: set[str] = set()

    def _add_question(
        question: str,
        reason: str,
        priority: PriorityLevel,
        related_decision_id: str | None,
        related_req_ids: List[str],
        options: List[str],
    ) -> None:
        normalized = question.strip().lower()
        if not normalized or normalized in seen_texts:
            return
        seen_texts.add(normalized)
        questions.append(
            ClarificationQuestion(
                id=f"CLQ-{len(questions) + 1:03d}",
                question=question.strip(),
                reason=reason.strip(),
                priority=priority,
                related_decision_id=related_decision_id,
                related_requirement_ids=related_req_ids,
                suggested_options=options,
            )
        )

    # 1. Potential contradictions take highest urgency so scope conflicts are resolved first.
    for con in contradictions:
        _add_question(
            question=con.suggested_resolution_question,
            reason=f"Resolves potential contradiction ({con.id}): {con.description}",
            priority="HIGH",
            related_decision_id=None,
            related_req_ids=list(con.requirement_ids),
            options=[],
        )

    # 2. Missing decisions mapped directly from domain gap analysis.
    for dec in missing_decisions:
        options = _match_suggested_options(f"{dec.title} {dec.suggested_question}")
        _add_question(
            question=dec.suggested_question,
            reason=f"{dec.reason} {dec.priority_reason}",
            priority=dec.priority,
            related_decision_id=dec.id,
            related_req_ids=list(dec.related_requirement_ids),
            options=options,
        )

    # 3. Unclear requirements that are not already covered by a missing decision question.
    covered_req_ids = {
        rid
        for dec in missing_decisions
        for rid in dec.related_requirement_ids
    }
    for req in requirements:
        if req.status != "UNCLEAR":
            continue
        if req.id in covered_req_ids:
            continue

        priority: PriorityLevel = req.priority or "MEDIUM"
        quote_ref = f" ('{req.evidence_quote}')" if req.evidence_quote else ""
        if req.category == "deadline":
            q_text = f"You mentioned '{req.evidence_quote or req.title}' for the timeline. What is the exact target calendar date or launch window?"
        elif req.category == "design":
            q_text = f"Regarding '{req.title}'{quote_ref}, could you share 2-3 visual references or specific design criteria?"
        elif not req.evidence_verified and req.verification_note:
            q_text = f"Could you confirm whether '{req.title}' is an explicit requirement and clarify its exact scope?"
        else:
            q_text = f"Could you clarify the exact scope and measurable expectations for '{req.title}'{quote_ref}?"

        options = _match_suggested_options(f"{req.title} {req.description} {req.evidence_quote or ''}")
        _add_question(
            question=q_text,
            reason=req.explanation,
            priority=priority,
            related_decision_id=None,
            related_req_ids=[req.id],
            options=options,
        )

    # Sort cleanly by HIGH -> MEDIUM -> LOW while keeping stable relative ordering.
    questions.sort(key=lambda item: PRIORITY_RANK[item.priority])
    return [
        item.model_copy(update={"id": f"CLQ-{idx:03d}"})
        for idx, item in enumerate(questions, start=1)
    ]
