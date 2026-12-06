"""Deterministic evaluation suite against the 32-scenario synthetic dataset."""

import json
from pathlib import Path
from app.intelligence.ambiguity import analyze_ambiguity
from app.intelligence.contradictions import detect_contradictions
from app.intelligence.evidence import find_exact_evidence_matches, verify_all_requirements
from app.intelligence.missing_info import detect_missing_decisions
from app.intelligence.questions import generate_clarification_questions
from app.schemas.analysis import ProjectDomain, Requirement


DATASET_PATH = Path(__file__).resolve().parents[2] / "test-data" / "sample_requests.json"


def _load_synthetic_scenarios() -> list[dict]:
    data = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    assert data["total_scenarios"] == len(data["scenarios"])
    assert len(data["scenarios"]) >= 30
    return data["scenarios"]


def test_synthetic_dataset_integrity_and_expected_quotes():
    scenarios = _load_synthetic_scenarios()
    for case in scenarios:
        assert case["is_synthetic_test_data"] is True
        text = case["original_request"]
        for quote in case["expected_quotes"]:
            matches = find_exact_evidence_matches(text, quote)
            assert matches, f"{case['id']} expected quote '{quote}' not found verbatim in request."
            for m in matches:
                assert text[m.start : m.end] == m.matched_text


def test_deterministic_pipeline_evaluation_across_32_synthetic_scenarios():
    scenarios = _load_synthetic_scenarios()

    total_expected_vague = 0
    matched_vague = 0
    total_detected_contradictions = 0
    valid_contradictions = 0
    scenarios_expecting_conflicts = 0
    scenarios_catching_conflicts = 0
    total_expected_missing_kws = 0
    matched_missing_kws = 0
    total_questions_generated = 0
    questions_with_reasons = 0

    for case in scenarios:
        text = case["original_request"]
        domain: ProjectDomain = case["optional_project_type"]

        # Build synthetic ground-truth quote-backed requirements from expected_quotes
        vague_lower_set = {t.lower() for t in case["expected_vague_terms"]}
        reqs = []
        for idx, quote in enumerate(case["expected_quotes"], start=1):
            is_vague = quote.lower() in vague_lower_set
            status = "UNCLEAR" if is_vague else "CONFIRMED"
            reqs.append(
                Requirement(
                    id=f"REQ-{idx:03d}",
                    title=f"Extracted Quote {idx}",
                    description=f"Requirement derived from '{quote}'.",
                    category="other" if is_vague else "functional",
                    status=status,
                    proposed_status=status,
                    evidence_quote=quote,
                    explanation="Verbatim span from synthetic test case.",
                )
            )
        verified_reqs = verify_all_requirements(text, reqs)
        assert all(r.evidence_verified for r in verified_reqs)

        # 1. Ambiguity evaluation
        vague_terms = analyze_ambiguity(text, verified_reqs, [])
        detected_vague_lower = {
            v.term.lower() for v in vague_terms if v.needs_clarification
        }
        for expected_term in case["expected_vague_terms"]:
            total_expected_vague += 1
            if expected_term.lower() in detected_vague_lower:
                matched_vague += 1

        # 2. Missing decisions evaluation
        missing = detect_missing_decisions(text, domain, verified_reqs)
        missing_corpus = " ".join(
            f"{m.title} {m.category} {m.reason}".lower() for m in missing
        )
        for kw in case["expected_missing_keywords"]:
            total_expected_missing_kws += 1
            if kw.lower() in missing_corpus:
                matched_missing_kws += 1

        # 3. Contradictions evaluation
        contradictions = detect_contradictions(text, verified_reqs, [])
        if case["expected_contradictions_min"] > 0:
            scenarios_expecting_conflicts += 1
            if len(contradictions) >= case["expected_contradictions_min"]:
                scenarios_catching_conflicts += 1
        else:
            # Ensure zero false-positive contradictions on non-conflicting scenarios
            assert len(contradictions) == 0, (
                f"Unexpected contradiction flagged in {case['id']}: {contradictions}"
            )

        for con in contradictions:
            total_detected_contradictions += 1
            if con.needs_human_review and len(con.supporting_evidence) >= 2:
                valid_contradictions += 1

        # 4. Question relevance evaluation
        questions = generate_clarification_questions(
            verified_reqs, missing, contradictions
        )
        for q in questions:
            total_questions_generated += 1
            if q.reason and (
                q.related_decision_id is not None or len(q.related_requirement_ids) > 0
            ):
                questions_with_reasons += 1

    assert matched_vague == total_expected_vague
    assert scenarios_catching_conflicts == scenarios_expecting_conflicts
    assert valid_contradictions == total_detected_contradictions
    assert matched_missing_kws == total_expected_missing_kws
    assert total_questions_generated > 0
    assert questions_with_reasons == total_questions_generated
