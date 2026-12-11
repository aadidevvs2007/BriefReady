"""Supabase JWT authentication verification for protected FastAPI routes."""

from __future__ import annotations

from dataclasses import dataclass
import threading
import time
from typing import Any, Callable, Dict, Optional

from fastapi import Depends, Header, HTTPException, status
import httpx
import jwt
from jwt import PyJWKSet
from jwt.exceptions import (
    ExpiredSignatureError,
    InvalidAudienceError,
    InvalidIssuerError,
    InvalidSignatureError,
    PyJWTError,
)

from app.core.config import Settings, get_settings

ALLOWED_ASYMMETRIC_ALGS = {"ES256", "RS256", "EdDSA"}


@dataclass(frozen=True)
class AuthenticatedUser:
    """Verified user identity extracted from a valid Supabase Auth JWT."""

    user_id: str
    email: str
    role: str
    access_token: str


class AuthConfigurationError(Exception):
    """Raised when Supabase Auth verification is not configured."""


class InvalidTokenError(Exception):
    """Raised when the caller token is missing, expired, malformed, or untrusted."""

    def __init__(self, message: str, *, code: str = "INVALID_TOKEN") -> None:
        super().__init__(message)
        self.code = code


class SupabaseJWTVerifier:
    """Verifies Supabase Auth access tokens against project JWKS (or legacy HS256 secret)."""

    def __init__(
        self,
        *,
        supabase_url: str,
        jwt_secret: str = "",
        jwks_ttl_seconds: int = 3600,
        timeout_seconds: float = 8.0,
        jwks_fetcher: Optional[Callable[[str], Dict[str, Any]]] = None,
    ) -> None:
        self.supabase_url = supabase_url.strip().rstrip("/")
        self.jwt_secret = jwt_secret.strip()
        self.jwks_ttl_seconds = max(60, jwks_ttl_seconds)
        self.timeout_seconds = max(1.0, timeout_seconds)
        self._jwks_fetcher = jwks_fetcher
        self._lock = threading.Lock()
        self._cached_jwks: Optional[Dict[str, Any]] = None
        self._cached_at: float = 0.0

    @property
    def expected_issuer(self) -> str:
        return f"{self.supabase_url}/auth/v1"

    @property
    def jwks_url(self) -> str:
        return f"{self.supabase_url}/auth/v1/.well-known/jwks.json"

    def _fetch_jwks(self, force_refresh: bool = False) -> Dict[str, Any]:
        now = time.monotonic()
        with self._lock:
            if (
                not force_refresh
                and self._cached_jwks is not None
                and (now - self._cached_at) < self.jwks_ttl_seconds
            ):
                return self._cached_jwks

        if self._jwks_fetcher is not None:
            data = self._jwks_fetcher(self.jwks_url)
        else:
            try:
                with httpx.Client(timeout=self.timeout_seconds) as client:
                    resp = client.get(self.jwks_url)
                    resp.raise_for_status()
                    data = resp.json()
            except Exception as exc:
                raise AuthConfigurationError(
                    "Unable to retrieve Supabase JWT signing keys."
                ) from exc

        if not isinstance(data, dict) or not isinstance(data.get("keys"), list):
            raise AuthConfigurationError(
                "Supabase JWKS endpoint returned an unexpected payload."
            )

        with self._lock:
            self._cached_jwks = data
            self._cached_at = time.monotonic()
        return data

    def _resolve_asymmetric_key(self, kid: Optional[str]) -> Any:
        jwks_data = self._fetch_jwks(force_refresh=False)
        key_set = PyJWKSet.from_dict(jwks_data)
        if kid:
            for item in key_set.keys:
                if item.key_id == kid:
                    return item.key
            # Refresh once on unknown kid in case Supabase rotated keys
            jwks_data = self._fetch_jwks(force_refresh=True)
            key_set = PyJWKSet.from_dict(jwks_data)
            for item in key_set.keys:
                if item.key_id == kid:
                    return item.key
            raise InvalidTokenError("Token key identifier is not recognized.")

        if len(key_set.keys) == 1:
            return key_set.keys[0].key
        raise InvalidTokenError("Token header is missing a key identifier (kid).")

    def verify_token(self, token: str) -> AuthenticatedUser:
        """Decode and validate signature, expiry, issuer, audience, and subject."""
        if not self.supabase_url:
            raise AuthConfigurationError(
                "Supabase authentication is not configured on the backend."
            )
        if not token or not token.strip():
            raise InvalidTokenError("Authentication token is required.", code="AUTH_REQUIRED")

        try:
            header = jwt.get_unverified_header(token)
        except PyJWTError as exc:
            raise InvalidTokenError("Malformed authentication token.") from exc

        alg = str(header.get("alg") or "").strip()
        if not alg or alg.lower() == "none":
            raise InvalidTokenError("Unsupported token signing algorithm.")

        decode_key: Any
        allowed_algs: list[str]
        if alg in ALLOWED_ASYMMETRIC_ALGS:
            decode_key = self._resolve_asymmetric_key(header.get("kid"))
            allowed_algs = [alg]
        elif alg == "HS256":
            if not self.jwt_secret:
                raise InvalidTokenError(
                    "Symmetric HS256 tokens are rejected when legacy secret verification is disabled."
                )
            decode_key = self.jwt_secret
            allowed_algs = ["HS256"]
        else:
            raise InvalidTokenError("Unsupported authentication token algorithm.")

        try:
            payload = jwt.decode(
                token,
                decode_key,
                algorithms=allowed_algs,
                issuer=self.expected_issuer,
                audience="authenticated",
                options={
                    "require": ["sub", "exp", "aud", "iss"],
                    "verify_signature": True,
                    "verify_exp": True,
                    "verify_iss": True,
                    "verify_aud": True,
                },
            )
        except ExpiredSignatureError as exc:
            raise InvalidTokenError(
                "Your session has expired. Please sign in again.",
                code="TOKEN_EXPIRED",
            ) from exc
        except (InvalidIssuerError, InvalidAudienceError, InvalidSignatureError) as exc:
            raise InvalidTokenError("Invalid authentication credentials.") from exc
        except PyJWTError as exc:
            raise InvalidTokenError("Invalid authentication credentials.") from exc

        sub = str(payload.get("sub") or "").strip()
        if not sub:
            raise InvalidTokenError("Authenticated token is missing a user subject.")

        email = str(payload.get("email") or "").strip()
        role = str(payload.get("role") or "authenticated").strip()
        return AuthenticatedUser(
            user_id=sub,
            email=email,
            role=role,
            access_token=token,
        )


_VERIFIER_LOCK = threading.Lock()
_VERIFIER_CACHE: Dict[tuple[str, str, int, float], SupabaseJWTVerifier] = {}


def get_jwt_verifier(settings: Settings = Depends(get_settings)) -> SupabaseJWTVerifier:
    """Return a cached SupabaseJWTVerifier matching current settings."""
    if not settings.supabase_auth_configured:
        raise AuthConfigurationError(
            "Supabase authentication is not configured on this server."
        )
    key = (
        settings.effective_supabase_url,
        settings.supabase_jwt_secret.strip(),
        settings.supabase_jwks_ttl_seconds,
        settings.supabase_timeout_seconds,
    )
    with _VERIFIER_LOCK:
        verifier = _VERIFIER_CACHE.get(key)
        if verifier is None:
            verifier = SupabaseJWTVerifier(
                supabase_url=key[0],
                jwt_secret=key[1],
                jwks_ttl_seconds=key[2],
                timeout_seconds=key[3],
            )
            _VERIFIER_CACHE[key] = verifier
        return verifier


def extract_bearer_token(authorization: Optional[str]) -> str:
    """Parse Bearer token from Authorization header cleanly."""
    if not authorization or not authorization.strip():
        raise InvalidTokenError("Missing Authorization header.", code="AUTH_REQUIRED")
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise InvalidTokenError("Authorization header must use Bearer token format.")
    return parts[1].strip()


def require_authenticated_user(
    authorization: Optional[str] = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    """FastAPI dependency enforcing valid Supabase Auth user verification."""
    try:
        verifier = get_jwt_verifier(settings)
    except AuthConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "AUTH_NOT_CONFIGURED",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc

    try:
        token = extract_bearer_token(authorization)
        return verifier.verify_token(token)
    except AuthConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "AUTH_VERIFICATION_UNAVAILABLE",
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
    except InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            headers={"WWW-Authenticate": "Bearer"},
            detail={
                "code": exc.code,
                "message": str(exc),
                "preserve_input": True,
            },
        ) from exc
