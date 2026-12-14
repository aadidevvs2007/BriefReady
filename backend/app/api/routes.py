"""FastAPI route definitions for BriefReady with layered quota, rate-limit, and Turnstile protections."""

import hmac
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from fastapi.responses import JSONResponse

from app.core.config import (
    Settings,
    get_settings,
    validate_admin_configuration,
    validate_gemini_configuration,
    validate_production_readiness,
    validate_turnstile_configuration,
)
from app.core.logging import get_logger, log_analysis_event
from app.intelligence.brief_builder import (
    build_deterministic_brief,
    build_deliverables_checklist,
    compute_counts,
)
from app.intelligence.extraction import (
    AIConfigurationError,
    AIProviderError,
    AIProviderQuotaError,
    AIResponseValidationError,
)
from app.intelligence.feedback_decomposer import (
    FeedbackDecomposer,
    GeminiFeedbackDecomposer,
    build_feedback_project_context,
    verify_feedback_proposals,
)
from app.intelligence.feedback_updater import (
    FeedbackRevisionConflictError,
    FeedbackRevisionPlanner,
    FeedbackRevisionPlannerError,
    GeminiFeedbackRevisionPlanner,
    apply_feedback_delta_deterministically,
    build_feedback_update_project_context,
    prepare_feedback_generation_context,
)
from app.schemas.analysis import (
    AnalysisRequest,
    AnalysisResponse,
    BriefRebuildRequest,
    BriefRebuildResponse,
)
from app.schemas.feedback import (
    FeedbackAnalyzeRequest,
    FeedbackAnalyzeResponse,
    FeedbackBatchDetailResponse,
    FeedbackBatchListResponse,
    FeedbackDraftGenerateRequest,
    FeedbackDraftGenerateResponse,
    FeedbackProposalListResponse,
    FeedbackProposalStatus,
    FeedbackProposalTriageRequest,
    FeedbackProposalTriageResponse,
    RevisionCompareResponse,
    RevisionReviewMetadata,
)
from app.schemas.projects import (
    ApproveRevisionRequest,
    CloudProjectRecord,
    DiscardRevisionResponse,
    ManualRevisionCheckpointRequest,
    ProjectCreateOrUpdateRequest,
    ProjectListResponse,
    ProjectMigrationRequest,
    ProjectMigrationResponse,
    ProjectRevisionListResponse,
    ProjectRevisionMutationResponse,
    ProjectRevisionRecord,
    RestoreRevisionRequest,
    UserProfileResponse,
)
from app.schemas.reviews import (
    ClientReviewResponseItem,
    CreateReviewLinkRequest,
    CreateReviewLinkResponse,
    OwnerReviewLinkRecord,
    ProjectReviewLinksListResponse,
    PublicReviewInspectRequest,
    PublicReviewInspectResponse,
    PublicReviewSubmitRequest,
    PublicReviewSubmitResponse,
    ReviewLinkPreviewResponse,
)
from app.services.analyzer import assemble_analysis_response, run_analysis_pipeline
from app.services.auth import AuthenticatedUser, require_authenticated_user
from app.services.example_project import build_example_project_state
from app.services.gemini_quota import (
    ConcurrencyLimitExceededError,
    GeminiQuotaCoordinator,
    GlobalQuotaExceededError,
)
from app.services.project_store import (
    BaseProjectStore,
    FeatureMigrationPendingError,
    FeedbackNotFoundError,
    FeedbackValidationError,
    ProjectForbiddenError,
    ProjectNotFoundError,
    ProjectStoreUnavailableError,
    ProjectVersionConflictError,
    ReviewIdempotencyConflictError,
    ReviewNotFoundError,
    ReviewUnavailableError,
    ReviewValidationError,
    RevisionConflictError,
    RevisionNotFoundError,
    RevisionValidationError,
    get_project_store,
)
from app.services.review_links import hash_review_token
from app.services.quota_store import (
    QuotaStore,
    QuotaStoreUnavailableError,
    get_quota_store,
    utc_date_str,
)
from app.services.rate_limit import (
    ClientRateLimitExceededError,
    UntrustedClientIPHeaderError,
    enforce_analysis_client_rate_limit,
    enforce_auxiliary_rate_limit,
    resolve_client_ip,
)
from app.services.sample_data import (
    SAMPLE_EXTRACTION_FIXTURES,
    SAMPLE_PRESETS,
    SampleRequestPreset,
    find_matching_sample_preset,
)
from app.services.turnstile import (
    TurnstileConfigurationError,
    TurnstileServiceUnavailableError,
    TurnstileVerificationError,
    verify_turnstile_token,
)


router = APIRouter()
logger = get_logger("briefready.api")


def _rate_limit_response(
    *, code: str, message: str, retry_after: int
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        headers={"Retry-After": str(max(1, retry_after))},
        content={
            "detail": {
                "code": code,
                "message": message,
                "retry_after": max(1, retry_after),
                "preserve_input": True,
            }
        },
    )


@router.api_route("/health", methods=["GET", "HEAD"])
def health_check(settings: Settings = Depends(get_settings)) -> dict:
    """Return liveness health and non-secret Gemini/Turnstile/maintenance flags."""
    configured, detail = validate_gemini_configuration(settings)
    turnstile_ok, _ = validate_turnstile_configuration(settings)
    return {
        "status": "ok",
        "service": settings.app_name,
        "version": settings.app_version,
        "app_env": settings.app_env,
        "maintenance_mode": bool(settings.briefready_maintenance_mode),
        "gemini_configured": configured,
        "gemini_model": detail if configured else None,
        "turnstile_enabled": settings.turnstile_enabled,
        "turnstile_ready": turnstile_ok,
        "config_message": None if configured else detail,
    }


def _resolve_optional_cloud_store(
    request: Request, settings: Settings
) -> Optional[BaseProjectStore]:
    """Resolve overridden test store or configured Supabase store without failing offline dev."""
    override = request.app.dependency_overrides.get(get_cloud_store)
    if override is not None:
        return override()
    if not settings.supabase_cloud_configured:
        return None
    try:
        return get_project_store(settings)
    except ProjectStoreUnavailableError:
        return None


def _require_schema_capability(
    store: BaseProjectStore,
    capability_key: str,
    *,
    message: str,
) -> None:
    """Fail closed with 503 FEATURE_MIGRATION_PENDING before Turnstile, quota, or Gemini."""
    caps = store.get_schema_capabilities()
    if not caps.get(capability_key):
        diag_code = str(caps.get("diagnostic_code") or "FEATURE_MIGRATION_PENDING")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "FEATURE_MIGRATION_PENDING",
                "diagnostic_code": diag_code,
                "message": message,
                "preserve_input": True,
            },
        )


@router.api_route("/ready", methods=["GET", "HEAD"])
def readiness_check(
    request: Request,
    response: Response,
    settings: Settings = Depends(get_settings),
) -> dict:
    """Report production security & schema readiness without leaking secrets."""
    redis_reachable = False
    if settings.redis_configured:
        try:
            store = get_quota_store(settings)
            redis_reachable = store.ping()
        except Exception:
            redis_reachable = False

    db_capabilities: Optional[dict] = None
    cloud_store = _resolve_optional_cloud_store(request, settings)
    if cloud_store is not None:
        try:
            db_capabilities = cloud_store.get_schema_capabilities()
        except Exception:
            db_capabilities = {
                "probe_available": False,
                "all_capabilities_ready": False,
                "diagnostic_code": "DATABASE_CAPABILITY_UNREACHABLE",
                "stages": {},
            }

    report = validate_production_readiness(
        settings,
        redis_reachable,
        database_capabilities=db_capabilities,
    )
    if settings.briefready_maintenance_mode or (
        settings.is_production and not report["ready"]
    ):
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return report


@router.get("/api/samples", response_model=list[SampleRequestPreset])
def list_sample_presets() -> list[SampleRequestPreset]:
    """Return illustrative sample project requests for workspace exploration."""
    return SAMPLE_PRESETS


@router.post("/api/analyze", response_model=AnalysisResponse)
def analyze_project_request(
    payload: AnalysisRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> AnalysisResponse | JSONResponse:
    """Run protected live Gemini requirement extraction and deterministic scoping intelligence.

    Processing order:
      1. HTTP body size (enforced by BodySizeLimitMiddleware)
      2. Pydantic schema validation + configured max_request_chars + privacy acknowledgement
      3. Resolve quota store (fail closed in production if Redis is missing/unreachable)
      4. Client IP resolution & per-IP minute/daily rate limiting
      5. Cloudflare Turnstile verification (when enabled / required in production)
      6. Central Gemini quota reservation & concurrency lease acquisition
      7. Single bounded Gemini extraction call & deterministic pipeline
    """
    if len(payload.original_request) > settings.max_request_chars:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "INPUT_TOO_LONG",
                "message": f"Project request exceeds configured limit of {settings.max_request_chars} characters.",
                "preserve_input": True,
            },
        )

    if not payload.privacy_acknowledged:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "PRIVACY_ACKNOWLEDGEMENT_REQUIRED",
                "message": "Please acknowledge the Google Gemini API processing disclosure before submitting a live request.",
                "preserve_input": True,
            },
        )

    try:
        store: QuotaStore = get_quota_store(settings)
        if settings.is_production and not store.ping():
            raise QuotaStoreUnavailableError(
                "Distributed Upstash Redis quota store is unreachable in production."
            )
    except QuotaStoreUnavailableError as exc:
        logger.error("Quota store unavailable: %s", str(exc))
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Rate-limit and quota protection service is temporarily unavailable. Live analysis cannot run until it recovers.",
                "preserve_input": True,
            },
        ) from exc

    # Per-IP rate limiting (before Turnstile & Gemini)
    try:
        client_ip, _ = enforce_analysis_client_rate_limit(request, settings, store)
    except UntrustedClientIPHeaderError as exc:
        store.increment_metric(utc_date_str(), "blocked_requests")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "UNTRUSTED_CLIENT_IP",
                "message": "Unable to verify client connection address.",
                "preserve_input": True,
            },
        ) from exc
    except ClientRateLimitExceededError as exc:
        return _rate_limit_response(
            code="CLIENT_RATE_LIMIT_EXCEEDED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except QuotaStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Rate-limit service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from exc

    # Turnstile server-side verification (before Gemini quota reservation)
    try:
        verify_turnstile_token(
            token=payload.turnstile_token,
            client_ip=client_ip,
            settings=settings,
            store=store,
            expected_action=settings.turnstile_expected_action,
        )
    except QuotaStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Replay-protection store is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from exc
    except TurnstileConfigurationError as exc:
        logger.error("Turnstile misconfiguration: %s", str(exc))
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "TURNSTILE_NOT_CONFIGURED",
                "message": "Bot protection is not properly configured on the server.",
                "preserve_input": True,
            },
        ) from exc
    except TurnstileServiceUnavailableError as exc:
        logger.warning("Turnstile verification unavailable: %s", str(exc))
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "TURNSTILE_UNAVAILABLE",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except TurnstileVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": exc.code,
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc

    # Central Gemini quota & concurrency protection
    quota_coordinator = GeminiQuotaCoordinator(settings, store)
    try:
        result = run_analysis_pipeline(
            payload, settings, quota_coordinator=quota_coordinator
        )
        store.increment_metric(utc_date_str(), "accepted_analyses")
        return result
    except ConcurrencyLimitExceededError as exc:
        return _rate_limit_response(
            code="CONCURRENCY_LIMIT_EXCEEDED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except GlobalQuotaExceededError as exc:
        return _rate_limit_response(
            code="GLOBAL_GEMINI_QUOTA_EXCEEDED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except QuotaStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Distributed quota service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from exc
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
    except AIProviderQuotaError as exc:
        logger.warning("Upstream Gemini provider quota hit.")
        return _rate_limit_response(
            code="PROVIDER_QUOTA_EXHAUSTED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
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
def analyze_illustrative_sample(
    payload: AnalysisRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> AnalysisResponse | JSONResponse:
    """Explicitly labelled sample demonstration mode for built-in illustrative presets.

    Does not call Gemini or consume Gemini quota. Protected by a separate lightweight rate limit.
    """
    try:
        store = get_quota_store(settings)
        enforce_auxiliary_rate_limit(
            request=request,
            settings=settings,
            store=store,
            scope="demo_min",
            limit_per_minute=settings.demo_analyses_per_minute,
        )
    except UntrustedClientIPHeaderError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "UNTRUSTED_CLIENT_IP",
                "message": "Unable to verify client connection address.",
                "preserve_input": True,
            },
        ) from exc
    except ClientRateLimitExceededError as exc:
        return _rate_limit_response(
            code="DEMO_RATE_LIMIT_EXCEEDED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except QuotaStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Rate-limit service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from exc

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
    store.increment_metric(utc_date_str(), "demo_requests")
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
def rebuild_project_brief(
    payload: BriefRebuildRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> BriefRebuildResponse | JSONResponse:
    """Deterministically rebuild brief sections and checklist after human review or confirmed answers."""
    try:
        store = get_quota_store(settings)
        enforce_auxiliary_rate_limit(
            request=request,
            settings=settings,
            store=store,
            scope="rebuild_min",
            limit_per_minute=settings.brief_rebuilds_per_minute,
        )
        store.increment_metric(utc_date_str(), "brief_rebuild_requests")
    except UntrustedClientIPHeaderError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "UNTRUSTED_CLIENT_IP",
                "message": "Unable to verify client connection address.",
                "preserve_input": True,
            },
        ) from exc
    except ClientRateLimitExceededError as exc:
        return _rate_limit_response(
            code="REBUILD_RATE_LIMIT_EXCEEDED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except QuotaStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Rate-limit service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from exc

    brief = build_deterministic_brief(
        project_type=payload.project_type,
        project_summary=payload.project_summary,
        requirements=payload.requirements,
        missing_decisions=payload.missing_decisions,
        clarification_questions=payload.clarification_questions,
        confirmed_client_answers=payload.confirmed_client_answers,
        draft_acceptance_criteria_suggestions=payload.draft_acceptance_criteria_suggestions,
        optional_ai_suggestions=payload.optional_ai_suggestions,
        decision_resolutions=payload.confirmed_decisions,
    )
    checklist = build_deliverables_checklist(
        payload.requirements,
        payload.missing_decisions,
        decision_resolutions=payload.confirmed_decisions,
    )
    counts = compute_counts(
        requirements=payload.requirements,
        missing_decisions=payload.missing_decisions,
        contradictions_count=payload.contradictions_count,
        decision_resolutions=payload.confirmed_decisions,
    )
    return BriefRebuildResponse(
        counts=counts,
        generated_brief=brief,
        deliverables_checklist=checklist,
    )


@router.get("/api/admin/usage")
def get_admin_usage_metrics(
    request: Request,
    x_admin_token: Optional[str] = Header(default=None, alias="X-Admin-Token"),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Owner-only aggregated operational metrics endpoint protected by X-Admin-Token."""
    if request.query_params:
        # Reject query-parameter token attempts explicitly to prevent URL log leakage.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "QUERY_PARAMS_NOT_ALLOWED",
                "message": "Admin authentication must use the X-Admin-Token header, not URL query parameters.",
            },
        )

    admin_ok, admin_msg = validate_admin_configuration(settings)
    if not admin_ok:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ADMIN_USAGE_DISABLED",
                "message": admin_msg,
            },
        )
    expected = settings.admin_usage_token.strip()

    provided = (x_admin_token or "").strip()
    if not provided or not hmac.compare_digest(
        provided.encode("utf-8"), expected.encode("utf-8")
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "UNAUTHORIZED",
                "message": "Valid X-Admin-Token header is required.",
            },
        )

    try:
        store = get_quota_store(settings)
        day_str = utc_date_str()
        metrics = store.get_metrics(day_str)
    except QuotaStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Usage store is currently unavailable.",
            },
        ) from exc

    return {
        "utc_date": day_str,
        "storage_backend": store.backend_name,
        "configured_limits": {
            "gemini_daily_call_limit": settings.gemini_daily_call_limit,
            "gemini_calls_per_minute": settings.gemini_calls_per_minute,
            "gemini_max_concurrent_calls": settings.gemini_max_concurrent_calls,
            "gemini_max_output_tokens": settings.gemini_max_output_tokens,
            "client_analyses_per_minute": settings.client_analyses_per_minute,
            "client_analyses_per_day": settings.client_analyses_per_day,
        },
        "metrics": metrics,
    }


def get_cloud_store(settings: Settings = Depends(get_settings)) -> BaseProjectStore:
    """FastAPI dependency returning SupabaseProjectStore or failing closed with 503."""
    try:
        return get_project_store(settings)
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "CLOUD_STORAGE_NOT_CONFIGURED",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc


def _enforce_project_rate_limit(request: Request, settings: Settings) -> None:
    try:
        quota_store = get_quota_store(settings)
        enforce_auxiliary_rate_limit(
            request=request,
            settings=settings,
            store=quota_store,
            scope="project_ops_min",
            limit_per_minute=settings.project_ops_per_minute,
        )
    except UntrustedClientIPHeaderError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "UNTRUSTED_CLIENT_IP",
                "message": "Unable to verify client connection address.",
                "preserve_input": True,
            },
        ) from exc
    except ClientRateLimitExceededError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(max(1, exc.retry_after))},
            detail={
                "code": "PROJECT_RATE_LIMIT_EXCEEDED",
                "message": str(exc),
                "retry_after": max(1, exc.retry_after),
                "preserve_input": True,
            },
        ) from exc
    except QuotaStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Rate-limit service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from exc


@router.get("/api/auth/me", response_model=UserProfileResponse)
def get_authenticated_profile(
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> UserProfileResponse:
    """Return the verified authenticated user's profile without exposing credentials."""
    _enforce_project_rate_limit(request, settings)
    try:
        return store.ensure_profile(current_user)
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc), "preserve_input": True},
        ) from exc


@router.get("/api/projects", response_model=ProjectListResponse)
def list_user_projects(
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ProjectListResponse:
    """List cloud projects belonging strictly to the authenticated user (zero Gemini calls)."""
    _enforce_project_rate_limit(request, settings)
    try:
        return ProjectListResponse(projects=store.list_projects(current_user))
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc), "preserve_input": True},
        ) from exc


@router.post(
    "/api/projects",
    response_model=CloudProjectRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_user_project(
    payload: ProjectCreateOrUpdateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> CloudProjectRecord:
    """Persist a new scoping project under the verified authenticated owner (zero Gemini calls)."""
    _enforce_project_rate_limit(request, settings)
    project_id = payload.state.analysis.analysis_id.strip()
    if not project_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "INVALID_PROJECT_ID", "message": "Project ID cannot be empty.", "preserve_input": True},
        )
    try:
        return store.save_project(current_user, project_id, payload)
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc), "preserve_input": True},
        ) from exc
    except ProjectVersionConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "VERSION_CONFLICT",
                "message": str(exc),
                "server_project": exc.server_project.model_dump(mode="json")
                if exc.server_project
                else None,
                "preserve_input": True,
            },
        ) from exc
    except RevisionValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": exc.code, "message": str(exc), "preserve_input": True},
        ) from exc
    except FeatureMigrationPendingError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "FEATURE_MIGRATION_PENDING", "message": str(exc), "preserve_input": True},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc), "preserve_input": True},
        ) from exc


@router.post(
    "/api/projects/example",
    response_model=CloudProjectRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_example_project(
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> CloudProjectRecord:
    """Deterministically create a labelled illustrative Example Project with zero Gemini calls."""
    _enforce_project_rate_limit(request, settings)
    example_state = build_example_project_state()
    req = ProjectCreateOrUpdateRequest(
        project_name="Clinic Booking Portal (Illustrative Example)",
        state=example_state,
        expected_version=None,
        is_example=True,
    )
    try:
        return store.save_project(
            current_user, example_state.analysis.analysis_id, req
        )
    except FeatureMigrationPendingError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "FEATURE_MIGRATION_PENDING", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.post("/api/projects/migrate", response_model=ProjectMigrationResponse)
def migrate_local_projects(
    payload: ProjectMigrationRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ProjectMigrationResponse:
    """Idempotently migrate selected localStorage projects into the owner's cloud workspace."""
    _enforce_project_rate_limit(request, settings)
    try:
        return store.migrate_projects(current_user, payload.items)
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc), "preserve_input": True},
        ) from exc


@router.get("/api/projects/{project_id}", response_model=CloudProjectRecord)
def get_user_project(
    project_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> CloudProjectRecord:
    """Retrieve a full cloud project owned by the authenticated user."""
    _enforce_project_rate_limit(request, settings)
    try:
        return store.get_project(current_user, project_id)
    except ProjectNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROJECT_NOT_FOUND", "message": str(exc)},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.put("/api/projects/{project_id}", response_model=CloudProjectRecord)
def update_user_project(
    project_id: str,
    payload: ProjectCreateOrUpdateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> CloudProjectRecord:
    """Save updates to an existing cloud project with optimistic concurrency checks."""
    _enforce_project_rate_limit(request, settings)
    if payload.state.analysis.analysis_id.strip() != project_id.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "PROJECT_ID_MISMATCH",
                "message": "Project path ID does not match payload analysis ID.",
                "preserve_input": True,
            },
        )
    try:
        return store.save_project(current_user, project_id, payload)
    except ProjectNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROJECT_NOT_FOUND", "message": str(exc), "preserve_input": True},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc), "preserve_input": True},
        ) from exc
    except ProjectVersionConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "VERSION_CONFLICT",
                "message": str(exc),
                "server_project": exc.server_project.model_dump(mode="json")
                if exc.server_project
                else None,
                "preserve_input": True,
            },
        ) from exc
    except RevisionValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": exc.code, "message": str(exc), "preserve_input": True},
        ) from exc
    except FeatureMigrationPendingError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "FEATURE_MIGRATION_PENDING", "message": str(exc), "preserve_input": True},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc), "preserve_input": True},
        ) from exc


@router.delete("/api/projects/{project_id}")
def delete_user_project(
    project_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Delete an owned cloud project (zero Gemini calls)."""
    _enforce_project_rate_limit(request, settings)
    try:
        store.delete_project(current_user, project_id)
        return {"deleted": True, "id": project_id}
    except ProjectNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROJECT_NOT_FOUND", "message": str(exc)},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc)},
        ) from exc


def _run_revision_store_action(fn):
    """Map typed revision store errors consistently to HTTP 4xx/503 responses."""
    try:
        return fn()
    except ProjectNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROJECT_NOT_FOUND", "message": str(exc)},
        ) from exc
    except RevisionNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "REVISION_NOT_FOUND", "message": str(exc)},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc)},
        ) from exc
    except RevisionConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": exc.code,
                "message": str(exc),
                "server_project": exc.server_project.model_dump(mode="json")
                if exc.server_project
                else None,
                "preserve_input": True,
            },
        ) from exc
    except ProjectVersionConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": exc.code,
                "message": str(exc),
                "server_project": exc.server_project.model_dump(mode="json")
                if exc.server_project
                else None,
                "preserve_input": True,
            },
        ) from exc
    except RevisionValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": exc.code, "message": str(exc), "preserve_input": True},
        ) from exc
    except FeatureMigrationPendingError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "FEATURE_MIGRATION_PENDING", "message": str(exc), "preserve_input": True},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc), "preserve_input": True},
        ) from exc


@router.get(
    "/api/projects/{project_id}/revisions",
    response_model=ProjectRevisionListResponse,
)
def list_project_revisions(
    project_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ProjectRevisionListResponse:
    """List immutable revision headers for an owned cloud project (zero Gemini calls)."""
    _require_schema_capability(
        store,
        "revisions_ready",
        message="Project revision history is temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    return _run_revision_store_action(
        lambda: store.list_revisions(current_user, project_id)
    )


@router.get(
    "/api/projects/{project_id}/revisions/{revision_id}",
    response_model=ProjectRevisionRecord,
)
def get_project_revision(
    project_id: str,
    revision_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ProjectRevisionRecord:
    """Retrieve a single immutable revision snapshot owned by the authenticated user."""
    _require_schema_capability(
        store,
        "revisions_ready",
        message="Project revision inspection is temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    return _run_revision_store_action(
        lambda: store.get_revision(current_user, project_id, revision_id)
    )


@router.get(
    "/api/projects/{project_id}/revisions/{revision_id}/compare",
    response_model=RevisionCompareResponse,
)
def compare_project_revision(
    project_id: str,
    revision_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> RevisionCompareResponse:
    """Reconstruct an authoritative read-only revision comparison from DB snapshots and lineage."""
    _require_schema_capability(
        store,
        "revision_compare_ready",
        message="Revision comparison is temporarily unavailable until feedback and baseline migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    return _run_revision_store_action(
        lambda: store.get_revision_compare_context(current_user, project_id, revision_id)
    )


@router.post(
    "/api/projects/{project_id}/revisions/checkpoint",
    response_model=ProjectRevisionMutationResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_manual_revision_checkpoint(
    project_id: str,
    payload: ManualRevisionCheckpointRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ProjectRevisionMutationResponse:
    """Create a named approved milestone revision from the saved working state."""
    _require_schema_capability(
        store,
        "revisions_ready",
        message="Revision checkpoints are temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    return _run_revision_store_action(
        lambda: store.create_manual_checkpoint(
            current_user,
            project_id,
            expected_version=payload.expected_version,
            label=payload.label,
        )
    )


@router.post(
    "/api/projects/{project_id}/revisions/{revision_id}/approve",
    response_model=ProjectRevisionMutationResponse,
)
def approve_project_revision(
    project_id: str,
    revision_id: str,
    payload: ApproveRevisionRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ProjectRevisionMutationResponse:
    """Atomically approve a draft revision and promote it to current working state."""
    _require_schema_capability(
        store,
        "revisions_ready",
        message="Draft revision approval is temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    return _run_revision_store_action(
        lambda: store.approve_revision(
            current_user,
            project_id,
            revision_id,
            expected_project_version=payload.expected_project_version,
        )
    )


@router.post(
    "/api/projects/{project_id}/revisions/{revision_id}/discard",
    response_model=DiscardRevisionResponse,
)
def discard_project_revision(
    project_id: str,
    revision_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> DiscardRevisionResponse:
    """Explicitly discard an open draft revision without altering working state."""
    _require_schema_capability(
        store,
        "revisions_ready",
        message="Draft revision discard is temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    revision = _run_revision_store_action(
        lambda: store.discard_revision(current_user, project_id, revision_id)
    )
    return DiscardRevisionResponse(revision=revision)


@router.post(
    "/api/projects/{project_id}/revisions/{revision_id}/restore",
    response_model=ProjectRevisionMutationResponse,
    status_code=status.HTTP_201_CREATED,
)
def restore_project_revision(
    project_id: str,
    revision_id: str,
    payload: RestoreRevisionRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ProjectRevisionMutationResponse:
    """Restore an immutable historical approved revision by creating a new approved revision."""
    _require_schema_capability(
        store,
        "revisions_ready",
        message="Historical revision restoration is temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    return _run_revision_store_action(
        lambda: store.restore_revision(
            current_user,
            project_id,
            revision_id,
            expected_project_version=payload.expected_project_version,
            replace_open_draft=payload.replace_open_draft,
            label=payload.label,
        )
    )


def _enforce_public_review_rate_limit(
    request: Request,
    settings: Settings,
    *,
    scope: str,
    limit_per_minute: int,
) -> tuple[str, QuotaStore]:
    try:
        quota_store = get_quota_store(settings)
        if settings.is_production and not quota_store.ping():
            raise QuotaStoreUnavailableError(
                "Distributed quota protection store is unavailable."
            )
        client_ip = resolve_client_ip(request, settings)
        enforce_auxiliary_rate_limit(
            request=request,
            settings=settings,
            store=quota_store,
            scope=scope,
            limit_per_minute=limit_per_minute,
        )
        return client_ip, quota_store
    except UntrustedClientIPHeaderError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "UNTRUSTED_CLIENT_IP",
                "message": "Unable to verify client connection address.",
                "preserve_input": True,
            },
        ) from exc
    except ClientRateLimitExceededError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(max(1, exc.retry_after))},
            detail={
                "code": "REVIEW_RATE_LIMIT_EXCEEDED",
                "message": str(exc),
                "retry_after": max(1, exc.retry_after),
                "preserve_input": True,
            },
        ) from exc
    except QuotaStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Rate-limit protection service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from exc


@router.get(
    "/api/projects/{project_id}/review-links",
    response_model=ProjectReviewLinksListResponse,
)
def list_project_review_links(
    project_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ProjectReviewLinksListResponse:
    """List review links & client feedback for an owned cloud project (zero raw tokens)."""
    _enforce_project_rate_limit(request, settings)
    try:
        return store.list_review_links(current_user, project_id)
    except ProjectNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROJECT_NOT_FOUND", "message": str(exc)},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.post(
    "/api/projects/{project_id}/review-links/preview",
    response_model=ReviewLinkPreviewResponse,
)
def preview_project_review_link(
    project_id: str,
    payload: CreateReviewLinkRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ReviewLinkPreviewResponse:
    """Preview the exact allowlisted client-facing snapshot without creating a share link."""
    _enforce_project_rate_limit(request, settings)
    try:
        return store.preview_review_link(current_user, project_id, payload)
    except ProjectNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROJECT_NOT_FOUND", "message": str(exc)},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.post(
    "/api/projects/{project_id}/review-links",
    response_model=CreateReviewLinkResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_project_review_link(
    project_id: str,
    payload: CreateReviewLinkRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> CreateReviewLinkResponse:
    """Issue a scoped 256-bit client review link over an allowlisted immutable snapshot."""
    _enforce_project_rate_limit(request, settings)
    try:
        result = store.create_review_link(current_user, project_id, payload)
        logger.info(
            "client_review_link_created project_id=%s review_id=%s snapshot_version=%s",
            project_id,
            result.review_link.id,
            result.review_link.snapshot_version,
        )
        return result
    except ProjectNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROJECT_NOT_FOUND", "message": str(exc)},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.post(
    "/api/projects/{project_id}/review-links/{review_id}/revoke",
    response_model=OwnerReviewLinkRecord,
)
def revoke_project_review_link(
    project_id: str,
    review_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> OwnerReviewLinkRecord:
    """Revoke an active client review link immediately."""
    _enforce_project_rate_limit(request, settings)
    try:
        revoked = store.revoke_review_link(current_user, project_id, review_id)
        logger.info(
            "client_review_link_revoked project_id=%s review_id=%s",
            project_id,
            review_id,
        )
        return revoked
    except (ProjectNotFoundError, ReviewNotFoundError) as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "REVIEW_NOT_FOUND", "message": str(exc)},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.post(
    "/api/projects/{project_id}/review-links/{review_id}/responses/{response_id}/applied",
    response_model=ClientReviewResponseItem,
)
def mark_client_review_response_applied(
    project_id: str,
    review_id: str,
    response_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> ClientReviewResponseItem:
    """Record that an owner explicitly applied a specific client response into Decision Ledger."""
    _enforce_project_rate_limit(request, settings)
    try:
        return store.mark_review_response_applied(
            current_user, project_id, review_id, response_id
        )
    except (ProjectNotFoundError, ReviewNotFoundError) as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "REVIEW_RESPONSE_NOT_FOUND", "message": str(exc)},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.post("/api/public/reviews/inspect", response_model=PublicReviewInspectResponse)
def inspect_public_client_review(
    payload: PublicReviewInspectRequest,
    request: Request,
    response: Response,
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> PublicReviewInspectResponse:
    """Redeem a 256-bit capability token for one allowlisted immutable review snapshot."""
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    _enforce_public_review_rate_limit(
        request,
        settings,
        scope="public_review_read_min",
        limit_per_minute=settings.public_review_reads_per_minute,
    )
    token_hash = hash_review_token(payload.token)
    try:
        return store.get_public_review(token_hash)
    except ReviewUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "REVIEW_UNAVAILABLE", "message": str(exc)},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.post("/api/public/reviews/respond", response_model=PublicReviewSubmitResponse)
def submit_public_client_review_feedback(
    payload: PublicReviewSubmitRequest,
    request: Request,
    response: Response,
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> PublicReviewSubmitResponse:
    """Persist an unauthenticated client's approval, change request, or item comment safely."""
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    client_ip, quota_store = _enforce_public_review_rate_limit(
        request,
        settings,
        scope="public_review_write_min",
        limit_per_minute=settings.public_review_writes_per_minute,
    )

    review_allowed_actions = [settings.turnstile_review_action]
    if settings.turnstile_review_allow_legacy_analyze_transition:
        logger.warning(
            "TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION is enabled: /api/public/reviews/respond temporarily accepts legacy action alongside review action."
        )
        review_allowed_actions.append(settings.turnstile_expected_action)

    try:
        verify_turnstile_token(
            token=payload.turnstile_token,
            client_ip=client_ip,
            settings=settings,
            store=quota_store,
            expected_action=settings.turnstile_review_action,
            allowed_actions=review_allowed_actions,
        )
    except QuotaStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Replay-protection store is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from exc
    except TurnstileConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "TURNSTILE_NOT_CONFIGURED",
                "message": "Bot protection is not properly configured on the server.",
                "preserve_input": True,
            },
        ) from exc
    except TurnstileServiceUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "TURNSTILE_UNAVAILABLE",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except TurnstileVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": exc.code,
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc

    token_hash = hash_review_token(payload.token)
    try:
        result = store.submit_public_review(token_hash, payload)
        logger.info(
            "public_client_review_submitted review_id=%s response_type=%s duplicate=%s",
            result.response.review_link_id,
            result.response.response_type,
            result.duplicate,
        )
        return result
    except ReviewUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "REVIEW_UNAVAILABLE", "message": str(exc), "preserve_input": True},
        ) from exc
    except ReviewValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": exc.code, "message": str(exc), "preserve_input": True},
        ) from exc
    except ReviewIdempotencyConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": exc.code, "message": str(exc), "preserve_input": True},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc), "preserve_input": True},
        ) from exc


def get_feedback_decomposer_override() -> Optional[FeedbackDecomposer]:
    """Dependency hook allowing deterministic offline test overrides for feedback analysis."""
    return None


def get_feedback_revision_planner_override() -> Optional[FeedbackRevisionPlanner]:
    """Dependency hook allowing deterministic offline test overrides for Phase 3 revision planning."""
    return None


def _enforce_owner_ai_guards(
    request: Request,
    settings: Settings,
    *,
    privacy_acknowledged: bool,
    turnstile_token: Optional[str],
    disclosure_message: str,
) -> tuple[str, QuotaStore]:
    """Enforce privacy acknowledgement, Redis health, per-IP rate limits, and Turnstile for owner AI triggers."""
    if not privacy_acknowledged:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "PRIVACY_ACKNOWLEDGEMENT_REQUIRED",
                "message": disclosure_message,
                "preserve_input": True,
            },
        )

    try:
        quota_store: QuotaStore = get_quota_store(settings)
        if settings.is_production and not quota_store.ping():
            raise QuotaStoreUnavailableError(
                "Distributed Upstash Redis quota store is unreachable in production."
            )
    except QuotaStoreUnavailableError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Rate-limit and quota protection service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from None

    try:
        client_ip, _ = enforce_analysis_client_rate_limit(request, settings, quota_store)
    except UntrustedClientIPHeaderError:
        quota_store.increment_metric(utc_date_str(), "blocked_requests")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "UNTRUSTED_CLIENT_IP",
                "message": "Unable to verify client connection address.",
                "preserve_input": True,
            },
        ) from None
    except ClientRateLimitExceededError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(max(1, exc.retry_after))},
            detail={
                "code": "CLIENT_RATE_LIMIT_EXCEEDED",
                "message": str(exc),
                "retry_after": max(1, exc.retry_after),
                "preserve_input": True,
            },
        ) from exc
    except QuotaStoreUnavailableError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Rate-limit service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from None

    try:
        verify_turnstile_token(
            token=turnstile_token,
            client_ip=client_ip,
            settings=settings,
            store=quota_store,
            expected_action=settings.turnstile_expected_action,
        )
    except QuotaStoreUnavailableError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Replay-protection store is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from None
    except TurnstileConfigurationError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "TURNSTILE_NOT_CONFIGURED",
                "message": "Bot protection is not properly configured on the server.",
                "preserve_input": True,
            },
        ) from None
    except TurnstileServiceUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "TURNSTILE_UNAVAILABLE",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from None
    except TurnstileVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": exc.code,
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc

    return client_ip, quota_store


def _run_feedback_store_action(fn):
    """Map typed Phase 2 feedback store errors consistently to HTTP 4xx/503 responses."""
    try:
        return fn()
    except ProjectNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "PROJECT_NOT_FOUND", "message": str(exc), "preserve_input": True},
        ) from exc
    except RevisionNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "REVISION_NOT_FOUND", "message": str(exc), "preserve_input": True},
        ) from exc
    except FeedbackNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "FEEDBACK_NOT_FOUND", "message": str(exc), "preserve_input": True},
        ) from exc
    except ProjectForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "PROJECT_FORBIDDEN", "message": str(exc), "preserve_input": True},
        ) from exc
    except (RevisionConflictError, ProjectVersionConflictError) as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": exc.code,
                "message": str(exc),
                "server_project": exc.server_project.model_dump(mode="json")
                if exc.server_project
                else None,
                "preserve_input": True,
            },
        ) from exc
    except (FeedbackValidationError, RevisionValidationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": exc.code, "message": str(exc), "preserve_input": True},
        ) from exc
    except FeatureMigrationPendingError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "FEATURE_MIGRATION_PENDING", "message": str(exc), "preserve_input": True},
        ) from exc
    except ProjectStoreUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "CLOUD_STORAGE_UNAVAILABLE", "message": str(exc), "preserve_input": True},
        ) from exc


@router.post(
    "/api/projects/{project_id}/feedback/analyze",
    response_model=FeedbackAnalyzeResponse,
    status_code=status.HTTP_201_CREATED,
)
def analyze_project_feedback(
    project_id: str,
    payload: FeedbackAnalyzeRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
    decomposer_override: Optional[FeedbackDecomposer] = Depends(
        get_feedback_decomposer_override
    ),
) -> FeedbackAnalyzeResponse | JSONResponse:
    """Explicit owner-triggered Gemini decomposition of selected client review responses."""
    _require_schema_capability(
        store,
        "feedback_analysis_ready",
        message="Client feedback analysis is temporarily unavailable until required database migrations finish.",
    )
    _, quota_store = _enforce_owner_ai_guards(
        request,
        settings,
        privacy_acknowledged=payload.privacy_acknowledged,
        turnstile_token=payload.turnstile_token,
        disclosure_message=(
            "Please acknowledge the Google Gemini API processing disclosure before analysing client feedback."
        ),
    )

    project = _run_feedback_store_action(lambda: store.get_project(current_user, project_id))
    selected_responses = _run_feedback_store_action(
        lambda: store.get_project_review_responses_for_analysis(
            current_user, project_id, payload.response_ids
        )
    )
    if not project.current_revision_id or not project.state_hash:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "INVALID_REVISION_STATE",
                "message": "Project revision baseline must be initialized before analysing feedback.",
                "preserve_input": True,
            },
        )

    quota_coordinator = GeminiQuotaCoordinator(settings, quota_store)
    decomposer = decomposer_override or GeminiFeedbackDecomposer(
        settings, quota_coordinator=quota_coordinator
    )
    project_context = build_feedback_project_context(project)

    try:
        decomposition, model_name, usage_meta = decomposer.decompose(
            project_context=project_context,
            selected_responses=selected_responses,
        )
    except ConcurrencyLimitExceededError as exc:
        return _rate_limit_response(
            code="CONCURRENCY_LIMIT_EXCEEDED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except GlobalQuotaExceededError as exc:
        return _rate_limit_response(
            code="GLOBAL_GEMINI_QUOTA_EXCEEDED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except QuotaStoreUnavailableError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Distributed quota service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from None
    except AIConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "GEMINI_NOT_CONFIGURED",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except AIProviderQuotaError as exc:
        return _rate_limit_response(
            code="PROVIDER_QUOTA_EXHAUSTED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except AIResponseValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "code": "INVALID_MODEL_RESPONSE",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except AIProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "code": "GEMINI_PROVIDER_ERROR",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc

    verification = verify_feedback_proposals(
        project=project,
        selected_responses=selected_responses,
        candidates=decomposition.proposals,
    )

    result = _run_feedback_store_action(
        lambda: store.create_feedback_batch(
            current_user,
            project_id,
            base_revision_id=project.current_revision_id or "",
            base_project_version=project.version,
            base_state_hash=project.state_hash or "",
            model_name=model_name,
            usage_metadata=usage_meta,
            selected_responses=selected_responses,
            proposals=verification.proposals,
            rejected_ungrounded_count=len(
                verification.rejected_unknown_response_candidates
            ),
        )
    )
    quota_store.increment_metric(utc_date_str(), "accepted_analyses")
    logger.info(
        "feedback_analysis_completed project_id=%s batch_id=%s selected_count=%d proposal_count=%d verified_count=%d rejected_unknown=%d",
        project_id,
        result.batch.id,
        len(selected_responses),
        result.batch.proposal_count,
        result.batch.verified_count,
        result.rejected_ungrounded_count,
    )
    return result


@router.get(
    "/api/projects/{project_id}/feedback/batches",
    response_model=FeedbackBatchListResponse,
)
def list_project_feedback_batches(
    project_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> FeedbackBatchListResponse:
    """List completed feedback analysis batches for an owned project (zero Gemini calls)."""
    _require_schema_capability(
        store,
        "feedback_analysis_ready",
        message="Client feedback history is temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    return _run_feedback_store_action(
        lambda: store.list_feedback_batches(current_user, project_id)
    )


@router.get(
    "/api/projects/{project_id}/feedback/batches/{batch_id}",
    response_model=FeedbackBatchDetailResponse,
)
def get_project_feedback_batch(
    project_id: str,
    batch_id: str,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> FeedbackBatchDetailResponse:
    """Retrieve a single feedback analysis batch with source comments and proposals (zero Gemini calls)."""
    _require_schema_capability(
        store,
        "feedback_analysis_ready",
        message="Client feedback batch details are temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    return _run_feedback_store_action(
        lambda: store.get_feedback_batch(current_user, project_id, batch_id)
    )


@router.get(
    "/api/projects/{project_id}/feedback/proposals",
    response_model=FeedbackProposalListResponse,
)
def list_project_feedback_proposals(
    project_id: str,
    request: Request,
    batch_id: Optional[str] = Query(default=None, min_length=4, max_length=128),
    proposal_status: Optional[FeedbackProposalStatus] = Query(default=None, alias="status"),
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> FeedbackProposalListResponse:
    """List feedback proposals for an owned cloud project (zero Gemini calls)."""
    _require_schema_capability(
        store,
        "feedback_analysis_ready",
        message="Feedback proposals are temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    return _run_feedback_store_action(
        lambda: store.list_feedback_proposals(
            current_user, project_id, batch_id=batch_id, status=proposal_status
        )
    )


@router.patch(
    "/api/projects/{project_id}/feedback/proposals/{proposal_id}",
    response_model=FeedbackProposalTriageResponse,
)
def triage_project_feedback_proposal(
    project_id: str,
    proposal_id: str,
    payload: FeedbackProposalTriageRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
) -> FeedbackProposalTriageResponse:
    """Record owner accept, edit, or reject decision on an atomic proposal (zero Gemini calls)."""
    _require_schema_capability(
        store,
        "feedback_analysis_ready",
        message="Feedback proposal triage is temporarily unavailable until required database migrations finish.",
    )
    _enforce_project_rate_limit(request, settings)
    proposal = _run_feedback_store_action(
        lambda: store.triage_feedback_proposal(
            current_user, project_id, proposal_id, payload
        )
    )
    logger.info(
        "feedback_proposal_triaged project_id=%s proposal_id=%s owner_status=%s",
        project_id,
        proposal_id,
        proposal.owner_status,
    )
    return FeedbackProposalTriageResponse(proposal=proposal)


@router.post(
    "/api/projects/{project_id}/feedback/batches/{batch_id}/generate-draft",
    response_model=FeedbackDraftGenerateResponse,
    status_code=status.HTTP_201_CREATED,
)
def generate_draft_from_feedback_batch(
    project_id: str,
    batch_id: str,
    payload: FeedbackDraftGenerateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(require_authenticated_user),
    store: BaseProjectStore = Depends(get_cloud_store),
    settings: Settings = Depends(get_settings),
    planner_override: Optional[FeedbackRevisionPlanner] = Depends(
        get_feedback_revision_planner_override
    ),
) -> FeedbackDraftGenerateResponse | JSONResponse:
    """Explicit owner-triggered Phase 3 update: apply accepted/edited feedback proposals into a new draft revision."""
    _require_schema_capability(
        store,
        "feedback_draft_ready",
        message="Brief draft generation from feedback is temporarily unavailable until required database migrations finish.",
    )
    _, quota_store = _enforce_owner_ai_guards(
        request,
        settings,
        privacy_acknowledged=payload.privacy_acknowledged,
        turnstile_token=payload.turnstile_token,
        disclosure_message=(
            "Please acknowledge the Google Gemini API processing disclosure before generating an updated brief draft."
        ),
    )

    project = _run_feedback_store_action(lambda: store.get_project(current_user, project_id))
    batch_detail = _run_feedback_store_action(
        lambda: store.get_feedback_batch(current_user, project_id, batch_id)
    )
    revisions_res = _run_feedback_store_action(
        lambda: store.list_revisions(current_user, project_id)
    )
    base_revision = _run_feedback_store_action(
        lambda: store.get_revision(
            current_user, project_id, batch_detail.batch.base_revision_id
        )
    )
    review_links_res = _run_feedback_store_action(
        lambda: store.list_review_links(current_user, project_id)
    )

    try:
        prepared = prepare_feedback_generation_context(
            project=project,
            batch_detail=batch_detail,
            base_revision=base_revision,
            revisions=revisions_res.revisions,
            review_links=review_links_res.review_links,
            expected_project_version=payload.expected_project_version,
            selected_proposal_ids=payload.selected_proposal_ids,
            replace_existing_draft=payload.replace_existing_draft,
            allow_stale_batch_rebase=payload.allow_stale_batch_rebase,
            user_id=current_user.user_id,
        )
    except FeedbackRevisionConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": exc.code,
                "message": str(exc),
                "server_project": exc.server_project.model_dump(mode="json")
                if exc.server_project
                else None,
                "preserve_input": True,
            },
        ) from exc
    except FeedbackRevisionPlannerError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={
                "code": exc.code,
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc

    quota_coordinator = GeminiQuotaCoordinator(settings, quota_store)
    planner = planner_override or GeminiFeedbackRevisionPlanner(
        settings, quota_coordinator=quota_coordinator
    )
    project_context = build_feedback_update_project_context(prepared.project)

    try:
        delta, model_name, usage_meta = planner.plan(
            project_context=project_context,
            eligible_proposals=prepared.eligible_proposals,
        )
    except ConcurrencyLimitExceededError as exc:
        return _rate_limit_response(
            code="CONCURRENCY_LIMIT_EXCEEDED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except GlobalQuotaExceededError as exc:
        return _rate_limit_response(
            code="GLOBAL_GEMINI_QUOTA_EXCEEDED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except QuotaStoreUnavailableError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "QUOTA_STORE_UNAVAILABLE",
                "message": "Distributed quota service is temporarily unavailable.",
                "preserve_input": True,
            },
        ) from None
    except AIConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "GEMINI_NOT_CONFIGURED",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except AIProviderQuotaError as exc:
        return _rate_limit_response(
            code="PROVIDER_QUOTA_EXHAUSTED",
            message=str(exc),
            retry_after=exc.retry_after,
        )
    except AIResponseValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "code": "INVALID_MODEL_RESPONSE",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except AIProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "code": "GEMINI_PROVIDER_ERROR",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc

    # Revalidate baseline state immediately before deterministic application & persistence
    latest_project = _run_feedback_store_action(
        lambda: store.get_project(current_user, project_id)
    )
    if (
        latest_project.version != prepared.project.version
        or latest_project.state_hash != prepared.project.state_hash
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "STALE_DRAFT",
                "message": "Project working state changed while generating the updated brief draft.",
                "server_project": latest_project.model_dump(mode="json"),
                "preserve_input": True,
            },
        )

    try:
        applied = apply_feedback_delta_deterministically(
            prepared=prepared, delta=delta
        )
    except AIResponseValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={
                "code": "INVALID_MODEL_RESPONSE",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except FeedbackRevisionPlannerError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={
                "code": exc.code,
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc

    draft_label = payload.label or applied.revision_summary[:200]
    review_metadata = RevisionReviewMetadata(
        batch_id=batch_id,
        revision_summary=applied.revision_summary,
        applied_proposal_ids=list(applied.applied_proposal_ids),
        skipped_proposals=list(applied.skipped_proposals),
        skipped_operations=list(applied.skipped_operations),
        reapproval_decision_ids=list(applied.reapproval_decision_ids),
        deliverable_changes=list(applied.deliverable_changes),
        warnings=list(applied.warnings),
        source_snapshot_warnings=list(applied.source_snapshot_warnings),
        model_used=model_name,
        readiness_before=applied.readiness_before,
        readiness_after=applied.readiness_after,
        generated_at=applied.generated_at,
        stale_batch_rebase_used=applied.stale_batch_rebase_used,
    )
    revision_record = _run_feedback_store_action(
        lambda: store.create_feedback_revision_draft(
            current_user,
            project_id,
            batch_id=batch_id,
            proposal_ids=applied.applied_proposal_ids,
            base_project_version=prepared.project.version,
            base_state_hash=prepared.project.state_hash or "",
            snapshot_schema_version=1,
            snapshot_state=applied.next_state,
            label=draft_label,
            replace_existing_draft=payload.replace_existing_draft,
            snapshot_project_name=applied.next_state.projectTitle
            or prepared.project.project_name,
            review_metadata=review_metadata.model_dump(mode="json"),
        )
    )
    quota_store.increment_metric(utc_date_str(), "accepted_analyses")
    logger.info(
        "feedback_revision_draft_created project_id=%s batch_id=%s revision_id=%s applied_count=%d skipped_count=%d",
        project_id,
        batch_id,
        revision_record.id,
        len(applied.applied_proposal_ids),
        len(applied.skipped_proposals),
    )
    return FeedbackDraftGenerateResponse(
        revision=revision_record,
        revision_summary=applied.revision_summary,
        applied_proposal_ids=applied.applied_proposal_ids,
        skipped_proposals=applied.skipped_proposals,
        skipped_operations=applied.skipped_operations,
        added_requirement_ids=applied.added_requirement_ids,
        modified_requirement_ids=applied.modified_requirement_ids,
        removed_requirement_ids=applied.removed_requirement_ids,
        deliverable_changes=applied.deliverable_changes,
        readiness_before=applied.readiness_before,
        readiness_after=applied.readiness_after,
        reapproval_decision_ids=applied.reapproval_decision_ids,
        brief_merge_conflicts=applied.brief_merge_conflicts,
        warnings=applied.warnings,
        model_used=model_name,
        usage_metadata=usage_meta,
    )
