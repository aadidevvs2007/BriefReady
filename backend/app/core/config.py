"""Application configuration loaded from environment variables."""

from functools import lru_cache
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


SUPPORTED_GEMINI_MODEL_PREFIXES = (
    "gemini-2.5-",
    "gemini-2.0-",
    "gemini-1.5-",
    "gemini-3",
)

SUPPORTED_GEMINI_MODELS = {
    "gemini-2.5-flash",
    "gemini-2.5-pro",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
    "gemini-2.0-flash-lite",
    "gemini-1.5-flash",
    "gemini-1.5-pro",
}


class Settings(BaseSettings):
    """Runtime settings for the BriefReady FastAPI backend."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    gemini_api_key: str = ""
    gemini_model: str = ""
    frontend_origin: str = "http://localhost:3000"
    request_max_chars: int = 12000
    gemini_timeout_seconds: float = 45.0
    gemini_max_retries: int = 2
    app_name: str = "BriefReady API"
    app_version: str = "0.1.0"

    @property
    def cors_origins(self) -> List[str]:
        """Parse comma-separated allowed origins plus local dev defaults."""
        raw = [item.strip() for item in self.frontend_origin.split(",") if item.strip()]
        defaults = ["http://localhost:3000", "http://127.0.0.1:3000"]
        combined: List[str] = []
        for origin in raw + defaults:
            if origin not in combined:
                combined.append(origin)
        return combined


def validate_gemini_configuration(settings: Settings) -> tuple[bool, str]:
    """Verify that GEMINI_API_KEY and a supported GEMINI_MODEL are configured."""
    if not settings.gemini_api_key or not settings.gemini_api_key.strip():
        return (
            False,
            "GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY and GEMINI_MODEL in backend/.env to run live analysis.",
        )

    model_name = settings.gemini_model.strip()
    if not model_name:
        return (
            False,
            "GEMINI_MODEL is not configured on the server. Set GEMINI_MODEL (for example, gemini-2.5-flash) in backend/.env.",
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


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
