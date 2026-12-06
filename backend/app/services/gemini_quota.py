"""Central Gemini global quota, distributed concurrency lease with renewal, and token accounting wrapper."""

import threading
from typing import Callable, Optional, Tuple, TypeVar

from app.core.config import Settings
from app.services.quota_store import (
    QuotaStore,
    seconds_until_next_utc_midnight,
    seconds_until_next_utc_minute,
    utc_date_str,
    utc_minute_str,
)


T = TypeVar("T")


class GlobalQuotaExceededError(Exception):
    """Raised when the global per-minute or daily Gemini budget is exhausted."""

    def __init__(self, message: str, retry_after: int, window: str) -> None:
        super().__init__(message)
        self.retry_after = retry_after
        self.window = window


class ConcurrencyLimitExceededError(Exception):
    """Raised when simultaneous Gemini API requests exceed GEMINI_MAX_CONCURRENT_CALLS."""

    def __init__(self, message: str, retry_after: int = 5) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class GeminiQuotaCoordinator:
    """Enforces distributed concurrency leases (with safe renewal) and atomic minute/daily reservations."""

    CONCURRENCY_BASE_KEY = "briefready:conc:gemini"

    def __init__(self, settings: Settings, store: QuotaStore) -> None:
        self.settings = settings
        self.store = store

    def lease_ttl_seconds(self) -> int:
        """Compute bounded lease TTL safely exceeding single-request timeout."""
        return max(30, int(self.settings.gemini_timeout_seconds) + 30)

    def acquire_lease_with_ttl(self) -> Tuple[str, int]:
        """Acquire a distributed concurrency slot and return (lease_token, ttl_seconds)."""
        ttl = self.lease_ttl_seconds()
        lease_token = self.store.acquire_concurrency_lease(
            base_key=self.CONCURRENCY_BASE_KEY,
            max_concurrent=self.settings.gemini_max_concurrent_calls,
            ttl_seconds=ttl,
        )
        if not lease_token:
            day_str = utc_date_str()
            self.store.increment_metric(day_str, "rate_limit_events")
            self.store.increment_metric(day_str, "blocked_requests")
            raise ConcurrencyLimitExceededError(
                "Analysis service is currently busy processing another request. Please retry in a few seconds.",
                retry_after=5,
            )
        return lease_token, ttl

    def acquire_lease(self) -> str:
        """Acquire a bounded-TTL distributed concurrency slot or fail immediately."""
        lease_token, _ = self.acquire_lease_with_ttl()
        return lease_token

    def start_lease_heartbeat(
        self,
        lease_token: str,
        ttl_seconds: int,
        interval_seconds: Optional[float] = None,
    ) -> Callable[[], None]:
        """Start a daemon heartbeat that renews the concurrency lease while Gemini runs."""
        stop_event = threading.Event()
        lease_lost = threading.Event()
        interval = (
            interval_seconds
            if interval_seconds is not None
            else max(1.0, ttl_seconds / 3.0)
        )

        def _heartbeat_loop() -> None:
            while not stop_event.wait(interval):
                renewed = self.store.renew_concurrency_lease(
                    base_key=self.CONCURRENCY_BASE_KEY,
                    lease_token=lease_token,
                    ttl_seconds=ttl_seconds,
                )
                if not renewed:
                    lease_lost.set()
                    break

        thread = threading.Thread(
            target=_heartbeat_loop,
            name="briefready-lease-heartbeat",
            daemon=True,
        )
        thread.start()

        def _stop() -> None:
            stop_event.set()
            thread.join(timeout=1.0)

        _stop.is_lost = lease_lost.is_set  # type: ignore[attr-defined]
        return _stop

    def ensure_lease_active(
        self,
        lease_token: str,
        ttl_seconds: int,
        stop_heartbeat: Optional[Callable[[], None]] = None,
    ) -> None:
        """Verify and renew the lease before starting/retrying a Gemini attempt."""
        is_lost = getattr(stop_heartbeat, "is_lost", None)
        if callable(is_lost) and is_lost():
            raise ConcurrencyLimitExceededError(
                "Analysis concurrency lease was lost; refusing to retry without an active slot.",
                retry_after=5,
            )
        renewed = self.store.renew_concurrency_lease(
            base_key=self.CONCURRENCY_BASE_KEY,
            lease_token=lease_token,
            ttl_seconds=ttl_seconds,
        )
        if not renewed:
            raise ConcurrencyLimitExceededError(
                "Analysis concurrency lease expired before attempt; please retry safely.",
                retry_after=5,
            )

    def release_lease(self, lease_token: str) -> None:
        """Safely release a held distributed concurrency slot."""
        self.store.release_concurrency_lease(
            base_key=self.CONCURRENCY_BASE_KEY,
            lease_token=lease_token,
        )

    def reserve_provider_attempt(self) -> None:
        """Atomically reserve one global per-minute and UTC-daily Gemini call slot."""
        day_str = utc_date_str()
        min_str = utc_minute_str()
        minute_key = f"briefready:quota:gemini:min:{min_str}"
        day_key = f"briefready:quota:gemini:day:{day_str}"

        result = self.store.reserve_dual_window(
            minute_key=minute_key,
            minute_limit=self.settings.gemini_calls_per_minute,
            minute_ttl=seconds_until_next_utc_minute() + 5,
            day_key=day_key,
            day_limit=self.settings.gemini_daily_call_limit,
            day_ttl=seconds_until_next_utc_midnight() + 60,
        )
        if not result.allowed:
            self.store.increment_metric(day_str, "rate_limit_events")
            self.store.increment_metric(day_str, "blocked_requests")
            if result.violated_window == "day":
                raise GlobalQuotaExceededError(
                    "BriefReady's daily AI analysis capacity has been reached. Please try again tomorrow or preview the built-in Sample Demo presets.",
                    retry_after=result.retry_after,
                    window="day",
                )
            raise GlobalQuotaExceededError(
                "BriefReady is temporarily at per-minute AI capacity. Please wait briefly and try again.",
                retry_after=result.retry_after,
                window="minute",
            )

    def record_attempt_started(self) -> None:
        self.store.increment_metric(utc_date_str(), "gemini_calls_attempted")

    def record_attempt_succeeded(
        self,
        *,
        prompt_tokens: Optional[int],
        output_tokens: Optional[int],
        total_tokens: Optional[int],
    ) -> None:
        day_str = utc_date_str()
        self.store.increment_metric(day_str, "gemini_calls_succeeded")
        if prompt_tokens is None and output_tokens is None and total_tokens is None:
            self.store.increment_metric(day_str, "token_metadata_unavailable")
            return
        if prompt_tokens is not None and prompt_tokens > 0:
            self.store.increment_metric(day_str, "input_tokens", prompt_tokens)
        if output_tokens is not None and output_tokens > 0:
            self.store.increment_metric(day_str, "output_tokens", output_tokens)
        if total_tokens is not None and total_tokens > 0:
            self.store.increment_metric(day_str, "total_tokens", total_tokens)

    def record_attempt_failed(self, *, is_provider_quota_error: bool = False) -> None:
        day_str = utc_date_str()
        self.store.increment_metric(day_str, "gemini_calls_failed")
        if is_provider_quota_error:
            self.store.increment_metric(day_str, "provider_quota_errors")

    def run_with_lease(self, fn: Callable[[], Tuple[T, int]]) -> T:
        """Execute a protected Gemini operation while holding and renewing a concurrency lease."""
        lease, ttl = self.acquire_lease_with_ttl()
        stop_heartbeat = self.start_lease_heartbeat(lease, ttl)
        try:
            result, _ = fn()
            return result
        finally:
            stop_heartbeat()
            self.release_lease(lease)
