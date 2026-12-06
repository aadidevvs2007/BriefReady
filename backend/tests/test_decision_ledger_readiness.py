"""Tests for Decision Ledger confirmation rules, BriefRebuild integration, and Readiness engine."""

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.intelligence.brief_builder import (
    build_deliverables_checklist,
    build_deterministic_brief,
    compute_counts,
)
from app.intelligence.readiness import (
    classify_readiness_score,
    compute_readiness_assessment,
    round_readiness_score,
)
from app.main import app
from app.schemas.analysis import (
    ClarificationQuestion,
    Contradiction,
    ContradictionEvidence,
    DecisionResolutionSummary,
    DeliverableChecklistItem,
    DependencyEdge,
    EvidenceMatch,
    MissingDecision,
    Requirement,
    VagueTerm,
)

client = TestClient(app)


def _sample_requirements():
    return [
        Requirement(
            id="REQ-001",
            title="E-Commerce Storefront",
            description="Build an e-commerce store.",
            category="deliverable",
            status="CONFIRMED",
            proposed_status="CONFIRMED",
            evidence_quote="e-commerce store",
            evidence_matches=[
                EvidenceMatch(start=0, end=16, matched_text="e-commerce store")
            ],
            evidence_verified=True,
            explanation="Explicit deliverable.",
            priority="HIGH",
        ),
        Requirement(
            id="REQ-002",
            title="Fast Checkout",
            description="Checkout should feel fast.",
            category="quality",
            status="UNCLEAR",
            proposed_status="UNCLEAR",
            evidence_quote="fast checkout",
            evidence_matches=[
                EvidenceMatch(start=20, end=33, matched_text="fast checkout")
            ],
            evidence_verified=True,
            explanation="Performance target unquantified.",
            priority="MEDIUM",
        ),
    ]


def _sample_missing_decisions():
    return [
        MissingDecision(
            id="MD-001",
            title="Payment Gateway Provider",
            category="technical",
            reason="Checkout requested without specifying Stripe vs PayPal.",
            priority="HIGH",
            priority_reason="Core billing architecture dependency.",
            suggested_question="Which payment gateway should be integrated?",
            related_requirement_ids=["REQ-001"],
        ),
        MissingDecision(
            id="MD-002",
            title="Target Launch Date",
            category="deadline",
            reason="Timeline not specified.",
            priority="MEDIUM",
            priority_reason="Impacts delivery milestones.",
            suggested_question="What is the target launch date?",
            related_requirement_ids=["REQ-001"],
        ),
    ]


def test_confirmed_decision_requires_non_empty_client_response():
    with pytest.raises(ValidationError):
        DecisionResolutionSummary(
            id="DEC-001",
            title="Payment Gateway Provider",
            status="Confirmed",
            client_response="   ",
        )

    valid = DecisionResolutionSummary(
        id="DEC-001",
        title="Payment Gateway Provider",
        status="Confirmed",
        client_response="Stripe with card + Apple Pay",
    )
    assert valid.status == "Confirmed"


def test_brief_rebuild_integrates_confirmed_and_rejected_ledger_decisions():
    reqs = _sample_requirements()
    missing = _sample_missing_decisions()
    questions = [
        ClarificationQuestion(
            id="CLQ-001",
            question="Which payment gateway should be integrated?",
            reason="Needed before checkout development.",
            priority="HIGH",
            related_decision_id="MD-001",
            related_requirement_ids=["REQ-001"],
            suggested_options=["Stripe", "PayPal"],
        )
    ]

    decisions = [
        DecisionResolutionSummary(
            id="DEC-001",
            title="Payment Gateway Provider",
            status="Confirmed",
            client_response="Stripe Checkout",
            category="Payments",
            impact="HIGH",
            linked_missing_decision_id="MD-001",
            linked_question_id="CLQ-001",
            linked_requirement_ids=["REQ-001"],
        ),
        DecisionResolutionSummary(
            id="DEC-002",
            title="Target Launch Date",
            status="Deferred",
            decision_summary="Confirm exact go-live date after discovery sprint.",
            category="Timeline",
            impact="MEDIUM",
            linked_missing_decision_id="MD-002",
        ),
    ]

    brief = build_deterministic_brief(
        project_type="E-Commerce Store",
        project_summary="Online store build.",
        requirements=reqs,
        missing_decisions=missing,
        clarification_questions=questions,
        decision_resolutions=decisions,
    )
    assert any(
        "DEC-001" in line and "Stripe Checkout" in line
        for line in brief.confirmed_requirements
    )
    assert not any("MD-001" in line for line in brief.outstanding_decisions)
    assert any("[MD-002 - DEFERRED]" in line for line in brief.outstanding_decisions)

    counts = compute_counts(
        requirements=reqs,
        missing_decisions=missing,
        contradictions_count=1,
        decision_resolutions=decisions,
    )
    assert counts.missing_decisions == 1


def test_api_brief_rebuild_accepts_confirmed_decisions_payload():
    reqs = [r.model_dump() for r in _sample_requirements()]
    missing = [m.model_dump() for m in _sample_missing_decisions()]
    res = client.post(
        "/api/brief/rebuild",
        json={
            "original_request": "Build an e-commerce store with fast checkout.",
            "project_type": "E-Commerce Store",
            "project_summary": "Online store build.",
            "requirements": reqs,
            "missing_decisions": missing,
            "clarification_questions": [],
            "confirmed_client_answers": {},
            "confirmed_decisions": [
                {
                    "id": "DEC-001",
                    "title": "Payment Gateway Provider",
                    "status": "Confirmed",
                    "client_response": "Stripe",
                    "decision_summary": "Confirmed Stripe",
                    "category": "Payments",
                    "impact": "HIGH",
                    "linked_missing_decision_id": "MD-001",
                    "linked_requirement_ids": ["REQ-001"],
                }
            ],
            "contradictions_count": 1,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["counts"]["missing_decisions"] == 1
    assert any("DEC-001" in x for x in body["generated_brief"]["confirmed_requirements"])


def test_readiness_handles_insufficiently_assessed_dimensions():
    result = compute_readiness_assessment(
        requirements=[],
        vague_terms=[],
        contradictions=[],
        dependencies=[],
        checklist=[],
        decisions=[],
        brief=None,
    )
    assert result.insufficiently_assessed is True
    assert result.overall_score == 0
    assert result.classification == "Not Ready"
    assert all(d.status == "Insufficiently Assessed" and d.score is None for d in result.dimensions)


def test_readiness_critical_blocker_cap_and_isolated_risk_closure():
    reqs = _sample_requirements()
    vague = [
        VagueTerm(
            id="VAG-001",
            term="fast checkout",
            evidence_quote="fast checkout",
            evidence_matches=[],
            needs_clarification=True,
            reason="Latency target unquantified.",
            suggested_clarification="Define response SLA.",
            related_requirement_ids=["REQ-002"],
        )
    ]
    contradictions = [
        Contradiction(
            id="CON-001",
            description="Single-page static site conflicts with authenticated checkout flow.",
            requirement_ids=["REQ-001"],
            supporting_evidence=[
                ContradictionEvidence(
                    requirement_id="REQ-001",
                    quote="e-commerce store",
                    evidence_matches=[],
                )
            ],
            suggested_resolution_question="Static or dynamic server backend?",
        )
    ]
    deps = [
        DependencyEdge(
            id="DEP-001",
            source_id="MD-001",
            source_label="Payment Gateway",
            target_id="REQ-001",
            target_label="Checkout Storefront",
            relationship="Blocks implementation",
            impact_explanation="Gateway API dictates checkout backend.",
        )
    ]
    checklist = [
        DeliverableChecklistItem(
            id="DEL-001",
            title="Storefront Deliverable",
            confirmed=True,
            status_label="Confirmed",
            source_requirement_id="REQ-001",
            completed=False,
        )
    ]

    unresolved_decisions = [
        DecisionResolutionSummary(
            id="DEC-001",
            title="Payment Gateway Provider",
            status="Unresolved",
            category="Payments",
            impact="HIGH",
            linked_missing_decision_id="MD-001",
            linked_requirement_ids=["REQ-001"],
        ),
        DecisionResolutionSummary(
            id="DEC-002",
            title="Target Launch Date",
            status="Unresolved",
            category="Timeline",
            impact="MEDIUM",
            linked_missing_decision_id="MD-002",
            linked_requirement_ids=["REQ-002"],
        ),
        DecisionResolutionSummary(
            id="DEC-003",
            title="Resolve Scope Contradiction (CON-001)",
            status="Unresolved",
            category="Contradiction",
            impact="HIGH",
            linked_contradiction_id="CON-001",
            linked_requirement_ids=["REQ-001"],
        ),
    ]

    before = compute_readiness_assessment(
        requirements=reqs,
        vague_terms=vague,
        contradictions=contradictions,
        dependencies=deps,
        checklist=checklist,
        decisions=unresolved_decisions,
    )
    assert before.blocker_cap_applied is True
    assert before.overall_score <= 64
    assert before.open_high_risks >= 2

    # Confirm ONLY DEC-001 (Payment Gateway); verify ONLY RSK-DEC-DEC-001 closes while DEC-002 & DEC-003 stay OPEN
    partial_decisions = [
        DecisionResolutionSummary(
            id="DEC-001",
            title="Payment Gateway Provider",
            status="Confirmed",
            client_response="Stripe Checkout",
            category="Payments",
            impact="HIGH",
            linked_missing_decision_id="MD-001",
            linked_requirement_ids=["REQ-001"],
        ),
        unresolved_decisions[1],
        unresolved_decisions[2],
    ]
    after_partial = compute_readiness_assessment(
        requirements=reqs,
        vague_terms=vague,
        contradictions=contradictions,
        dependencies=deps,
        checklist=checklist,
        decisions=partial_decisions,
    )
    risks_by_id = {r.id: r for r in after_partial.risks}
    assert risks_by_id["RSK-DEC-DEC-001"].status == "RESOLVED"
    assert risks_by_id["RSK-DEC-DEC-002"].status == "OPEN"
    assert risks_by_id["RSK-DEC-DEC-003"].status == "OPEN"
    assert after_partial.overall_score <= 64  # Still capped by open high contradiction

    # Close remaining decisions + confirm requirement -> Readiness reaches Ready for Agreement (85-100)
    reqs_all_confirmed = [
        reqs[0],
        reqs[1].model_copy(update={"status": "CONFIRMED"}),
    ]
    all_confirmed = [
        partial_decisions[0],
        DecisionResolutionSummary(
            id="DEC-002",
            title="Target Launch Date & Fast Checkout SLA",
            status="Confirmed",
            client_response="Launch June 30; fast checkout under 400ms",
            category="Timeline",
            impact="MEDIUM",
            linked_missing_decision_id="MD-002",
            linked_requirement_ids=["REQ-002"],
            evidence_quote="fast checkout",
        ),
        DecisionResolutionSummary(
            id="DEC-003",
            title="Resolve Scope Contradiction (CON-001)",
            status="Confirmed",
            client_response="Use full Next.js SSR + Stripe backend",
            category="Contradiction",
            impact="HIGH",
            linked_contradiction_id="CON-001",
            linked_requirement_ids=["REQ-001"],
        ),
    ]
    brief_ready = build_deterministic_brief(
        project_type="E-Commerce Store",
        project_summary="Online store build.",
        requirements=reqs_all_confirmed,
        missing_decisions=_sample_missing_decisions(),
        clarification_questions=[],
        decision_resolutions=all_confirmed,
    )
    fully_ready = compute_readiness_assessment(
        requirements=reqs_all_confirmed,
        vague_terms=vague,
        contradictions=contradictions,
        dependencies=deps,
        checklist=checklist,
        decisions=all_confirmed,
        brief=brief_ready,
    )
    assert fully_ready.blocker_cap_applied is False
    assert fully_ready.overall_score >= 85
    assert fully_ready.classification == "Ready for Agreement"


def test_readiness_classification_thresholds():
    assert classify_readiness_score(0) == "Not Ready"
    assert classify_readiness_score(39) == "Not Ready"
    assert classify_readiness_score(40) == "Needs Clarification"
    assert classify_readiness_score(69) == "Needs Clarification"
    assert classify_readiness_score(70) == "Ready for Estimation"
    assert classify_readiness_score(84) == "Ready for Estimation"
    assert classify_readiness_score(85) == "Ready for Agreement"
    assert classify_readiness_score(100) == "Ready for Agreement"


def test_half_up_rounding_boundaries_match_typescript():
    assert round_readiness_score(0.5) == 1
    assert round_readiness_score(39.5) == 40
    assert classify_readiness_score(round_readiness_score(39.5)) == "Needs Clarification"
    assert round_readiness_score(69.5) == 70
    assert classify_readiness_score(round_readiness_score(69.5)) == "Ready for Estimation"
    assert round_readiness_score(84.5) == 85
    assert classify_readiness_score(round_readiness_score(84.5)) == "Ready for Agreement"
    assert round_readiness_score(99.5) == 100


def test_rejected_decision_separated_from_confirmed_scope_and_excluded_from_brief():
    reqs = _sample_requirements()
    missing = _sample_missing_decisions()
    rejected_decision = DecisionResolutionSummary(
        id="DEC-001",
        title="Payment Gateway Provider",
        status="Rejected",
        decision_summary="Exclude checkout payment module from Phase 1.",
        category="Payments",
        impact="MEDIUM",
        linked_missing_decision_id="MD-001",
        linked_requirement_ids=["REQ-001"],
    )

    readiness = compute_readiness_assessment(
        requirements=reqs,
        vague_terms=[],
        contradictions=[],
        dependencies=[],
        checklist=build_deliverables_checklist(
            reqs, missing, decision_resolutions=[rejected_decision]
        ),
        decisions=[rejected_decision],
    )
    dims = {d.key: d for d in readiness.dimensions}
    # REQ-001 was CONFIRMED in extraction, but DEC-001 Rejected it -> must report 0/2 confirmed, 1 excluded
    assert dims["scope_clarity"].summary.startswith("0/2 confirmed, 1 excluded, 0 deferred, 1 unresolved")
    assert "0 confirmed, 1 excluded" in dims["decision_completeness"].summary

    brief = build_deterministic_brief(
        project_type="E-Commerce Store",
        project_summary="Online store build.",
        requirements=reqs,
        missing_decisions=missing,
        clarification_questions=[],
        decision_resolutions=[rejected_decision],
    )
    assert not any("REQ-001" in line for line in brief.confirmed_requirements)
    assert not any("REQ-001" in line for line in brief.confirmed_deliverables)
    assert any("[Rejected / Excluded DEC-001]" in line for line in brief.traceability_notes)

    checklist = build_deliverables_checklist(
        reqs, missing, decision_resolutions=[rejected_decision]
    )
    assert not any(item.source_requirement_id == "REQ-001" for item in checklist)
