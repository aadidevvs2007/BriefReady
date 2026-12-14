"""FastAPI route definitions for BriefReady with layered quota, rate-limit, and Turnstile protections."""

import hmac
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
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
from app.schemas.analysis import (
    AnalysisRequest,
    AnalysisResponse,
    BriefRebuildRequest,
    BriefRebuildResponse,
)
from app.schemas.projects import (
    CloudProjectRecord,
    ProjectCreateOrUpdateRequest,
    ProjectListResponse,
    ProjectMigrationRequest,
    ProjectMigrationResponse,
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
    ProjectForbiddenError,
    ProjectNotFoundError,
    ProjectStoreUnavailableError,
    ProjectVersionConflictError,
    ReviewIdempotencyConflictError,
    ReviewNotFoundError,
    ReviewUnavailableError,
    ReviewValidationError,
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


@router.api_route("/ready", methods=["GET", "HEAD"])
def readiness_check(
    response: Response, settings: Settings = Depends(get_settings)
) -> dict:
    """Report production security dependency readiness without leaking secrets."""
    redis_reachable = False
    if settings.redis_configured:
        try:
            store = get_quota_store(settings)
            redis_reachable = store.ping()
        except Exception:
            redis_reachable = False

    report = validate_production_readiness(settings, redis_reachable)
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
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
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
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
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
