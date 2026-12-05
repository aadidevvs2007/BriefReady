"""Privacy-safe logging helpers that avoid logging confidential client request text."""

import logging
from typing import Optional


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
