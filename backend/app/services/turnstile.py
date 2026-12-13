"""Cloudflare Turnstile server-side token verification and atomic replay protection."""

import hashlib
import hmac
from typing import Optional, Sequence
import httpx

from app.core.config import Settings, validate_turnstile_configuration
from app.core.logging import get_logger
from app.services.quota_store import QuotaStore, utc_date_str

logger = get_logger("briefready.turnstile")


CLOUDFLARE_SITEVERIFY_URL = (
    "https://challenges.cloudflare.com/turnstile/v0/siteverify"
)
MAX_TURNSTILE_TOKEN_CHARS = 2048
TURNSTILE_REPLAY_TTL_SECONDS = 300  # 5 minutes matching Turnstile token validity


class TurnstileConfigurationError(Exception):
    """Raised when production Turnstile secrets or settings are missing."""


class TurnstileVerificationError(Exception):
    """Raised when a visitor's Turnstile token is missing, invalid, expired, or mismatched."""

    def __init__(self, message: str, code: str = "TURNSTILE_FAILED") -> None:
        super().__init__(message)
        self.code = code


class TurnstileServiceUnavailableError(Exception):
    """Raised when Cloudflare Siteverify cannot be reached or times out."""


def hash_turnstile_token(token: str, hmac_secret: str) -> str:
    """Derive a keyed HMAC-SHA256 digest of a Turnstile token without storing the raw token."""
    return hmac.new(
        hmac_secret.encode("utf-8"),
        token.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def verify_turnstile_token(
    *,
    token: Optional[str],
    client_ip: Optional[str],
    settings: Settings,
    store: QuotaStore,
    expected_action: Optional[str] = None,
    allowed_actions: Optional[Sequence[str]] = None,
    http_client: Optional[httpx.Client] = None,
) -> None:
    """Verify a Cloudflare Turnstile token via Siteverify and enforce atomic replay protection."""
    config_ok, config_msg = validate_turnstile_configuration(settings)
    if not config_ok:
        raise TurnstileConfigurationError(config_msg)

    if not settings.turnstile_enabled:
        return

    day_str = utc_date_str()
    cleaned_token = (token or "").strip()
    if not cleaned_token:
        store.increment_metric(day_str, "turnstile_failures")
        store.increment_metric(day_str, "blocked_requests")
        raise TurnstileVerificationError(
            "Human verification is required before running live analysis.",
            code="TURNSTILE_TOKEN_MISSING",
        )

    if len(cleaned_token) > MAX_TURNSTILE_TOKEN_CHARS:
        store.increment_metric(day_str, "turnstile_failures")
        store.increment_metric(day_str, "blocked_requests")
        raise TurnstileVerificationError(
            "Verification token exceeded allowed size.",
            code="TURNSTILE_TOKEN_INVALID",
        )

    form_data = {
        "secret": settings.turnstile_secret_key.strip(),
        "response": cleaned_token,
    }
    if client_ip and client_ip not in {"unknown", "testclient"}:
        form_data["remoteip"] = client_ip

    try:
        if http_client is not None:
            resp = http_client.post(CLOUDFLARE_SITEVERIFY_URL, data=form_data)
        else:
            with httpx.Client(timeout=settings.turnstile_timeout_seconds) as client:
                resp = client.post(CLOUDFLARE_SITEVERIFY_URL, data=form_data)
    except (httpx.TimeoutException, httpx.RequestError) as exc:
        store.increment_metric(day_str, "turnstile_failures")
        raise TurnstileServiceUnavailableError(
            "Human verification service is temporarily unreachable. Please try again."
        ) from exc

    if resp.status_code != 200:
        store.increment_metric(day_str, "turnstile_failures")
        raise TurnstileServiceUnavailableError(
            "Human verification service returned an unexpected status."
        )

    try:
        payload = resp.json()
    except ValueError as exc:
        store.increment_metric(day_str, "turnstile_failures")
        raise TurnstileServiceUnavailableError(
            "Human verification service returned an invalid response."
        ) from exc

    if not payload.get("success", False):
        error_codes = payload.get("error-codes") or []
        store.increment_metric(day_str, "turnstile_failures")
        store.increment_metric(day_str, "blocked_requests")
        if "timeout-or-duplicate" in error_codes:
            raise TurnstileVerificationError(
                "Verification token expired or was already used. Please complete the challenge again.",
                code="TURNSTILE_TOKEN_EXPIRED",
            )
        raise TurnstileVerificationError(
            "Human verification failed. Please complete the challenge and try again.",
            code="TURNSTILE_TOKEN_INVALID",
        )

    hostname = str(payload.get("hostname", "")).strip().lower()
    allowed_hosts = settings.turnstile_hostnames_list
    if not hostname or hostname not in allowed_hosts:
        store.increment_metric(day_str, "turnstile_failures")
        store.increment_metric(day_str, "blocked_requests")
        raise TurnstileVerificationError(
            "Verification token hostname does not match an allowed application domain.",
            code="TURNSTILE_HOSTNAME_MISMATCH",
        )

    action = str(payload.get("action", "")).strip()
    if allowed_actions is not None:
        resolved_allowed_actions = [
            item.strip() for item in allowed_actions if item and item.strip()
        ]
    else:
        single_expected = (
            expected_action
            if expected_action is not None
            else settings.turnstile_expected_action
        ).strip()
        resolved_allowed_actions = [single_expected] if single_expected else []

    if not resolved_allowed_actions:
        raise TurnstileConfigurationError(
            "Expected Turnstile verification action is not configured."
        )
    if action not in resolved_allowed_actions:
        store.increment_metric(day_str, "turnstile_failures")
        store.increment_metric(day_str, "blocked_requests")
        raise TurnstileVerificationError(
            "Verification token action mismatch.",
            code="TURNSTILE_ACTION_MISMATCH",
        )
    if (
        len(resolved_allowed_actions) > 1
        and expected_action is not None
        and action != expected_action.strip()
    ):
        logger.warning(
            "Legacy Turnstile transition action accepted on endpoint expecting '%s'; disable TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION after frontend rollout.",
            expected_action.strip(),
        )

    # Application-level atomic one-time replay guard (SET NX + 5-min TTL)
    try:
        hmac_secret = settings.get_hmac_secret()
    except ValueError as exc:
        raise TurnstileConfigurationError(str(exc)) from exc

    token_digest = hash_turnstile_token(cleaned_token, hmac_secret)
    replay_key = f"briefready:turnstile:used:{token_digest}"
    reserved = store.reserve_one_time_key(replay_key, TURNSTILE_REPLAY_TTL_SECONDS)
    if not reserved:
        store.increment_metric(day_str, "turnstile_failures")
        store.increment_metric(day_str, "blocked_requests")
        raise TurnstileVerificationError(
            "Verification token has already been used. Please complete the challenge again.",
            code="TURNSTILE_TOKEN_EXPIRED",
        )
