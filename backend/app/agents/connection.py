"""In-memory record of what is actually known about each live AI provider connection.

A configured API key proves nothing. A provider is only 'verified' after it has returned a
successful response to this server process. Restarting the server resets it to 'configured'.
"""

from __future__ import annotations

import re
import threading
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from app.config import get_settings

PROVIDER_LABELS = {"groq": "Groq", "gemini": "Gemini", "offline": "Offline deterministic mode"}

_lock = threading.Lock()
_records: Dict[str, Dict[str, Any]] = {}

_SECRET_PATTERNS = [
    re.compile(r"gsk_[A-Za-z0-9_\-]+"),
    re.compile(r"AIza[A-Za-z0-9_\-]+"),
    re.compile(r"(?i)bearer\s+[A-Za-z0-9._\-]+"),
]


def redact(text: object, max_len: int = 400) -> str:
    """Remove anything that looks like, or is, a configured secret."""
    out = str(text)
    settings = get_settings()
    for secret in (settings.groq_api_key, settings.gemini_api_key):
        if secret:
            out = out.replace(secret, "[redacted]")
    for pat in _SECRET_PATTERNS:
        out = pat.sub("[redacted]", out)
    return out[:max_len]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def mark_verified(provider: str, model: str) -> None:
    with _lock:
        _records[provider] = {"state": "verified", "model": model, "checked_at": _now(), "last_error": None}


def mark_failed(provider: str, model: str, code: str, message: str) -> None:
    with _lock:
        _records[provider] = {
            "state": "failed",
            "model": model,
            "checked_at": _now(),
            "last_error": {"code": code, "message": redact(message)},
        }


def reset() -> None:
    with _lock:
        _records.clear()


def connection_status(provider: Optional[str] = None) -> Dict[str, Any]:
    """State is one of: offline, not_configured, configured, verified, failed."""
    settings = get_settings()
    name = provider or settings.effective_llm_mode
    label = PROVIDER_LABELS.get(name, name)
    base: Dict[str, Any] = {"provider": name, "label": label, "model": None, "checked_at": None, "last_error": None}
    if name == "offline":
        return {**base, "state": "offline"}
    if name not in ("groq", "gemini"):
        return {**base, "state": "not_configured"}
    key = settings.groq_api_key if name == "groq" else settings.gemini_api_key
    model = settings.groq_model if name == "groq" else settings.gemini_model
    if not key:
        return {**base, "model": model, "state": "not_configured"}
    with _lock:
        rec = dict(_records.get(name) or {})
    return {**base, "model": model, "state": "configured", **rec}
