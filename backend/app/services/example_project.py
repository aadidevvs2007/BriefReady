"""Deterministic Example Project builder using zero Gemini calls.

Creates a clearly labelled illustrative project populated with requirements,
verifiable evidence quotations, Decision Ledger entries across multiple states,
risks/dependencies, readiness assessment, editable brief, and deliverables checklist.
"""

from __future__ import annotations

from datetime import datetime, timezone
import uuid

from app.intelligence.extraction import (
    LLMExtractedRequirement,
    LLMExtractionOutput,
    LLMVagueTermSignal,
)
from app.intelligence.readiness import compute_readiness_assessment
from app.schemas.analysis import (
    DecisionResolutionSummary,
    DeliverableChecklistItem,
)
from app.schemas.projects import PersistedProjectStatePayload
from app.services.analyzer import assemble_analysis_response


def build_example_project_state() -> PersistedProjectStatePayload:
    """Build a validated deterministic illustrative Example Project without Gemini."""
    now_iso = datetime.now(timezone.utc).isoformat()
    project_id = f"ex_{uuid.uuid4().hex[:12]}"

    request_text = (
        "[Illustrative Example Project] Build a web booking portal for a boutique "
        "physiotherapy clinic with online appointment scheduling, Stripe deposit payments, "
        "and mobile browser support. Our clinic team will provide staff photos and service "
        "descriptions by May 10. Make the design clean and launch ASAP before summer."
    )

    extraction = LLMExtractionOutput(
        project_type="software_platform",
        project_type_label="Web Booking Portal (Illustrative Example)",
        project_summary=(
            "Illustrative example project demonstrating verified requirements, multi-state "
            "Decision Ledger governance, readiness scoring, and checklist preservation."
        ),
        requirements=[
            LLMExtractedRequirement(
                id="REQ-001",
                title="Online Appointment Scheduling",
                description="Patients can view availability and book clinic appointments online.",
                category="functional",
                classification_candidate="CONFIRMED",
                evidence_quote="online appointment scheduling",
                explanation="Explicitly requested in the illustrative clinic message.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-002",
                title="Stripe Deposit Payments",
                description="Collect booking deposits via Stripe during online scheduling.",
                category="functional",
                classification_candidate="CONFIRMED",
                evidence_quote="Stripe deposit payments",
                explanation="Specific payment provider and purpose are stated verbatim.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-003",
                title="Responsive Mobile Browser Support",
                description="Booking portal must operate smoothly on mobile browsers.",
                category="quality",
                classification_candidate="CONFIRMED",
                evidence_quote="mobile browser support",
                explanation="Explicitly confirmed platform expectation.",
                priority="MEDIUM",
            ),
            LLMExtractedRequirement(
                id="REQ-004",
                title="Clinic Content Supply Ownership",
                description="Clinic provides staff photos and service copy by May 10.",
                category="responsibility",
                classification_candidate="CONFIRMED",
                evidence_quote="clinic team will provide staff photos and service descriptions by May 10",
                explanation="Clear client responsibility with explicit handoff date.",
                priority="MEDIUM",
            ),
            LLMExtractedRequirement(
                id="REQ-005",
                title="Clean Visual Design Direction",
                description="Visual aesthetic described only as clean without brand kit references.",
                category="design",
                classification_candidate="UNCLEAR",
                evidence_quote="design clean",
                explanation="Subjective style phrasing lacks colour/brand references.",
                priority="LOW",
            ),
            LLMExtractedRequirement(
                id="REQ-006",
                title="Urgent Summer Launch Target",
                description="Launch requested 'ASAP before summer' without an exact calendar date.",
                category="deadline",
                classification_candidate="UNCLEAR",
                evidence_quote="launch ASAP before summer",
                explanation="Relative urgency phrase requires an explicit target launch date.",
                priority="HIGH",
            ),
        ],
        vague_term_signals=[
            LLMVagueTermSignal(
                term="design clean",
                evidence_quote="design clean",
                needs_clarification=True,
                reason="Subjective visual direction without style references.",
                suggested_clarification="Could you share brand colours or two reference websites?",
            ),
            LLMVagueTermSignal(
                term="launch ASAP before summer",
                evidence_quote="launch ASAP before summer",
                needs_clarification=True,
                reason="No concrete calendar launch date or milestone specified.",
                suggested_clarification="What exact launch date does the clinic need for summer opening?",
            ),
        ],
        contradiction_candidates=[],
        draft_acceptance_criteria_suggestions=[
            "[Draft AI Suggestion — Requires Client Review] Patients complete test appointment deposit in Stripe sandbox on mobile Safari/Chrome.",
        ],
        optional_ai_suggestions=[
            "Confirm cancellation/refund window rules before finalising Stripe checkout.",
        ],
    )

    analysis = assemble_analysis_response(
        analysis_id=project_id,
        mode="sample_demo",
        model_used=None,
        original_request=request_text,
        optional_project_type="software_platform",
        extraction=extraction,
        usage_metadata=None,
        extra_warnings=[
            "Illustrative Example Project: Pre-populated deterministic fixture data (zero Gemini API calls).",
        ],
    )

    ledger = [
        {
            "id": "DEC-001",
            "projectId": project_id,
            "title": "Stripe Deposit Amount & Refund Window",
            "category": "Payments",
            "impact": "HIGH",
            "status": "Confirmed",
            "whyItMatters": "Checkout logic and booking terms depend on exact deposit amount and cancellation policy.",
            "evidenceQuote": "Stripe deposit payments",
            "evidenceVerified": True,
            "linkedRequirementIds": ["REQ-002"],
            "linkedQuestionId": "CLQ-001",
            "linkedMissingDecisionId": None,
            "linkedContradictionId": None,
            "clarificationQuestion": "What deposit amount and cancellation window apply to Stripe bookings?",
            "clientResponse": "Confirmed: $25 booking deposit with free reschedule up to 24 hours prior.",
            "decisionSummary": "$25 deposit; 24-hour reschedule rule agreed.",
            "owner": "Clinic Practice Manager",
            "notes": "Verified example human confirmation.",
            "aiSuggestedOptions": ["$25 flat deposit", "50% service fee deposit"],
            "createdAt": now_iso,
            "updatedAt": now_iso,
            "confirmedAt": now_iso,
            "history": [
                {
                    "id": "evt_ex_01",
                    "timestamp": now_iso,
                    "actor": "system",
                    "action": "Created from example fixture",
                    "fromStatus": None,
                    "toStatus": "Unresolved",
                    "note": "Initialised illustrative example decision.",
                },
                {
                    "id": "evt_ex_02",
                    "timestamp": now_iso,
                    "actor": "client_confirmation",
                    "action": "Confirmed by client",
                    "fromStatus": "Awaiting Client",
                    "toStatus": "Confirmed",
                    "note": "Confirmed: $25 booking deposit with free reschedule up to 24 hours prior.",
                },
            ],
        },
        {
            "id": "DEC-002",
            "projectId": project_id,
            "title": "Exact Summer Launch Date",
            "category": "Timeline",
            "impact": "HIGH",
            "status": "Awaiting Client",
            "whyItMatters": "'ASAP before summer' creates delivery risk unless a hard date is agreed.",
            "evidenceQuote": "launch ASAP before summer",
            "evidenceVerified": True,
            "linkedRequirementIds": ["REQ-006"],
            "linkedQuestionId": "CLQ-002",
            "linkedMissingDecisionId": None,
            "linkedContradictionId": None,
            "clarificationQuestion": "Which exact target launch date should we schedule?",
            "clientResponse": "",
            "decisionSummary": "Prompt sent to clinic lead; awaiting confirmation.",
            "owner": "Project Lead",
            "notes": "Follow up before sprint planning.",
            "aiSuggestedOptions": ["June 1, 2026 soft launch", "June 15, 2026 full launch"],
            "createdAt": now_iso,
            "updatedAt": now_iso,
            "confirmedAt": None,
            "history": [
                {
                    "id": "evt_ex_03",
                    "timestamp": now_iso,
                    "actor": "user",
                    "action": "Status changed: Question Prepared -> Awaiting Client",
                    "fromStatus": "Question Prepared",
                    "toStatus": "Awaiting Client",
                    "note": "Waiting on clinic owner launch date confirmation.",
                },
            ],
        },
        {
            "id": "DEC-003",
            "projectId": project_id,
            "title": "SMS Appointment Reminders (Phase 2 Consideration)",
            "category": "Scope",
            "impact": "LOW",
            "status": "Deferred",
            "whyItMatters": "SMS reminders add Twilio cost and compliance scope.",
            "evidenceQuote": "",
            "evidenceVerified": False,
            "linkedRequirementIds": ["REQ-001"],
            "linkedQuestionId": None,
            "linkedMissingDecisionId": None,
            "linkedContradictionId": None,
            "clarificationQuestion": "Include SMS reminders in MVP or defer to Phase 2?",
            "clientResponse": "Deferred to Phase 2 after email reminders launch.",
            "decisionSummary": "Deferred to Phase 2; email notifications only in Phase 1.",
            "owner": "Clinic Practice Manager",
            "notes": "Revisit post-launch.",
            "aiSuggestedOptions": ["Email only in Phase 1", "Add SMS reminders in MVP"],
            "createdAt": now_iso,
            "updatedAt": now_iso,
            "confirmedAt": None,
            "history": [],
        },
        {
            "id": "DEC-004",
            "projectId": project_id,
            "title": "Visual Brand References",
            "category": "Scope",
            "impact": "MEDIUM",
            "status": "Unresolved",
            "whyItMatters": "'Clean design' needs concrete typography and colour guidance.",
            "evidenceQuote": "design clean",
            "evidenceVerified": True,
            "linkedRequirementIds": ["REQ-005"],
            "linkedQuestionId": None,
            "linkedMissingDecisionId": None,
            "linkedContradictionId": None,
            "clarificationQuestion": "Please provide brand guidelines or 2 visual reference sites.",
            "clientResponse": "",
            "decisionSummary": "Awaiting design reference review.",
            "owner": "",
            "notes": "",
            "aiSuggestedOptions": ["Minimal healthcare light theme", "Match existing clinic brochure"],
            "createdAt": now_iso,
            "updatedAt": now_iso,
            "confirmedAt": None,
            "history": [],
        },
    ]

    # Ensure readiness assessment validates cleanly
    res_summaries = [
        DecisionResolutionSummary(
            id=d["id"],
            title=d["title"],
            status=d["status"],
            client_response=d["clientResponse"],
            decision_summary=d["decisionSummary"],
            category=d["category"],
            impact=d["impact"],
            linked_requirement_ids=d["linkedRequirementIds"],
        )
        for d in ledger
    ]
    compute_readiness_assessment(
        requirements=analysis.requirements,
        vague_terms=analysis.vague_terms,
        contradictions=analysis.contradictions,
        dependencies=analysis.dependencies,
        checklist=analysis.deliverables_checklist,
        decisions=res_summaries,
        brief=analysis.generated_brief,
    )

    checklist_with_progress = [
        DeliverableChecklistItem(
            id=item.id,
            title=item.title,
            confirmed=item.confirmed,
            status_label=item.status_label,
            source_requirement_id=item.source_requirement_id,
            completed=(idx == 0),
        )
        for idx, item in enumerate(analysis.deliverables_checklist)
    ]
    checklist_with_progress.append(
        DeliverableChecklistItem(
            id="DEL-CUSTOM-EXAMPLE1",
            title="Verify Stripe sandbox deposit test receipt",
            confirmed=True,
            status_label="User-added",
            source_requirement_id=None,
            completed=False,
        )
    )

    return PersistedProjectStatePayload(
        version=1,
        analysis=analysis,
        clarificationResponses={},
        decisionLedger=ledger,
        editableBrief=analysis.generated_brief,
        checklist=checklist_with_progress,
        editedBriefFields={},
        removedChecklistIds=[],
        briefMergeConflicts=[],
        updatedAt=now_iso,
    )
