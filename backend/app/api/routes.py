"""FastAPI route definitions for BriefReady."""

import uuid
from fastapi import APIRouter, Depends, HTTPException, status

from app.core.config import Settings, get_settings, validate_gemini_configuration
from app.core.logging import get_logger, log_analysis_event
from app.intelligence.brief_builder import (
    build_deterministic_brief,
    build_deliverables_checklist,
    compute_counts,
)
from app.intelligence.extraction import (
    AIConfigurationError,
    AIProviderError,
    AIResponseValidationError,
)
from app.schemas.analysis import (
    AnalysisRequest,
    AnalysisResponse,
    BriefRebuildRequest,
    BriefRebuildResponse,
)
from app.services.analyzer import assemble_analysis_response, run_analysis_pipeline
from app.services.sample_data import (
    SAMPLE_EXTRACTION_FIXTURES,
    SAMPLE_PRESETS,
    SampleRequestPreset,
    find_matching_sample_preset,
)


router = APIRouter()
logger = get_logger("briefready.api")


@router.get("/health")
def health_check(settings: Settings = Depends(get_settings)) -> dict:
    """Return service health and non-secret Gemini configuration readiness."""
    configured, detail = validate_gemini_configuration(settings)
    return {
        "status": "ok",
        "service": settings.app_name,
        "version": settings.app_version,
        "gemini_configured": configured,
        "gemini_model": detail if configured else None,
        "config_message": None if configured else detail,
    }


@router.get("/api/samples", response_model=list[SampleRequestPreset])
def list_sample_presets() -> list[SampleRequestPreset]:
    """Return illustrative sample project requests for workspace exploration."""
    return SAMPLE_PRESETS


@router.post("/api/analyze", response_model=AnalysisResponse)
def analyze_project_request(
    payload: AnalysisRequest,
    settings: Settings = Depends(get_settings),
) -> AnalysisResponse:
    """Run live Gemini requirement extraction and deterministic scoping intelligence."""
    try:
        return run_analysis_pipeline(payload, settings)
    except AIConfigurationError as exc:
        logger.warning("Gemini configuration missing or invalid: %s", str(exc))
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "GEMINI_NOT_CONFIGURED",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except AIResponseValidationError as exc:
        logger.warning("Gemini response validation error: %s", str(exc))
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "code": "INVALID_MODEL_RESPONSE",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except AIProviderError as exc:
        logger.error("Gemini provider failure: %s", str(exc))
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "code": "GEMINI_PROVIDER_ERROR",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc


@router.post("/api/analyze/demo", response_model=AnalysisResponse)
def analyze_illustrative_sample(payload: AnalysisRequest) -> AnalysisResponse:
    """Explicitly labelled sample demonstration mode for built-in illustrative presets.

    Never accepts arbitrary custom requests as fake AI results; custom inputs must go
    through the live /api/analyze Gemini endpoint.
    """
    preset = find_matching_sample_preset(payload.original_request)
    if preset is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "SAMPLE_DEMO_ONLY",
                "message": (
                    "Sample Demonstration Mode only supports the three built-in illustrative sample presets. "
                    "Use live Gemini analysis (/api/analyze) to analyse custom project requests."
                ),
                "preserve_input": True,
            },
        )

    extraction = SAMPLE_EXTRACTION_FIXTURES[preset.id]
    analysis_id = f"demo_{uuid.uuid4().hex[:10]}"
    log_analysis_event(
        logger,
        event="sample_demo_executed",
        analysis_id=analysis_id,
        char_count=len(payload.original_request),
        project_type=preset.optional_project_type,
    )
    return assemble_analysis_response(
        analysis_id=analysis_id,
        original_request=payload.original_request,
        optional_project_type=payload.optional_project_type or preset.optional_project_type,
        extraction=extraction,
        mode="sample_demo",
        model_used=None,
        extra_warnings=[
            "Sample Demonstration Mode: Using illustrative pre-parsed fixture data (not a live Gemini API call)."
        ],
    )


@router.post("/api/brief/rebuild", response_model=BriefRebuildResponse)
def rebuild_project_brief(payload: BriefRebuildRequest) -> BriefRebuildResponse:
    """Deterministically rebuild brief sections and checklist after human review or confirmed answers."""
    brief = build_deterministic_brief(
        project_type=payload.project_type,
        project_summary=payload.project_summary,
        requirements=payload.requirements,
        missing_decisions=payload.missing_decisions,
        clarification_questions=payload.clarification_questions,
        confirmed_client_answers=payload.confirmed_client_answers,
        optional_ai_suggestions=payload.optional_ai_suggestions,
    )
    checklist = build_deliverables_checklist(
        payload.requirements, payload.missing_decisions
    )
    counts = compute_counts(
        requirements=payload.requirements,
        missing_decisions=payload.missing_decisions,
    )
    return BriefRebuildResponse(
        counts=counts,
        generated_brief=brief,
        deliverables_checklist=checklist,
    )
