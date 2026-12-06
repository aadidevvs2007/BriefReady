"""Main analysis orchestration pipeline for BriefReady."""

import uuid
from typing import List, Literal, Optional
from app.core.config import Settings
from app.core.logging import get_logger, log_analysis_event
from app.intelligence.ambiguity import analyze_ambiguity
from app.intelligence.brief_builder import (
    build_deterministic_brief,
    build_deliverables_checklist,
    compute_counts,
)
from app.intelligence.contradictions import detect_contradictions
from app.intelligence.dependencies import analyze_dependencies
from app.intelligence.evidence import verify_all_requirements
from app.intelligence.extraction import (
    GeminiRequirementExtractor,
    LLMExtractionOutput,
    RequirementExtractor,
    to_domain_requirements,
)
from app.intelligence.missing_info import detect_missing_decisions
from app.intelligence.prioritisation import (
    prioritise_missing_decisions,
    prioritise_requirements,
)
from app.intelligence.questions import generate_clarification_questions
from app.schemas.analysis import (
    AnalysisRequest,
    AnalysisResponse,
    ProjectDomain,
    TokenUsageMetadata,
)
from app.services.gemini_quota import GeminiQuotaCoordinator


logger = get_logger("briefready.analyzer")


def _normalize_project_domain(
    declared: Optional[str], extracted: ProjectDomain
) -> ProjectDomain:
    """Resolve the active domain checklist from optional user hint or extracted type."""
    if not declared:
        return extracted
    lower = declared.strip().lower()
    if any(k in lower for k in ("ecom", "e-com", "store", "shop")):
        return "ecommerce"
    if any(k in lower for k in ("mobile", "ios", "android", "app")):
        return "mobile_app"
    if any(k in lower for k in ("platform", "saas", "software", "dashboard", "portal")):
        return "software_platform"
    if any(k in lower for k in ("web", "site", "portfolio", "landing")):
        return "website"
    return extracted


def assemble_analysis_response(
    *,
    analysis_id: str,
    original_request: str,
    optional_project_type: Optional[str],
    extraction: LLMExtractionOutput,
    mode: Literal["live_gemini", "sample_demo"],
    model_used: Optional[str],
    usage_metadata: Optional[TokenUsageMetadata] = None,
    extra_warnings: Optional[List[str]] = None,
) -> AnalysisResponse:
    """Execute deterministic verification, intelligence analysis, and brief building."""
    warnings: List[str] = list(extra_warnings or [])

    # 1. Convert extracted items & run independent Python verbatim evidence verification.
    raw_reqs = to_domain_requirements(extraction.requirements)
    verified_reqs = verify_all_requirements(original_request, raw_reqs)
    prioritised_reqs = prioritise_requirements(verified_reqs)

    unverified_count = sum(
        1 for r in prioritised_reqs if not r.evidence_verified and r.status != "MISSING"
    )
    if unverified_count > 0:
        warnings.append(
            f"{unverified_count} extracted requirement(s) could not be verified verbatim in the original request and were flagged for human review."
        )

    # 2. Ambiguity & vague-term analysis
    vague_terms = analyze_ambiguity(
        original_request=original_request,
        requirements=prioritised_reqs,
        llm_signals=extraction.vague_term_signals,
    )

    # 3. Domain-specific missing decisions
    domain = _normalize_project_domain(optional_project_type, extraction.project_type)
    missing_decisions = detect_missing_decisions(
        original_request=original_request,
        project_domain=domain,
        requirements=prioritised_reqs,
    )

    # 4. Contradiction candidate detection & reference validation
    contradictions = detect_contradictions(
        original_request=original_request,
        requirements=prioritised_reqs,
        llm_candidates=extraction.contradiction_candidates,
    )

    # 5. Dependency graph & transparent decision prioritisation
    dependencies = analyze_dependencies(prioritised_reqs, missing_decisions)
    prioritised_missing = prioritise_missing_decisions(missing_decisions, dependencies)

    # 6. Clarification questions tied to unresolved decisions, conflicts, and unclear items
    clarification_questions = generate_clarification_questions(
        requirements=prioritised_reqs,
        missing_decisions=prioritised_missing,
        contradictions=contradictions,
    )

    # 7. Deterministic deliverables checklist & project brief
    checklist = build_deliverables_checklist(prioritised_reqs, prioritised_missing)
    project_type_label = optional_project_type or extraction.project_type_label
    generated_brief = build_deterministic_brief(
        project_type=project_type_label,
        project_summary=extraction.project_summary,
        requirements=prioritised_reqs,
        missing_decisions=prioritised_missing,
        clarification_questions=clarification_questions,
        draft_acceptance_criteria_suggestions=extraction.draft_acceptance_criteria_suggestions,
        optional_ai_suggestions=extraction.optional_ai_suggestions,
    )

    counts = compute_counts(
        requirements=prioritised_reqs,
        missing_decisions=prioritised_missing,
        contradictions_count=len(contradictions),
    )

    return AnalysisResponse(
        analysis_id=analysis_id,
        mode=mode,
        model_used=model_used,
        original_request=original_request,
        project_type=project_type_label,
        project_summary=extraction.project_summary.strip(),
        counts=counts,
        requirements=prioritised_reqs,
        missing_decisions=prioritised_missing,
        vague_terms=vague_terms,
        contradictions=contradictions,
        dependencies=dependencies,
        clarification_questions=clarification_questions,
        deliverables_checklist=checklist,
        generated_brief=generated_brief,
        analysis_warnings=warnings,
        usage_metadata=usage_metadata,
    )


def run_analysis_pipeline(
    request: AnalysisRequest,
    settings: Settings,
    extractor: Optional[RequirementExtractor] = None,
    quota_coordinator: Optional[GeminiQuotaCoordinator] = None,
) -> AnalysisResponse:
    """Run live AI extraction + deterministic intelligence pipeline for a submitted request."""
    analysis_id = f"anl_{uuid.uuid4().hex[:12]}"
    log_analysis_event(
        logger,
        event="analysis_started",
        analysis_id=analysis_id,
        char_count=len(request.original_request),
        project_type=request.optional_project_type,
    )

    active_extractor = extractor or GeminiRequirementExtractor(
        settings, quota_coordinator=quota_coordinator
    )
    extracted_tuple = active_extractor.extract(
        request.original_request, request.optional_project_type
    )
    if len(extracted_tuple) == 2:
        extraction, model_used = extracted_tuple  # type: ignore[misc]
        usage_meta = None
    else:
        extraction, model_used, usage_meta = extracted_tuple

    response = assemble_analysis_response(
        analysis_id=analysis_id,
        original_request=request.original_request,
        optional_project_type=request.optional_project_type,
        extraction=extraction,
        mode="live_gemini",
        model_used=model_used,
        usage_metadata=usage_meta,
    )

    log_analysis_event(
        logger,
        event="analysis_completed",
        analysis_id=analysis_id,
        char_count=len(request.original_request),
        project_type=response.project_type,
        detail=(
            f"confirmed={response.counts.confirmed_requirements} "
            f"unclear={response.counts.unclear_requirements} "
            f"missing={response.counts.missing_decisions}"
        ),
    )
    return response
