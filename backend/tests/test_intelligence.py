"""Unit tests for evidence verification, ambiguity, missing info, contradictions, and brief builder."""

from app.intelligence.ambiguity import analyze_ambiguity
from app.intelligence.brief_builder import (
    build_deterministic_brief,
    build_deliverables_checklist,
)
from app.intelligence.contradictions import detect_contradictions
from app.intelligence.dependencies import analyze_dependencies
from app.intelligence.evidence import (
    find_exact_evidence_matches,
    verify_all_requirements,
    verify_requirement_evidence,
)
from app.intelligence.extraction import (
    LLMContradictionCandidate,
    LLMVagueTermSignal,
)
from app.intelligence.missing_info import detect_missing_decisions
from app.intelligence.prioritisation import prioritise_missing_decisions
from app.intelligence.questions import generate_clarification_questions
from app.schemas.analysis import (
    AnalysisRequest,
    MAX_REQUEST_CHARS,
    Requirement,
)
import pytest
from pydantic import ValidationError


def _make_req(
    req_id: str = "REQ-001",
    title: str = "Sample Requirement",
    description: str = "Sample description",
    category: str = "functional",
    status: str = "CONFIRMED",
    evidence_quote: str | None = None,
    explanation: str = "Explicitly mentioned",
) -> Requirement:
    return Requirement(
        id=req_id,
        title=title,
        description=description,
        category=category,  # type: ignore[arg-type]
        status=status,  # type: ignore[arg-type]
        proposed_status=status,  # type: ignore[arg-type]
        evidence_quote=evidence_quote,
        explanation=explanation,
    )


def test_schema_rejects_empty_and_whitespace_requests():
    with pytest.raises(ValidationError):
        AnalysisRequest(original_request="")
    with pytest.raises(ValidationError):
        AnalysisRequest(original_request="   \n\t  ")


def test_schema_rejects_excessively_long_request():
    oversized = "a" * (MAX_REQUEST_CHARS + 1)
    with pytest.raises(ValidationError):
        AnalysisRequest(original_request=oversized)

    exact_limit = "a" * MAX_REQUEST_CHARS
    req = AnalysisRequest(original_request=exact_limit)
    assert len(req.original_request) == MAX_REQUEST_CHARS


def test_exact_evidence_matching_and_offset_accuracy():
    text = "Build a 4-page portfolio website with a Contact page and About page."
    quote = "4-page portfolio website"
    matches = find_exact_evidence_matches(text, quote)
    assert len(matches) == 1
    assert matches[0].start == text.index(quote)
    assert matches[0].end == matches[0].start + len(quote)
    assert text[matches[0].start : matches[0].end] == quote


def test_repeated_evidence_occurrences_preserve_all_offsets():
    text = "Provide fast search, fast checkout, and fast image loading."
    matches = find_exact_evidence_matches(text, "fast")
    assert len(matches) == 3
    assert [m.start for m in matches] == [8, 21, 40]
    for m in matches:
        assert text[m.start : m.end] == "fast"


def test_invalid_quotation_rejected_and_downgraded_from_confirmed():
    text = "Build a 4-page portfolio website for my photography studio."
    req = _make_req(
        status="CONFIRMED",
        evidence_quote="5-page e-commerce store",  # hallucinated / paraphrased
    )
    verified = verify_requirement_evidence(text, req)
    assert verified.evidence_verified is False
    assert verified.evidence_matches == []
    assert verified.status == "UNCLEAR"
    assert verified.proposed_status == "CONFIRMED"
    assert verified.verification_note is not None


def test_confirmed_classification_verified_and_unclear_preserved():
    text = "Build a 4-page website and finish ASAP."
    reqs = [
        _make_req("REQ-001", "4-Page Website", "4 pages", "quantitative", "CONFIRMED", "4-page website"),
        _make_req("REQ-002", "Urgent Timeline", "ASAP", "deadline", "UNCLEAR", "ASAP"),
    ]
    verified = verify_all_requirements(text, reqs)
    assert verified[0].status == "CONFIRMED"
    assert verified[0].evidence_verified is True
    assert verified[1].status == "UNCLEAR"
    assert verified[1].evidence_verified is True


def test_missing_requirement_never_gets_invented_quotation():
    text = "Build a simple website."
    req = _make_req(
        req_id="REQ-009",
        status="MISSING",
        evidence_quote="invented quote",
    )
    verified = verify_requirement_evidence(text, req)
    assert verified.evidence_quote is None
    assert verified.evidence_matches == []
    assert verified.evidence_verified is False


def test_vague_language_detection_respects_contextual_qualifiers():
    text = "Make the homepage modern and user-friendly, with fast load under 500 ms."
    reqs = [
        _make_req("REQ-001", "Modern Design", "Modern UI", "design", "UNCLEAR", "modern"),
    ]
    llm_signals = [
        LLMVagueTermSignal(
            term="fast",
            evidence_quote="fast",
            needs_clarification=False,
            reason="Already quantified by 'under 500 ms'.",
            suggested_clarification="None needed.",
        )
    ]
    vague = analyze_ambiguity(text, reqs, llm_signals)
    modern_items = [v for v in vague if v.term.lower() == "modern"]
    fast_items = [v for v in vague if v.term.lower() == "fast"]
    assert len(modern_items) == 1
    assert modern_items[0].needs_clarification is True
    assert len(fast_items) == 1
    assert fast_items[0].needs_clarification is False


def test_missing_decision_distinguishes_unclear_asap_deadline_from_absent_deadline():
    # Case 1: ASAP present -> unclear deadline handled as UNCLEAR req, not duplicated as missing deadline
    text_asap = "Build an e-commerce website with payment integration. Complete it ASAP."
    reqs_asap = [
        _make_req("REQ-001", "E-Commerce Website", "Store", "deliverable", "CONFIRMED", "e-commerce website"),
        _make_req("REQ-002", "Payment Integration", "Payment", "technical", "UNCLEAR", "payment integration"),
        _make_req("REQ-003", "ASAP Deadline", "Urgent", "deadline", "UNCLEAR", "ASAP"),
    ]
    missing_asap = detect_missing_decisions(text_asap, "ecommerce", reqs_asap)
    titles_asap = [m.title.lower() for m in missing_asap]
    assert not any("launch date" in t or "deadline" in t for t in titles_asap)
    assert any("payment gateway" in t for t in titles_asap)

    # Case 2: No time info at all -> missing deadline generated
    text_no_date = "Build an e-commerce website with Stripe checkout."
    reqs_no_date = [
        _make_req("REQ-001", "E-Commerce Website", "Store", "deliverable", "CONFIRMED", "e-commerce website"),
        _make_req("REQ-002", "Stripe Checkout", "Stripe", "technical", "CONFIRMED", "Stripe checkout"),
    ]
    missing_no_date = detect_missing_decisions(text_no_date, "ecommerce", reqs_no_date)
    titles_no_date = [m.title.lower() for m in missing_no_date]
    assert any("launch date" in t or "deadline" in t for t in titles_no_date)
    assert not any("payment gateway" in t for t in titles_no_date)


def test_contradiction_detection_date_and_quantity_and_reference_validation():
    text = (
        "Create a five-page website. Include Home, About, Services, Portfolio, Blog, Contact and Pricing pages. "
        "Launch by June 10, 2026 and final delivery by July 1, 2026."
    )
    reqs = [
        _make_req("REQ-001", "Five-page site", "5 pages", "quantitative", "CONFIRMED", "five-page website"),
        _make_req("REQ-002", "Named pages", "7 pages", "deliverable", "CONFIRMED", "Home, About, Services, Portfolio, Blog, Contact and Pricing pages"),
        _make_req("REQ-003", "June launch", "June 10", "deadline", "CONFIRMED", "June 10, 2026"),
        _make_req("REQ-004", "July delivery", "July 1", "deadline", "CONFIRMED", "July 1, 2026"),
    ]
    # Include a bogus LLM contradiction referencing nonexistent REQ-999
    llm_cands = [
        LLMContradictionCandidate(
            description="Bogus hallucinated conflict",
            requirement_ids=["REQ-999", "REQ-998"],
            evidence_quotes=["nonexistent phrase"],
            suggested_resolution_question="Should this be ignored?",
        )
    ]
    contradictions = detect_contradictions(text, reqs, llm_cands)
    assert len(contradictions) == 2
    assert all(c.needs_human_review is True for c in contradictions)
    assert all("REQ-999" not in c.requirement_ids for c in contradictions)
    assert any("5" in c.description or "five" in c.description.lower() for c in contradictions)
    assert any("June 10" in c.description for c in contradictions)


def test_brief_builder_restrictions_and_implied_feature_guard():
    # Scenario D guard: "view products" is confirmed, payment is NOT confirmed
    reqs = [
        _make_req("REQ-001", "Product Viewing", "Users can view products.", "functional", "CONFIRMED", "view products"),
        _make_req("REQ-002", "Modern Styling", "Modern layout", "design", "UNCLEAR", "modern"),
    ]
    reqs = verify_all_requirements("Build a site so users can view products with modern styling.", reqs)
    missing = detect_missing_decisions(
        "Build a site so users can view products with modern styling.",
        "website",
        reqs,
    )
    deps = analyze_dependencies(reqs, missing)
    prioritised = prioritise_missing_decisions(missing, deps)
    questions = generate_clarification_questions(reqs, prioritised, [])
    checklist = build_deliverables_checklist(reqs, prioritised)
    brief = build_deterministic_brief(
        project_type="Website",
        project_summary="Site allowing users to view products.",
        requirements=reqs,
        missing_decisions=prioritised,
        clarification_questions=questions,
        draft_acceptance_criteria_suggestions=["Users can view product list cleanly."],
        optional_ai_suggestions=["Consider adding search filtering in Phase 2."],
    )

    confirmed_blob = " ".join(brief.confirmed_requirements).lower()
    assert "view products" in confirmed_blob
    assert "shopping cart" not in confirmed_blob
    assert "user registration" not in confirmed_blob
    assert "wish list" not in confirmed_blob
    assert "payment" not in confirmed_blob

    assert any("To be confirmed" in item for item in brief.outstanding_decisions)
    assert all("Draft AI Suggestion" in item for item in brief.draft_acceptance_criteria_suggestions)
    assert any(not item.confirmed and item.status_label == "To be confirmed" for item in checklist)


def test_unicode_punctuation_evidence_and_mixed_case_ambiguity():
    text = "Build a café site — “L’Atelier” — with a Modern layout and modern typography."
    matches = find_exact_evidence_matches(text, "“L’Atelier”")
    assert len(matches) == 1
    assert text[matches[0].start : matches[0].end] == "“L’Atelier”"

    vague = analyze_ambiguity(text, [], [])
    modern_items = [v for v in vague if v.term.lower() == "modern"]
    assert len(modern_items) == 1
    assert len(modern_items[0].evidence_matches) == 2


def test_static_vs_dynamic_conflict_detection():
    text = "Build a purely static website with no backend. Users need user accounts."
    reqs = [
        _make_req("REQ-001", "No Backend", "Static only", "technical", "CONFIRMED", "no backend"),
        _make_req("REQ-002", "Accounts", "Login", "functional", "CONFIRMED", "user accounts"),
    ]
    conflicts = detect_contradictions(text, reqs, [])
    assert len(conflicts) == 1
    assert conflicts[0].needs_human_review is True
    assert set(conflicts[0].requirement_ids) == {"REQ-001", "REQ-002"}
