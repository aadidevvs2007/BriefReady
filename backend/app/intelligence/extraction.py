"""Gemini-powered structured requirement extraction module."""

import json
import time
from typing import List, Literal, Optional, Protocol
from google import genai
from google.genai import types
from pydantic import BaseModel, Field, ValidationError

from app.core.config import Settings, validate_gemini_configuration
from app.schemas.analysis import (
    PriorityLevel,
    ProjectDomain,
    Requirement,
    RequirementCategory,
)


class AIConfigurationError(Exception):
    """Raised when GEMINI_API_KEY or GEMINI_MODEL is missing or unsupported."""


class AIProviderError(Exception):
    """Raised when the Gemini API fails or times out after retries."""


class AIResponseValidationError(Exception):
    """Raised when the Gemini output does not conform to the expected schema."""


class LLMExtractedRequirement(BaseModel):
    """Schema requested from Gemini for each extracted requirement."""

    id: str
    title: str
    description: str
    category: RequirementCategory = "other"
    classification_candidate: Literal["CONFIRMED", "UNCLEAR"]
    evidence_quote: str
    explanation: str
    priority: Optional[PriorityLevel] = None


class LLMVagueTermSignal(BaseModel):
    """Contextual evaluation from Gemini for potentially vague phrases."""

    term: str
    evidence_quote: str
    needs_clarification: bool
    reason: str
    suggested_clarification: str


class LLMContradictionCandidate(BaseModel):
    """Semantic contradiction candidate proposed by Gemini."""

    description: str
    requirement_ids: List[str] = Field(default_factory=list)
    evidence_quotes: List[str] = Field(default_factory=list)
    suggested_resolution_question: str


class LLMExtractionOutput(BaseModel):
    """Structured JSON schema produced by the Gemini extraction step."""

    project_type: ProjectDomain = "general"
    project_type_label: str = "General Software Project"
    project_summary: str
    requirements: List[LLMExtractedRequirement] = Field(default_factory=list)
    vague_term_signals: List[LLMVagueTermSignal] = Field(default_factory=list)
    contradiction_candidates: List[LLMContradictionCandidate] = Field(
        default_factory=list
    )
    draft_acceptance_criteria_suggestions: List[str] = Field(default_factory=list)
    optional_ai_suggestions: List[str] = Field(default_factory=list)


EXTRACTION_SYSTEM_PROMPT = """You are a senior software scoping analyst for BriefReady.
Your job is to interpret an informal client project request and extract ONLY what is grounded in the text.

CRITICAL RULES:
1. Never present an assumption as a client-confirmed requirement.
2. For EVERY requirement you extract, provide an EXACT verbatim substring (`evidence_quote`) copied character-for-character from the submitted request. Do not paraphrase, fix typos, or change capitalization in `evidence_quote`.
3. Never invent implied features. For example, if a client asks to "view products", do NOT invent a shopping cart, user registration, wish list, or checkout unless explicitly mentioned in the text.
4. Classification rules:
   - CONFIRMED: Explicitly stated in the request with clear, actionable scope and supported by an exact verbatim `evidence_quote`.
   - UNCLEAR: Mentioned in the request, but vague, open-ended, or missing measurable boundaries/details (e.g., "modern design", "payment integration" without provider, "ASAP" without a date).
5. Extract requirements across relevant categories:
   objective, deliverable, functional, design, technical, scope, deadline, quantitative, responsibility, quality, dependency, other.
6. Use stable unique requirement IDs: REQ-001, REQ-002, REQ-003, etc.
7. Identify vague terms contextually (`vague_term_signals`): mark `needs_clarification` true only if the request does not already clarify the term nearby.
8. Identify potential semantic or numerical contradictions (`contradiction_candidates`) referencing the extracted requirement IDs and verbatim quotes, phrased neutrally as candidates for review.
9. Place any helpful AI-suggested acceptance criteria in `draft_acceptance_criteria_suggestions` and optional recommendations in `optional_ai_suggestions`, clearly separate from client requirements.
"""


def build_extraction_prompt(
    original_request: str, optional_project_type: Optional[str] = None
) -> str:
    """Build the user prompt sent to Gemini for structured extraction."""
    declared_hint = (
        f"User-declared project type hint: {optional_project_type}\n"
        if optional_project_type
        else "User-declared project type hint: None (infer from the request)\n"
    )
    return (
        f"{declared_hint}"
        "Analyze the following original client request delimited by <<<REQUEST>>> and <<<END_REQUEST>>>.\n"
        "Return structured JSON matching the response schema.\n\n"
        "<<<REQUEST>>>\n"
        f"{original_request}\n"
        "<<<END_REQUEST>>>"
    )


class RequirementExtractor(Protocol):
    """Protocol allowing clean injection of real or test extractors."""

    def extract(
        self, original_request: str, optional_project_type: Optional[str] = None
    ) -> tuple[LLMExtractionOutput, str]:
        ...


def _is_transient_error(exc: Exception) -> bool:
    """Detect transient network, rate-limit, or temporary upstream failures."""
    text = str(exc).lower()
    transient_markers = (
        "429",
        "500",
        "502",
        "503",
        "504",
        "timeout",
        "timed out",
        "temporarily",
        "unavailable",
        "rate limit",
        "resource exhausted",
        "connection",
    )
    return any(marker in text for marker in transient_markers)


class GeminiRequirementExtractor:
    """Live requirement extractor backed by the official google-genai SDK."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def extract(
        self, original_request: str, optional_project_type: Optional[str] = None
    ) -> tuple[LLMExtractionOutput, str]:
        """Call Gemini with structured JSON schema output, timeout, and retries."""
        is_valid, result_or_msg = validate_gemini_configuration(self.settings)
        if not is_valid:
            raise AIConfigurationError(result_or_msg)

        model_name = result_or_msg
        timeout_ms = int(self.settings.gemini_timeout_seconds * 1000)

        client = genai.Client(
            api_key=self.settings.gemini_api_key.strip(),
            http_options=types.HttpOptions(timeout=timeout_ms),
        )

        prompt = build_extraction_prompt(original_request, optional_project_type)
        config = types.GenerateContentConfig(
            system_instruction=EXTRACTION_SYSTEM_PROMPT,
            response_mime_type="application/json",
            response_schema=LLMExtractionOutput,
            temperature=0.1,
        )

        last_error: Optional[Exception] = None
        attempts = max(1, self.settings.gemini_max_retries + 1)

        for attempt in range(1, attempts + 1):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=config,
                )
                parsed = _parse_gemini_response(response)
                return parsed, model_name
            except AIResponseValidationError:
                raise
            except Exception as exc:
                last_error = exc
                if attempt < attempts and _is_transient_error(exc):
                    time.sleep(0.8 * attempt)
                    continue
                break

        detail = str(last_error) if last_error else "Unknown provider error"
        if "api key" in detail.lower() or "permission" in detail.lower() or "401" in detail or "403" in detail:
            raise AIProviderError(
                "Gemini API authentication failed. Verify GEMINI_API_KEY and model access in backend/.env."
            )
        if "not found" in detail.lower() or "404" in detail:
            raise AIProviderError(
                f"Configured GEMINI_MODEL '{model_name}' was rejected by the Gemini API. Verify the model name."
            )
        raise AIProviderError(
            "Unable to complete analysis with the Gemini API due to a provider error or timeout. Your original request has been preserved."
        )


def _parse_gemini_response(response: object) -> LLMExtractionOutput:
    """Parse and validate structured JSON returned by google-genai."""
    parsed_obj = getattr(response, "parsed", None)
    if isinstance(parsed_obj, LLMExtractionOutput):
        return parsed_obj
    if isinstance(parsed_obj, dict):
        try:
            return LLMExtractionOutput.model_validate(parsed_obj)
        except ValidationError as exc:
            raise AIResponseValidationError(
                f"Gemini returned invalid structured payload: {exc.error_count()} validation error(s)."
            ) from exc

    raw_text = getattr(response, "text", None)
    if not raw_text or not isinstance(raw_text, str):
        raise AIResponseValidationError(
            "Gemini returned an empty response instead of structured requirements."
        )

    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`")
        if cleaned.startswith("json"):
            cleaned = cleaned[4:].strip()

    try:
        payload = json.loads(cleaned)
        return LLMExtractionOutput.model_validate(payload)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise AIResponseValidationError(
            "Gemini returned malformed JSON that failed schema validation."
        ) from exc


def to_domain_requirements(
    extracted: List[LLMExtractedRequirement],
) -> List[Requirement]:
    """Convert raw LLM extraction items into domain Requirement models."""
    results: List[Requirement] = []
    seen_ids: set[str] = set()

    for idx, item in enumerate(extracted, start=1):
        req_id = item.id.strip() if item.id and item.id.strip() else f"REQ-{idx:03d}"
        if req_id in seen_ids:
            req_id = f"REQ-{idx:03d}"
        seen_ids.add(req_id)

        results.append(
            Requirement(
                id=req_id,
                title=item.title.strip(),
                description=item.description.strip(),
                category=item.category,
                status=item.classification_candidate,
                proposed_status=item.classification_candidate,
                evidence_quote=item.evidence_quote,
                evidence_matches=[],
                evidence_verified=False,
                verification_note=None,
                explanation=item.explanation.strip(),
                priority=item.priority,
                manually_reviewed=False,
            )
        )
    return results
