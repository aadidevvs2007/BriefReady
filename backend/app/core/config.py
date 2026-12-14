"""Application configuration and production security validation."""

from functools import lru_cache
import secrets
from typing import Dict, List, Literal
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


SUPPORTED_GEMINI_MODEL_PREFIXES = (
    "gemini-2.5-",
    "gemini-2.0-",
    "gemini-1.5-",
    "gemini-3",
)

SUPPORTED_GEMINI_MODELS = {
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-2.5-flash",
    "gemini-2.5-pro",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
    "gemini-2.0-flash-lite",
    "gemini-1.5-flash",
    "gemini-1.5-pro",
}

MIN_SECRET_LENGTH = 32
_DEV_EPHEMERAL_HMAC_SECRET = secrets.token_hex(32)


class Settings(BaseSettings):
    """Runtime settings for the BriefReady FastAPI backend."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: Literal["development", "test", "production"] = "development"
    app_name: str = "BriefReady API"
    app_version: str = "0.2.0"

    # Gemini API configuration
    gemini_api_key: str = ""
    gemini_model: str = ""
    gemini_daily_call_limit: int = 10
    gemini_calls_per_minute: int = 2
    gemini_max_concurrent_calls: int = 1
    gemini_max_output_tokens: int = 4096
    gemini_max_retries: int = 0
    gemini_timeout_seconds: float = 180.0

    # Client/IP rate limiting
    client_analyses_per_minute: int = 3
    client_analyses_per_day: int = 10
    demo_analyses_per_minute: int = 12
    brief_rebuilds_per_minute: int = 20

    # Input and HTTP body bounds
    max_request_chars: int = 12000
    max_request_body_bytes: int = 65536

    # Upstash Redis REST credentials
    upstash_redis_rest_url: str = ""
    upstash_redis_rest_token: str = ""

    # HMAC secret for privacy-preserving IP hashing
    rate_limit_hmac_secret: str = ""

    # Cloudflare Turnstile bot protection
    turnstile_enabled: bool = False
    turnstile_secret_key: str = ""
    turnstile_allowed_hostnames: str = "localhost,127.0.0.1"
    turnstile_expected_action: str = "briefready_analyze"
    turnstile_review_action: str = "briefready_review"
    turnstile_review_allow_legacy_analyze_transition: bool = False
    turnstile_timeout_seconds: float = 5.0

    # Owner-only usage endpoint authentication
    admin_usage_token: str = ""

    # CORS, host validation & reverse proxy settings
    frontend_origin: str = "http://localhost:3000"
    allowed_hosts: str = "localhost,127.0.0.1"
    trust_proxy_headers: bool = False

    # Operations & staged rollout hardening
    briefready_maintenance_mode: bool = False
    briefready_maintenance_message: str = ""
    schema_capability_cache_ttl_seconds: float = 15.0

    # Supabase Auth & Cloud Persistence settings
    supabase_url: str = ""
    supabase_publishable_key: str = ""
    supabase_anon_key: str = ""
    supabase_secret_key: str = ""
    supabase_jwt_secret: str = ""
    supabase_jwks_ttl_seconds: int = 3600
    supabase_timeout_seconds: float = 8.0
    project_ops_per_minute: int = 120
    public_review_reads_per_minute: int = 30
    public_review_writes_per_minute: int = 10

    @field_validator("app_env", mode="before")
    @classmethod
    def normalize_app_env(cls, value: str) -> str:
        """Normalize APP_ENV case-insensitively."""
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @property
    def is_production(self) -> bool:
        """Return True when running in production mode."""
        return self.app_env == "production"

    @property
    def request_max_chars(self) -> int:
        """Backward-compatible alias for max_request_chars."""
        return self.max_request_chars

    @property
    def effective_max_retries(self) -> int:
        """Cap controlled retries at most once to protect Free Tier quota."""
        return max(0, min(1, self.gemini_max_retries))

    @property
    def redis_configured(self) -> bool:
        """Return True when both Upstash Redis REST URL and token are set."""
        return bool(
            self.upstash_redis_rest_url.strip()
            and self.upstash_redis_rest_token.strip()
        )

    @property
    def effective_supabase_url(self) -> str:
        """Normalized Supabase project base URL without trailing slash."""
        return self.supabase_url.strip().rstrip("/")

    @property
    def effective_supabase_apikey(self) -> str:
        """Public publishable or legacy anon API key used with user Bearer JWTs under RLS."""
        return (
            self.supabase_publishable_key.strip()
            or self.supabase_anon_key.strip()
        )

    @property
    def supabase_auth_configured(self) -> bool:
        """Return True when Supabase Auth JWT verification can operate."""
        return bool(self.effective_supabase_url)

    @property
    def supabase_cloud_configured(self) -> bool:
        """Return True when Supabase PostgREST + Auth cloud persistence can operate."""
        return bool(self.effective_supabase_url and self.effective_supabase_apikey)

    @property
    def supabase_review_gateway_configured(self) -> bool:
        """Return True when the server-only Supabase Secret API key for review RPCs is configured."""
        return bool(self.effective_supabase_url and self.supabase_secret_key.strip())

    @property
    def cors_origins(self) -> List[str]:
        """Parse allowed CORS origins without allowing wildcards in production."""
        raw = [
            item.strip().rstrip("/")
            for item in self.frontend_origin.split(",")
            if item.strip()
        ]
        if self.is_production:
            return [origin for origin in raw if origin != "*"]

        defaults = ["http://localhost:3000", "http://127.0.0.1:3000"]
        combined: List[str] = []
        for origin in raw + defaults:
            if origin != "*" and origin not in combined:
                combined.append(origin)
        return combined

    @property
    def allowed_hosts_list(self) -> List[str]:
        """Parse trusted Host header entries."""
        hosts = [
            item.strip().lower()
            for item in self.allowed_hosts.split(",")
            if item.strip()
        ]
        if self.is_production:
            return [h for h in hosts if h != "*"]
        for local_host in ("localhost", "127.0.0.1", "testserver"):
            if local_host not in hosts:
                hosts.append(local_host)
        return hosts

    @property
    def turnstile_hostnames_list(self) -> List[str]:
        """Parse allowed Turnstile widget hostnames."""
        return [
            item.strip().lower()
            for item in self.turnstile_allowed_hostnames.split(",")
            if item.strip()
        ]

    def get_hmac_secret(self) -> str:
        """Return configured HMAC secret, enforcing >= 32 chars in production."""
        configured = self.rate_limit_hmac_secret.strip()
        if self.is_production:
            if len(configured) < MIN_SECRET_LENGTH:
                raise ValueError(
                    f"RATE_LIMIT_HMAC_SECRET is required and must be at least {MIN_SECRET_LENGTH} characters in production."
                )
            return configured
        if configured:
            return configured
        return _DEV_EPHEMERAL_HMAC_SECRET


def validate_gemini_configuration(settings: Settings) -> tuple[bool, str]:
    """Verify that GEMINI_API_KEY and a supported GEMINI_MODEL are configured."""
    if not settings.gemini_api_key or not settings.gemini_api_key.strip():
        return (
            False,
            "GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY and GEMINI_MODEL to run live analysis.",
        )

    model_name = settings.gemini_model.strip()
    if not model_name:
        return (
            False,
            "GEMINI_MODEL is not configured on the server. Set GEMINI_MODEL (for example, gemini-3.5-flash-lite).",
        )

    normalized = model_name.removeprefix("models/")
    is_known = normalized in SUPPORTED_GEMINI_MODELS or normalized.startswith(
        SUPPORTED_GEMINI_MODEL_PREFIXES
    )
    if not is_known:
        return (
            False,
            f"Configured GEMINI_MODEL '{model_name}' is not a recognized supported Gemini model.",
        )

    return True, normalized


def validate_turnstile_configuration(settings: Settings) -> tuple[bool, str]:
    """Verify Turnstile configuration; production requires Turnstile enabled with secrets."""
    if settings.is_production and not settings.turnstile_enabled:
        return (
            False,
            "TURNSTILE_ENABLED must be true in production to protect live Gemini analysis.",
        )

    if settings.turnstile_enabled:
        if not settings.turnstile_secret_key.strip():
            return (
                False,
                "TURNSTILE_SECRET_KEY is missing while Turnstile protection is required.",
            )
        if not settings.turnstile_hostnames_list:
            return (
                False,
                "TURNSTILE_ALLOWED_HOSTNAMES must list at least one hostname.",
            )
        expected_action = settings.turnstile_expected_action.strip()
        review_action = settings.turnstile_review_action.strip()
        if not expected_action:
            return (
                False,
                "TURNSTILE_EXPECTED_ACTION must be configured.",
            )
        if not review_action:
            return (
                False,
                "TURNSTILE_REVIEW_ACTION must be configured.",
            )
        if expected_action == review_action:
            return (
                False,
                "TURNSTILE_EXPECTED_ACTION and TURNSTILE_REVIEW_ACTION must be distinct so analysis and public-review verification remain isolated.",
            )

    return True, "ok"


def validate_admin_configuration(settings: Settings) -> tuple[bool, str]:
    """Verify ADMIN_USAGE_TOKEN presence and minimum length in production."""
    token = settings.admin_usage_token.strip()
    if not token:
        return False, "ADMIN_USAGE_TOKEN is not configured."
    if settings.is_production and len(token) < MIN_SECRET_LENGTH:
        return (
            False,
            f"ADMIN_USAGE_TOKEN must be at least {MIN_SECRET_LENGTH} characters in production.",
        )
    return True, "ok"


def validate_review_gateway_configuration(settings: Settings) -> tuple[bool, str]:
    """Verify SUPABASE_URL and server-only SUPABASE_SECRET_KEY for public review RPCs."""
    if not settings.effective_supabase_url:
        return False, "SUPABASE_URL is required for the public client review gateway."
    if not settings.supabase_secret_key.strip():
        return (
            False,
            "SUPABASE_SECRET_KEY is required in production for server-authenticated review RPC calls.",
        )
    return True, "ok"


def validate_production_readiness(
    settings: Settings,
    redis_reachable: bool,
    database_capabilities: Dict[str, object] | None = None,
) -> Dict[str, object]:
    """Evaluate overall production security readiness without leaking secrets."""
    gemini_ok, gemini_msg = validate_gemini_configuration(settings)
    turnstile_ok, turnstile_msg = validate_turnstile_configuration(settings)
    redis_ok = (not settings.is_production) or (
        settings.redis_configured and redis_reachable
    )
    hmac_value = settings.rate_limit_hmac_secret.strip()
    hmac_ok = (not settings.is_production) or (len(hmac_value) >= MIN_SECRET_LENGTH)
    admin_ok_flag, admin_msg = validate_admin_configuration(settings)
    admin_ok = (not settings.is_production) or admin_ok_flag
    review_gateway_flag, review_gateway_msg = validate_review_gateway_configuration(
        settings
    )
    review_gateway_ok = (not settings.is_production) or review_gateway_flag
    cors_ok = (not settings.is_production) or bool(settings.cors_origins)
    hosts_ok = (not settings.is_production) or bool(settings.allowed_hosts_list)
    maintenance_active = bool(settings.briefready_maintenance_mode)

    db_schema_ok = True
    migration_012_ready: bool | None = None
    db_schema_check_value: bool | None = None
    capability_flags: Dict[str, bool] = {}
    if database_capabilities is not None:
        migration_012_ready = bool(database_capabilities.get("probe_available"))
        db_schema_ok = bool(database_capabilities.get("all_capabilities_ready"))
        db_schema_check_value = db_schema_ok
        raw_stages = database_capabilities.get("stages")
        if isinstance(raw_stages, dict):
            capability_flags = {str(k): bool(v) for k, v in raw_stages.items()}

    missing_or_unready: List[str] = []
    if maintenance_active:
        missing_or_unready.append(
            "Service is temporarily in controlled maintenance mode."
        )
    if not gemini_ok:
        missing_or_unready.append(gemini_msg)
    if not turnstile_ok:
        missing_or_unready.append(turnstile_msg)
    if settings.is_production and not settings.redis_configured:
        missing_or_unready.append(
            "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required in production."
        )
    elif settings.is_production and not redis_reachable:
        missing_or_unready.append("Configured Upstash Redis store is unreachable.")
    if not hmac_ok:
        missing_or_unready.append(
            f"RATE_LIMIT_HMAC_SECRET is required and must be at least {MIN_SECRET_LENGTH} characters in production."
        )
    if not admin_ok:
        missing_or_unready.append(admin_msg)
    if not review_gateway_ok:
        missing_or_unready.append(review_gateway_msg)
    if not cors_ok:
        missing_or_unready.append("FRONTEND_ORIGIN must specify non-wildcard origin(s) in production.")
    if not hosts_ok:
        missing_or_unready.append("ALLOWED_HOSTS must specify trusted host(s) in production.")
    if settings.is_production and database_capabilities is not None and not db_schema_ok:
        diag_code = str(
            database_capabilities.get("diagnostic_code") or "FEATURE_MIGRATION_PENDING"
        )
        missing_or_unready.append(
            f"Database schema capabilities are incomplete ({diag_code}). Apply pending migrations and reload PostgREST schema cache."
        )

    ready = (
        not maintenance_active
        and gemini_ok
        and turnstile_ok
        and redis_ok
        and hmac_ok
        and admin_ok
        and review_gateway_ok
        and cors_ok
        and hosts_ok
        and ((not settings.is_production) or db_schema_ok)
    )

    payload: Dict[str, object] = {
        "ready": ready,
        "maintenance_mode": maintenance_active,
        "app_env": settings.app_env,
        "checks": {
            "gemini_configured": gemini_ok,
            "turnstile_ready": turnstile_ok,
            "redis_configured": settings.redis_configured,
            "redis_reachable": redis_reachable if settings.redis_configured else None,
            "hmac_secret_configured": hmac_ok if settings.is_production else bool(hmac_value),
            "admin_usage_configured": admin_ok_flag,
            "review_gateway_configured": review_gateway_flag,
            "cors_configured": cors_ok,
            "allowed_hosts_configured": hosts_ok,
            "supabase_auth_configured": settings.supabase_auth_configured,
            "supabase_cloud_configured": settings.supabase_cloud_configured,
            "database_schema_ready": db_schema_check_value,
            "migration_012_ready": migration_012_ready,
        },
        "issues": missing_or_unready,
    }
    if capability_flags:
        payload["capabilities"] = capability_flags
    return payload


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
