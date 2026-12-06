"""Secure client-IP extraction, ipaddress validation, HMAC hashing, and per-IP rate limiting."""

import hashlib
import hmac
import ipaddress
from typing import Optional
from fastapi import Request

from app.core.config import Settings
from app.services.quota_store import (
    QuotaStore,
    seconds_until_next_utc_midnight,
    utc_date_str,
)


class ClientRateLimitExceededError(Exception):
    """Raised when a visitor exceeds per-minute or daily IP limits."""

    def __init__(self, message: str, retry_after: int, window: str) -> None:
        super().__init__(message)
        self.retry_after = retry_after
        self.window = window


class UntrustedClientIPHeaderError(Exception):
    """Raised in trusted-proxy mode when CF-Connecting-IP is missing or not a valid IP address."""


def validate_ip_address(raw_value: str) -> Optional[str]:
    """Validate and normalize an IPv4/IPv6 literal using Python's ipaddress module."""
    candidate = raw_value.strip()
    if not candidate:
        return None
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def resolve_client_ip(request: Request, settings: Settings) -> str:
    """Resolve visitor IP safely for Render's Cloudflare edge vs. local development.

    In production / trusted-proxy mode behind Render's Cloudflare edge:
      - Only `CF-Connecting-IP` is trusted and must parse via `ipaddress.ip_address`.
      - Caller-supplied `X-Forwarded-For` and `True-Client-IP` are NOT trusted as fallbacks.
      - Missing or malformed `CF-Connecting-IP` fails safely via `UntrustedClientIPHeaderError`.

    In local development (`APP_ENV != 'production'` and `TRUST_PROXY_HEADERS=false`):
      - Proxy headers are ignored; the direct socket peer address is used.
    """
    if settings.is_production or settings.trust_proxy_headers:
        cf_connecting_ip = request.headers.get("cf-connecting-ip", "")
        validated = validate_ip_address(cf_connecting_ip)
        if validated is None:
            raise UntrustedClientIPHeaderError(
                "Missing or invalid trusted client IP header."
            )
        return validated

    socket_ip = (
        request.client.host if request.client and request.client.host else "unknown"
    )
    validated_socket = validate_ip_address(socket_ip)
    if validated_socket is not None:
        return validated_socket
    return socket_ip


def hash_client_ip(client_ip: str, hmac_secret: str) -> str:
    """Derive a non-reversible keyed HMAC-SHA256 identifier for rate limiting."""
    digest = hmac.new(
        hmac_secret.encode("utf-8"),
        client_ip.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return digest[:32]


def enforce_analysis_client_rate_limit(
    request: Request, settings: Settings, store: QuotaStore
) -> tuple[str, str]:
    """Enforce per-minute and UTC-daily per-IP rate limits for live /api/analyze.

    Returns (resolved_client_ip, hmac_client_hash).
    """
    client_ip = resolve_client_ip(request, settings)
    client_hash = hash_client_ip(client_ip, settings.get_hmac_secret())
    day_str = utc_date_str()

    # Check daily per-IP limit first so minute counters aren't burned if daily is exhausted
    daily_ttl = seconds_until_next_utc_midnight()
    day_decision = store.check_fixed_window(
        scope="analyze_day",
        identifier=client_hash,
        limit=settings.client_analyses_per_day,
        window_seconds=daily_ttl,
    )
    if not day_decision.allowed:
        store.increment_metric(day_str, "rate_limit_events")
        store.increment_metric(day_str, "blocked_requests")
        raise ClientRateLimitExceededError(
            "Daily analysis request limit reached for your connection. Please try again after the UTC daily reset.",
            retry_after=day_decision.retry_after,
            window="day",
        )

    minute_decision = store.check_fixed_window(
        scope="analyze_min",
        identifier=client_hash,
        limit=settings.client_analyses_per_minute,
        window_seconds=60,
    )
    if not minute_decision.allowed:
        store.increment_metric(day_str, "rate_limit_events")
        store.increment_metric(day_str, "blocked_requests")
        raise ClientRateLimitExceededError(
            "Too many analysis requests from your connection. Please wait briefly before retrying.",
            retry_after=minute_decision.retry_after,
            window="minute",
        )

    return client_ip, client_hash


def enforce_auxiliary_rate_limit(
    *,
    request: Request,
    settings: Settings,
    store: QuotaStore,
    scope: str,
    limit_per_minute: int,
) -> None:
    """Enforce separate lightweight rate limits for non-Gemini endpoints (demo/rebuild)."""
    client_ip = resolve_client_ip(request, settings)
    client_hash = hash_client_ip(client_ip, settings.get_hmac_secret())
    decision = store.check_fixed_window(
        scope=scope,
        identifier=client_hash,
        limit=limit_per_minute,
        window_seconds=60,
    )
    if not decision.allowed:
        day_str = utc_date_str()
        store.increment_metric(day_str, "rate_limit_events")
        store.increment_metric(day_str, "blocked_requests")
        raise ClientRateLimitExceededError(
            "Rate limit exceeded for this endpoint. Please wait briefly before retrying.",
            retry_after=decision.retry_after,
            window="minute",
        )
