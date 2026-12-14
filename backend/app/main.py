"""FastAPI application entry point with body-size, trusted-host, CORS, and security headers."""

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.routes import router
from app.core.config import Settings, get_settings
from app.core.logging import get_logger

_startup_logger = get_logger("briefready.app")


class BodySizeLimitMiddleware(BaseHTTPMiddleware):
    """Enforce MAX_REQUEST_BODY_BYTES on Content-Length and streamed request bodies."""

    def __init__(self, app, max_body_bytes: int) -> None:
        super().__init__(app)
        self.max_body_bytes = max_body_bytes

    async def dispatch(self, request: Request, call_next):
        content_length = request.headers.get("content-length")
        if content_length is not None:
            try:
                if int(content_length) > self.max_body_bytes:
                    return JSONResponse(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        content={
                            "detail": {
                                "code": "PAYLOAD_TOO_LARGE",
                                "message": f"Request body exceeds maximum size of {self.max_body_bytes} bytes.",
                                "preserve_input": True,
                            }
                        },
                    )
            except ValueError:
                return JSONResponse(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    content={
                        "detail": {
                            "code": "INVALID_CONTENT_LENGTH",
                            "message": "Invalid Content-Length header.",
                        }
                    },
                )

        if request.method in {"POST", "PUT", "PATCH"}:
            body = await request.body()
            if len(body) > self.max_body_bytes:
                return JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={
                        "detail": {
                            "code": "PAYLOAD_TOO_LARGE",
                            "message": f"Request body exceeds maximum size of {self.max_body_bytes} bytes.",
                            "preserve_input": True,
                        }
                    },
                )

        return await call_next(request)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach standard security response headers to all HTTP responses."""

    def __init__(self, app, is_production: bool = False) -> None:
        super().__init__(app)
        self.is_production = is_production

    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault(
            "Referrer-Policy", "strict-origin-when-cross-origin"
        )
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        forwarded_proto = (
            request.headers.get("x-forwarded-proto", "")
            .split(",")[0]
            .strip()
            .lower()
        )
        if self.is_production and (
            request.url.scheme == "https" or forwarded_proto == "https"
        ):
            response.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            )
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
            response.headers.setdefault("Pragma", "no-cache")
        if request.url.path.startswith("/api/public/reviews"):
            response.headers["Referrer-Policy"] = "no-referrer"
            response.headers["X-Robots-Tag"] = "noindex, nofollow"
        return response


class MaintenanceModeMiddleware(BaseHTTPMiddleware):
    """Block normal API traffic before route handlers while controlled maintenance is enabled."""

    _ALLOWED_PATHS = frozenset({"/health", "/ready"})
    _DEFAULT_MESSAGE = (
        "BriefReady is temporarily unavailable for scheduled maintenance. Please try again shortly."
    )

    def __init__(self, app, settings: Settings) -> None:
        super().__init__(app)
        self.settings = settings

    async def dispatch(self, request: Request, call_next):
        if (
            self.settings.briefready_maintenance_mode
            and request.method != "OPTIONS"
            and not (
                request.url.path in self._ALLOWED_PATHS
                and request.method in {"GET", "HEAD"}
            )
        ):
            custom = self.settings.briefready_maintenance_message.strip()
            msg = custom[:240] if custom else self._DEFAULT_MESSAGE
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                headers={
                    "Retry-After": "120",
                    "Cache-Control": "no-store",
                },
                content={
                    "detail": {
                        "code": "MAINTENANCE_MODE",
                        "message": msg,
                        "preserve_input": True,
                    }
                },
            )
        return await call_next(request)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI instance."""
    active_settings = settings or get_settings()
    if active_settings.turnstile_review_allow_legacy_analyze_transition:
        _startup_logger.warning(
            "TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=true is active. Disable this transition flag immediately after updating the frontend."
        )
    app = FastAPI(
        title=active_settings.app_name,
        version=active_settings.app_version,
        description=(
            "Evidence-grounded AI project-scoping intelligence platform that converts "
            "informal client requests into structured, editable project briefs."
        ),
        docs_url=None if active_settings.is_production else "/docs",
        redoc_url=None if active_settings.is_production else "/redoc",
        openapi_url=None if active_settings.is_production else "/openapi.json",
    )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        """Prevent unhandled internal stack traces or secret leakage in HTTP responses."""
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "detail": {
                    "code": "INTERNAL_SERVER_ERROR",
                    "message": "An unexpected internal error occurred. Your input has been preserved.",
                    "preserve_input": True,
                }
            },
        )

    app.add_middleware(MaintenanceModeMiddleware, settings=active_settings)

    if active_settings.allowed_hosts_list:
        app.add_middleware(
            TrustedHostMiddleware,
            allowed_hosts=active_settings.allowed_hosts_list,
        )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=active_settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-Admin-Token"],
        expose_headers=["Retry-After"],
    )

    app.add_middleware(
        BodySizeLimitMiddleware,
        max_body_bytes=active_settings.max_request_body_bytes,
    )
    app.add_middleware(
        SecurityHeadersMiddleware,
        is_production=active_settings.is_production,
    )

    app.include_router(router)
    return app


app = create_app()
