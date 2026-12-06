"""Distributed quota and rate-limit storage abstraction (Upstash Redis + local dev store)."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import math
import threading
import time
from typing import Dict, List, Optional, Protocol
import uuid

from upstash_ratelimit import FixedWindow, Ratelimit
from upstash_redis import Redis

from app.core.config import Settings


class QuotaStoreUnavailableError(Exception):
    """Raised when the required distributed Redis store is unconfigured or unreachable."""


@dataclass(frozen=True)
class RateLimitDecision:
    """Outcome of a single rate-limit check."""

    allowed: bool
    limit: int
    remaining: int
    retry_after: int
    reset_epoch: int


@dataclass(frozen=True)
class DualReservationResult:
    """Outcome of an atomic minute + daily quota reservation."""

    allowed: bool
    violated_window: Optional[str]
    retry_after: int
    minute_count: int
    day_count: int


_DUAL_WINDOW_RESERVE_LUA = """
local min_key = KEYS[1]
local day_key = KEYS[2]
local min_limit = tonumber(ARGV[1])
local min_ttl = tonumber(ARGV[2])
local day_limit = tonumber(ARGV[3])
local day_ttl = tonumber(ARGV[4])

local cur_min = tonumber(redis.call("GET", min_key) or "0")
local cur_day = tonumber(redis.call("GET", day_key) or "0")

if cur_day >= day_limit then
    local ttl_day = redis.call("TTL", day_key)
    if ttl_day < 1 then ttl_day = day_ttl end
    return {0, "day", ttl_day, cur_min, cur_day}
end

if cur_min >= min_limit then
    local ttl_min = redis.call("TTL", min_key)
    if ttl_min < 1 then ttl_min = min_ttl end
    return {0, "minute", ttl_min, cur_min, cur_day}
end

local new_min = redis.call("INCR", min_key)
if new_min == 1 or redis.call("TTL", min_key) < 0 then
    redis.call("EXPIRE", min_key, min_ttl)
end

local new_day = redis.call("INCR", day_key)
if new_day == 1 or redis.call("TTL", day_key) < 0 then
    redis.call("EXPIRE", day_key, day_ttl)
end

return {1, "ok", 0, new_min, new_day}
"""

_RELEASE_LEASE_LUA = """
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
end
return 0
"""

_RENEW_LEASE_LUA = """
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("EXPIRE", KEYS[1], tonumber(ARGV[2]))
end
return 0
"""

_FIXED_WINDOW_CHECK_LUA = """
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])

local current = tonumber(redis.call("GET", key) or "0")
if current >= limit then
    local remaining_ttl = redis.call("TTL", key)
    if remaining_ttl < 1 then remaining_ttl = ttl end
    return {0, current, remaining_ttl}
end

local updated = redis.call("INCR", key)
if updated == 1 or redis.call("TTL", key) < 0 then
    redis.call("EXPIRE", key, ttl)
end
local rem_ttl = redis.call("TTL", key)
if rem_ttl < 1 then rem_ttl = ttl end
return {1, updated, rem_ttl}
"""

USAGE_METRIC_NAMES = (
    "accepted_analyses",
    "blocked_requests",
    "rate_limit_events",
    "turnstile_failures",
    "gemini_calls_attempted",
    "gemini_calls_succeeded",
    "gemini_calls_failed",
    "provider_quota_errors",
    "input_tokens",
    "output_tokens",
    "total_tokens",
    "token_metadata_unavailable",
    "demo_requests",
    "brief_rebuild_requests",
)


def utc_date_str(now: Optional[datetime] = None) -> str:
    """Return current UTC calendar date YYYY-MM-DD."""
    dt = now or datetime.now(timezone.utc)
    return dt.strftime("%Y-%m-%d")


def utc_minute_str(now: Optional[datetime] = None) -> str:
    """Return current UTC minute bucket YYYYMMDDHHMM."""
    dt = now or datetime.now(timezone.utc)
    return dt.strftime("%Y%m%d%H%M")


def seconds_until_next_utc_midnight(now: Optional[datetime] = None) -> int:
    """Compute remaining seconds until 00:00:00 UTC the next day."""
    dt = now or datetime.now(timezone.utc)
    tomorrow = (dt + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return max(1, int(math.ceil((tomorrow - dt).total_seconds())))


def seconds_until_next_utc_minute(now: Optional[datetime] = None) -> int:
    """Compute remaining seconds in the current UTC minute."""
    dt = now or datetime.now(timezone.utc)
    return max(1, 60 - dt.second)


class QuotaStore(Protocol):
    """Abstract storage interface for distributed rate limits, quotas, leases, and metrics."""

    backend_name: str

    def ping(self) -> bool:
        ...

    def check_fixed_window(
        self, scope: str, identifier: str, limit: int, window_seconds: int
    ) -> RateLimitDecision:
        ...

    def reserve_dual_window(
        self,
        *,
        minute_key: str,
        minute_limit: int,
        minute_ttl: int,
        day_key: str,
        day_limit: int,
        day_ttl: int,
    ) -> DualReservationResult:
        ...

    def acquire_concurrency_lease(
        self, base_key: str, max_concurrent: int, ttl_seconds: int
    ) -> Optional[str]:
        ...

    def renew_concurrency_lease(
        self, base_key: str, lease_token: str, ttl_seconds: int
    ) -> bool:
        ...

    def release_concurrency_lease(
        self, base_key: str, lease_token: str
    ) -> None:
        ...

    def reserve_one_time_key(
        self, key: str, ttl_seconds: int
    ) -> bool:
        ...

    def increment_metric(
        self, day_str: str, metric: str, amount: int = 1, ttl_seconds: int = 172800
    ) -> None:
        ...

    def get_metrics(self, day_str: str) -> Dict[str, int]:
        ...


class InMemoryQuotaStore:
    """Thread-safe in-memory quota store for local development and unit tests ONLY."""

    backend_name = "in_memory"

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._counters: Dict[str, tuple[int, float]] = {}
        self._leases: Dict[str, tuple[str, float]] = {}

    def ping(self) -> bool:
        return True

    def _cleanup_expired(self, now: float) -> None:
        expired_c = [k for k, (_, exp) in self._counters.items() if exp <= now]
        for k in expired_c:
            del self._counters[k]
        expired_l = [k for k, (_, exp) in self._leases.items() if exp <= now]
        for k in expired_l:
            del self._leases[k]

    def check_fixed_window(
        self, scope: str, identifier: str, limit: int, window_seconds: int
    ) -> RateLimitDecision:
        now = time.time()
        bucket = int(now // max(1, window_seconds))
        key = f"{scope}:{identifier}:{bucket}"
        reset_epoch = (bucket + 1) * max(1, window_seconds)
        retry_after = max(1, int(math.ceil(reset_epoch - now)))

        with self._lock:
            self._cleanup_expired(now)
            current, exp = self._counters.get(key, (0, float(reset_epoch)))
            if current >= limit:
                return RateLimitDecision(
                    allowed=False,
                    limit=limit,
                    remaining=0,
                    retry_after=retry_after,
                    reset_epoch=reset_epoch,
                )
            updated = current + 1
            self._counters[key] = (updated, exp)
            return RateLimitDecision(
                allowed=True,
                limit=limit,
                remaining=max(0, limit - updated),
                retry_after=retry_after,
                reset_epoch=reset_epoch,
            )

    def reserve_dual_window(
        self,
        *,
        minute_key: str,
        minute_limit: int,
        minute_ttl: int,
        day_key: str,
        day_limit: int,
        day_ttl: int,
    ) -> DualReservationResult:
        now = time.time()
        with self._lock:
            self._cleanup_expired(now)
            cur_min, min_exp = self._counters.get(minute_key, (0, now + minute_ttl))
            cur_day, day_exp = self._counters.get(day_key, (0, now + day_ttl))

            if cur_day >= day_limit:
                return DualReservationResult(
                    allowed=False,
                    violated_window="day",
                    retry_after=max(1, int(math.ceil(day_exp - now))),
                    minute_count=cur_min,
                    day_count=cur_day,
                )
            if cur_min >= minute_limit:
                return DualReservationResult(
                    allowed=False,
                    violated_window="minute",
                    retry_after=max(1, int(math.ceil(min_exp - now))),
                    minute_count=cur_min,
                    day_count=cur_day,
                )

            new_min = cur_min + 1
            new_day = cur_day + 1
            self._counters[minute_key] = (new_min, min_exp)
            self._counters[day_key] = (new_day, day_exp)
            return DualReservationResult(
                allowed=True,
                violated_window=None,
                retry_after=0,
                minute_count=new_min,
                day_count=new_day,
            )

    def acquire_concurrency_lease(
        self, base_key: str, max_concurrent: int, ttl_seconds: int
    ) -> Optional[str]:
        now = time.time()
        token = uuid.uuid4().hex
        with self._lock:
            self._cleanup_expired(now)
            for idx in range(max(1, max_concurrent)):
                slot_key = f"{base_key}:slot:{idx}"
                if slot_key not in self._leases:
                    self._leases[slot_key] = (token, now + ttl_seconds)
                    return f"{idx}:{token}"
        return None

    def renew_concurrency_lease(
        self, base_key: str, lease_token: str, ttl_seconds: int
    ) -> bool:
        if ":" not in lease_token:
            return False
        idx_part, token = lease_token.split(":", 1)
        slot_key = f"{base_key}:slot:{idx_part}"
        now = time.time()
        with self._lock:
            self._cleanup_expired(now)
            existing = self._leases.get(slot_key)
            if existing and existing[0] == token:
                self._leases[slot_key] = (token, now + ttl_seconds)
                return True
        return False

    def release_concurrency_lease(
        self, base_key: str, lease_token: str
    ) -> None:
        if ":" not in lease_token:
            return
        idx_part, token = lease_token.split(":", 1)
        slot_key = f"{base_key}:slot:{idx_part}"
        with self._lock:
            existing = self._leases.get(slot_key)
            if existing and existing[0] == token:
                del self._leases[slot_key]

    def reserve_one_time_key(
        self, key: str, ttl_seconds: int
    ) -> bool:
        now = time.time()
        with self._lock:
            self._cleanup_expired(now)
            if key in self._counters:
                return False
            self._counters[key] = (1, now + max(1, ttl_seconds))
            return True

    def increment_metric(
        self, day_str: str, metric: str, amount: int = 1, ttl_seconds: int = 172800
    ) -> None:
        if amount == 0:
            return
        now = time.time()
        key = f"metric:{day_str}:{metric}"
        with self._lock:
            self._cleanup_expired(now)
            cur, exp = self._counters.get(key, (0, now + ttl_seconds))
            self._counters[key] = (cur + amount, exp)

    def get_metrics(self, day_str: str) -> Dict[str, int]:
        now = time.time()
        with self._lock:
            self._cleanup_expired(now)
            return {
                name: self._counters.get(f"metric:{day_str}:{name}", (0, 0.0))[0]
                for name in USAGE_METRIC_NAMES
            }


class UpstashRedisStore:
    """Distributed persistent quota and rate-limit store backed by Upstash Redis."""

    backend_name = "upstash_redis"

    def __init__(self, redis_client: Redis) -> None:
        self._redis = redis_client

    @classmethod
    def from_settings(cls, settings: Settings) -> "UpstashRedisStore":
        client = Redis(
            url=settings.upstash_redis_rest_url.strip(),
            token=settings.upstash_redis_rest_token.strip(),
        )
        return cls(client)

    def ping(self) -> bool:
        try:
            res = self._redis.ping()
            return bool(res)
        except Exception:
            return False

    def check_fixed_window(
        self, scope: str, identifier: str, limit: int, window_seconds: int
    ) -> RateLimitDecision:
        if limit <= 0:
            return RateLimitDecision(
                allowed=False,
                limit=0,
                remaining=0,
                retry_after=max(1, window_seconds),
                reset_epoch=int(time.time() + max(1, window_seconds)),
            )
        try:
            # Use official upstash-ratelimit for standard short windows (<= 1 hour),
            # and atomic Lua for explicit UTC-midnight-aligned daily keys.
            if window_seconds <= 3600:
                limiter = Ratelimit(
                    redis=self._redis,
                    limiter=FixedWindow(max_requests=limit, window=window_seconds),
                    prefix=f"briefready:rl:{scope}",
                )
                resp = limiter.limit(identifier)
                now = time.time()
                retry_after = max(1, int(math.ceil(resp.reset - now)))
                return RateLimitDecision(
                    allowed=bool(resp.allowed),
                    limit=int(resp.limit),
                    remaining=int(resp.remaining),
                    retry_after=retry_after,
                    reset_epoch=int(resp.reset),
                )

            day_key = f"briefready:rl:{scope}:{identifier}:{utc_date_str()}"
            res = self._redis.eval(
                _FIXED_WINDOW_CHECK_LUA,
                keys=[day_key],
                args=[str(limit), str(window_seconds)],
            )
            allowed = int(res[0]) == 1
            count = int(res[1])
            ttl = max(1, int(res[2]))
            return RateLimitDecision(
                allowed=allowed,
                limit=limit,
                remaining=max(0, limit - count),
                retry_after=ttl,
                reset_epoch=int(time.time() + ttl),
            )
        except Exception as exc:
            raise QuotaStoreUnavailableError(
                "Distributed rate-limit store is temporarily unavailable."
            ) from exc

    def reserve_dual_window(
        self,
        *,
        minute_key: str,
        minute_limit: int,
        minute_ttl: int,
        day_key: str,
        day_limit: int,
        day_ttl: int,
    ) -> DualReservationResult:
        try:
            res = self._redis.eval(
                _DUAL_WINDOW_RESERVE_LUA,
                keys=[minute_key, day_key],
                args=[
                    str(minute_limit),
                    str(minute_ttl),
                    str(day_limit),
                    str(day_ttl),
                ],
            )
            allowed = int(res[0]) == 1
            violated = None if allowed else str(res[1])
            retry_after = 0 if allowed else max(1, int(res[2]))
            return DualReservationResult(
                allowed=allowed,
                violated_window=violated,
                retry_after=retry_after,
                minute_count=int(res[3]),
                day_count=int(res[4]),
            )
        except Exception as exc:
            raise QuotaStoreUnavailableError(
                "Distributed quota store is temporarily unavailable."
            ) from exc

    def acquire_concurrency_lease(
        self, base_key: str, max_concurrent: int, ttl_seconds: int
    ) -> Optional[str]:
        token = uuid.uuid4().hex
        try:
            for idx in range(max(1, max_concurrent)):
                slot_key = f"{base_key}:slot:{idx}"
                acquired = self._redis.set(
                    slot_key, token, nx=True, ex=max(1, ttl_seconds)
                )
                if acquired:
                    return f"{idx}:{token}"
            return None
        except Exception as exc:
            raise QuotaStoreUnavailableError(
                "Distributed concurrency store is temporarily unavailable."
            ) from exc

    def renew_concurrency_lease(
        self, base_key: str, lease_token: str, ttl_seconds: int
    ) -> bool:
        if ":" not in lease_token:
            return False
        idx_part, token = lease_token.split(":", 1)
        slot_key = f"{base_key}:slot:{idx_part}"
        try:
            res = self._redis.eval(
                _RENEW_LEASE_LUA,
                keys=[slot_key],
                args=[token, str(max(1, ttl_seconds))],
            )
            return int(res) == 1
        except Exception:
            return False

    def release_concurrency_lease(
        self, base_key: str, lease_token: str
    ) -> None:
        if ":" not in lease_token:
            return
        idx_part, token = lease_token.split(":", 1)
        slot_key = f"{base_key}:slot:{idx_part}"
        try:
            self._redis.eval(_RELEASE_LEASE_LUA, keys=[slot_key], args=[token])
        except Exception:
            # Lease has automatic TTL expiration so release failures fail safely.
            pass

    def reserve_one_time_key(
        self, key: str, ttl_seconds: int
    ) -> bool:
        try:
            acquired = self._redis.set(
                key, "1", nx=True, ex=max(1, ttl_seconds)
            )
            return bool(acquired)
        except Exception as exc:
            raise QuotaStoreUnavailableError(
                "Distributed replay-protection store is temporarily unavailable."
            ) from exc

    def increment_metric(
        self, day_str: str, metric: str, amount: int = 1, ttl_seconds: int = 172800
    ) -> None:
        if amount == 0:
            return
        key = f"briefready:metric:{day_str}:{metric}"
        try:
            new_val = self._redis.incrby(key, amount)
            if new_val == amount:
                self._redis.expire(key, ttl_seconds)
        except Exception:
            # Metrics aggregation must never crash an already-completed user response.
            pass

    def get_metrics(self, day_str: str) -> Dict[str, int]:
        try:
            keys: List[str] = [
                f"briefready:metric:{day_str}:{name}" for name in USAGE_METRIC_NAMES
            ]
            pipe = self._redis.pipeline()
            for key in keys:
                pipe.get(key)
            values = pipe.exec()
            return {
                name: int(val) if val is not None else 0
                for name, val in zip(USAGE_METRIC_NAMES, values)
            }
        except Exception as exc:
            raise QuotaStoreUnavailableError(
                "Unable to retrieve metrics from Upstash Redis."
            ) from exc


_DEV_IN_MEMORY_STORE = InMemoryQuotaStore()
_UPSTASH_STORE_CACHE: Dict[tuple[str, str], UpstashRedisStore] = {}


def get_quota_store(settings: Settings) -> QuotaStore:
    """Return the active QuotaStore; production strictly requires Upstash Redis."""
    if settings.redis_configured:
        cache_key = (
            settings.upstash_redis_rest_url.strip(),
            settings.upstash_redis_rest_token.strip(),
        )
        store = _UPSTASH_STORE_CACHE.get(cache_key)
        if store is None:
            store = UpstashRedisStore.from_settings(settings)
            _UPSTASH_STORE_CACHE[cache_key] = store
        return store

    if settings.is_production:
        raise QuotaStoreUnavailableError(
            "Distributed Upstash Redis quota storage is required in production."
        )

    return _DEV_IN_MEMORY_STORE
