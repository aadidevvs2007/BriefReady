"""API integration and end-to-end scenario tests (Scenarios A-E + logging checks)."""

import logging
from fastapi.testclient import TestClient
import pytest

from app.core.config import Settings
from app.intelligence.extraction import (
    AIConfigurationError,
    AIProviderError,
    AIResponseValidationError,
    LLMContradictionCandidate,
    LLMExtractedRequirement,
    LLMExtractionOutput,
    LLMVagueTermSignal,
)
from app.main import app
from app.schemas.analysis import AnalysisRequest
from app.services.analyzer import run_analysis_pipeline
from app.services.quota_store import _DEV_IN_MEMORY_STORE
from app.services.sample_data import SAMPLE_EXTRACTION_FIXTURES, SAMPLE_PRESETS


client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_dev_quota_store():
    _DEV_IN_MEMORY_STORE._counters.clear()
    _DEV_IN_MEMORY_STORE._leases.clear()
    yield
    _DEV_IN_MEMORY_STORE._counters.clear()
    _DEV_IN_MEMORY_STORE._leases.clear()


class StubExtractor:
    """Deterministic stub extractor returning a fixed extraction output."""

    def __init__(self, output: LLMExtractionOutput, model_name: str = "gemini-3.5-flash-lite"):
        self.output = output
        self.model_name = model_name

    def extract(self, original_request: str, optional_project_type: str | None = None):
        return self.output, self.model_name


def test_health_endpoint():
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert "gemini_configured" in data
    assert "gemini_api_key" not in data


def test_samples_endpoint_marks_illustrative():
    resp = client.get("/api/samples")
    assert resp.status_code == 200
    samples = resp.json()
    assert len(samples) == 3
    assert all(item["is_illustrative"] is True for item in samples)


def test_api_rejects_empty_and_oversized_requests():
    r_empty = client.post("/api/analyze", json={"original_request": "   "})
    assert r_empty.status_code == 422

    r_long = client.post("/api/analyze", json={"original_request": "x" * 12001})
    assert r_long.status_code == 422


def test_scenario_a_vague_ecommerce_request():
    preset = SAMPLE_PRESETS[0]
    fixture = SAMPLE_EXTRACTION_FIXTURES[preset.id]
    result = run_analysis_pipeline(
        AnalysisRequest(original_request=preset.original_request),
        Settings(gemini_api_key="test", gemini_model="gemini-3.5-flash-lite"),
        extractor=StubExtractor(fixture),
    )
    assert result.mode == "live_gemini"
    assert "commerce" in result.project_type.lower()
    statuses = {r.title: r.status for r in result.requirements}
    assert statuses["Modern Visual Design"] == "UNCLEAR"
    assert statuses["Payment Integration"] == "UNCLEAR"
    assert statuses["Urgent Delivery Expectation (ASAP)"] == "UNCLEAR"
    assert len(result.clarification_questions) >= 3


def test_scenario_b_detailed_portfolio_request():
    preset = SAMPLE_PRESETS[1]
    fixture = SAMPLE_EXTRACTION_FIXTURES[preset.id]
    result = run_analysis_pipeline(
        AnalysisRequest(original_request=preset.original_request),
        Settings(gemini_api_key="test", gemini_model="gemini-3.5-flash-lite"),
        extractor=StubExtractor(fixture),
    )
    assert result.counts.confirmed_requirements == 6
    assert result.counts.unclear_requirements == 0
    assert all(r.evidence_verified for r in result.requirements)
    assert result.counts.potential_contradictions == 0


def test_scenario_c_potential_contradiction_request():
    preset = SAMPLE_PRESETS[2]
    fixture = SAMPLE_EXTRACTION_FIXTURES[preset.id]
    result = run_analysis_pipeline(
        AnalysisRequest(original_request=preset.original_request),
        Settings(gemini_api_key="test", gemini_model="gemini-3.5-flash-lite"),
        extractor=StubExtractor(fixture),
    )
    assert result.counts.potential_contradictions == 2
    for conflict in result.contradictions:
        assert conflict.needs_human_review is True
        assert len(conflict.supporting_evidence) == 2
        assert all(ev.evidence_matches for ev in conflict.supporting_evidence)
    assert len(result.clarification_questions) >= 2


def test_scenario_d_implied_feature_not_invented():
    req_text = "Build a simple catalog site where a user should be able to view products."
    output = LLMExtractionOutput(
        project_type="website",
        project_type_label="Catalog Website",
        project_summary="Simple catalog website where users can view products.",
        requirements=[
            LLMExtractedRequirement(
                id="REQ-001",
                title="Product Viewing",
                description="Users can view products.",
                category="functional",
                classification_candidate="CONFIRMED",
                evidence_quote="view products",
                explanation="Explicitly stated in request.",
            )
        ],
    )
    result = run_analysis_pipeline(
        AnalysisRequest(original_request=req_text),
        Settings(gemini_api_key="test", gemini_model="gemini-3.5-flash-lite"),
        extractor=StubExtractor(output),
    )
    titles = " ".join(r.title.lower() for r in result.requirements)
    assert "cart" not in titles
    assert "registration" not in titles
    assert "wish list" not in titles
    assert "payment" not in titles
    assert not any("payment gateway" in m.title.lower() for m in result.missing_decisions)


def test_scenario_e_gemini_unavailable_and_invalid_model_response(monkeypatch):
    def fake_missing_config(self, original_request, optional_project_type=None):
        raise AIConfigurationError("GEMINI_API_KEY is not configured.")

    monkeypatch.setattr(
        "app.intelligence.extraction.GeminiRequirementExtractor.extract",
        fake_missing_config,
    )
    r_unack = client.post(
        "/api/analyze",
        json={"original_request": "Build an app for tracking deliveries."},
    )
    assert r_unack.status_code == 400
    assert r_unack.json()["detail"]["code"] == "PRIVACY_ACKNOWLEDGEMENT_REQUIRED"

    r_cfg = client.post(
        "/api/analyze",
        json={
            "original_request": "Build an app for tracking deliveries.",
            "privacy_acknowledged": True,
        },
    )
    assert r_cfg.status_code == 503
    assert r_cfg.json()["detail"]["preserve_input"] is True

    def fake_provider_error(self, original_request, optional_project_type=None):
        raise AIProviderError("Gemini service unavailable.")

    monkeypatch.setattr(
        "app.intelligence.extraction.GeminiRequirementExtractor.extract",
        fake_provider_error,
    )
    r_err = client.post(
        "/api/analyze",
        json={
            "original_request": "Build an app for tracking deliveries.",
            "privacy_acknowledged": True,
        },
    )
    assert r_err.status_code == 502
    assert r_err.json()["detail"]["code"] == "GEMINI_PROVIDER_ERROR"
    assert r_err.json()["detail"]["preserve_input"] is True

    def fake_bad_json(self, original_request, optional_project_type=None):
        raise AIResponseValidationError("Malformed JSON returned.")

    monkeypatch.setattr(
        "app.intelligence.extraction.GeminiRequirementExtractor.extract",
        fake_bad_json,
    )
    r_bad = client.post(
        "/api/analyze",
        json={
            "original_request": "Build an app for tracking deliveries.",
            "privacy_acknowledged": True,
        },
    )
    assert r_bad.status_code == 502
    assert r_bad.json()["detail"]["code"] == "INVALID_MODEL_RESPONSE"


def test_demo_endpoint_only_allows_sample_presets():
    preset = SAMPLE_PRESETS[0]
    r_ok = client.post(
        "/api/analyze/demo",
        json={"original_request": preset.original_request},
    )
    assert r_ok.status_code == 200
    body = r_ok.json()
    assert body["mode"] == "sample_demo"
    assert body["model_used"] is None

    r_custom = client.post(
        "/api/analyze/demo",
        json={"original_request": "Secret custom client request should fail demo mode."},
    )
    assert r_custom.status_code == 400


def test_brief_rebuild_endpoint_reflects_confirmed_client_answer():
    preset = SAMPLE_PRESETS[0]
    demo = client.post(
        "/api/analyze/demo",
        json={"original_request": preset.original_request},
    ).json()

    first_q = demo["clarification_questions"][0]
    rebuild_payload = {
        "original_request": demo["original_request"],
        "project_type": demo["project_type"],
        "project_summary": demo["project_summary"],
        "requirements": demo["requirements"],
        "missing_decisions": demo["missing_decisions"],
        "clarification_questions": demo["clarification_questions"],
        "confirmed_client_answers": {first_q["id"]: "Use Stripe for card payments"},
        "draft_acceptance_criteria_suggestions": demo["generated_brief"]["draft_acceptance_criteria_suggestions"],
        "optional_ai_suggestions": demo["generated_brief"]["optional_ai_suggestions"],
        "contradictions_count": 2,
    }
    r_rebuild = client.post("/api/brief/rebuild", json=rebuild_payload)
    assert r_rebuild.status_code == 200
    rebuilt = r_rebuild.json()
    assert rebuilt["counts"]["potential_contradictions"] == 2
    joined_confirmed = " ".join(rebuilt["generated_brief"]["confirmed_requirements"])
    assert "Use Stripe for card payments" in joined_confirmed
    draft_lines = rebuilt["generated_brief"]["draft_acceptance_criteria_suggestions"]
    assert all(not line.startswith("[Draft AI Suggestion — Requires Client Review] [Draft AI Suggestion") for line in draft_lines)


def test_sensitive_request_text_is_not_logged(caplog):
    secret_phrase = "CONFIDENTIAL_PROJECT_OMEGA_987654"
    output = LLMExtractionOutput(
        project_type="general",
        project_type_label="General Project",
        project_summary="Summary without raw secret.",
        requirements=[
            LLMExtractedRequirement(
                id="REQ-001",
                title="Core Deliverable",
                description="Build system.",
                category="deliverable",
                classification_candidate="CONFIRMED",
                evidence_quote=secret_phrase,
                explanation="Explicit.",
            )
        ],
    )
    caplog.set_level(logging.INFO)
    run_analysis_pipeline(
        AnalysisRequest(original_request=f"Build {secret_phrase} cleanly."),
        Settings(gemini_api_key="test", gemini_model="gemini-3.5-flash-lite"),
        extractor=StubExtractor(output),
    )
    assert secret_phrase not in caplog.text
