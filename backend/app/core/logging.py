"""Privacy-safe logging helpers that avoid logging confidential client request text or secrets."""

import logging
import re
from typing import Iterable, Optional


_SECRET_PATTERNS = (
    (re.compile(r"AIza[0-9A-Za-z\-_]{8,}"), "[REDACTED_KEY]"),
    (re.compile(r"\bsb_secret_[0-9A-Za-z\-_]{8,}"), "[REDACTED_SECRET]"),
    (re.compile(r"(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*"), "Bearer [REDACTED]"),
    (
        re.compile(r"(?i)([?&](?:key|api_key|token|secret)=)[^&\s\"']+"),
        r"\1[REDACTED]",
    ),
    (
        re.compile(
            r"(?i)(\b(?:api[_-]?key|authorization|x-admin-token|token|secret)\b\s*[:=]\s*)[^\s,;\"']+"
        ),
        r"\1[REDACTED]",
    ),
)


def sanitize_log_text(
    raw_value: Optional[str],
    *,
    secret_values: Iterable[str] = (),
    user_text: Optional[str] = None,
    max_length: int = 240,
) -> str:
    """Redact secrets and user-submitted text, normalize whitespace, and truncate for logs."""
    if not raw_value:
        return ""
    cleaned = re.sub(r"[\r\n\t]+", " ", str(raw_value)).strip()

    for secret in secret_values:
        s = (secret or "").strip()
        if s and s in cleaned:
            cleaned = cleaned.replace(s, "[REDACTED_SECRET]")

    if user_text:
        candidates = [user_text.strip()]
        for part in re.split(r"[\r\n]+", user_text):
            stripped = part.strip()
            if len(stripped) >= 16:
                candidates.append(stripped)
        for candidate in candidates:
            if len(candidate) >= 12 and candidate in cleaned:
                cleaned = cleaned.replace(candidate, "[REDACTED_USER_TEXT]")

    for pattern, replacement in _SECRET_PATTERNS:
        cleaned = pattern.sub(replacement, cleaned)

    if max_length > 3 and len(cleaned) > max_length:
        return f"{cleaned[: max_length - 3]}..."
    return cleaned[:max_length]


def get_logger(name: str = "briefready") -> logging.Logger:
    """Return a configured logger with a consistent non-verbose format."""
    logger = logging.getLogger(name)
    if not logger.handlers:
        handler = logging.StreamHandler()
        formatter = logging.Formatter(
            "%(asctime)s [%(levelname)s] %(name)s: %(message)s"
        )
        handler.setFormatter(formatter)
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
    logger.propagate = False
    return logger


def log_analysis_event(
    logger: logging.Logger,
    event: str,
    analysis_id: str,
    char_count: int,
    project_type: Optional[str] = None,
    detail: Optional[str] = None,
) -> None:
    """Log analysis metadata without ever emitting raw request contents."""
    safe_detail = f" detail={detail}" if detail else ""
    safe_type = project_type or "auto"
    logger.info(
        "event=%s analysis_id=%s char_count=%d project_type=%s%s",
        event,
        analysis_id,
        char_count,
        safe_type,
        safe_detail,
    )
