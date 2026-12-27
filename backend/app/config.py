"""Application configuration loaded from environment variables."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import List

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env", override=False)


class Settings:
    """Server-side configuration. API keys are never exposed to frontend clients."""

    app_name: str = "NETZERO"
    tagline: str = "Settle more. Transfer less."
    api_prefix: str = "/api"

    def __init__(self) -> None:
        self.llm_provider: str = os.getenv("LLM_PROVIDER", "auto").strip().lower()
        self.gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
        self.gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-3.6-flash").strip()
        self.groq_api_key: str = os.getenv("GROQ_API_KEY", "").strip()
        self.groq_model: str = os.getenv("GROQ_MODEL", "").strip() or "openai/gpt-oss-120b"
        self.groq_max_model_calls: int = int(os.getenv("GROQ_MAX_MODEL_CALLS", "").strip() or 10)
        self.database_url: str = os.getenv(
            "DATABASE_URL", f"sqlite:///{(BACKEND_DIR / 'data' / 'netzero.db').as_posix()}"
        )
        origins_raw = os.getenv(
            "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
        )
        self.cors_origins: List[str] = [
            o.strip().rstrip("/") for o in origins_raw.split(",") if o.strip()
        ]
        # Address used by "python -m app". Hosting platforms set PORT themselves.
        self.host: str = os.getenv("HOST", "").strip() or "127.0.0.1"
        self.port: int = int(os.getenv("PORT", "").strip() or 8000)
        # Public demo: every visitor gets private sessions that no one else can list, read or change.
        self.public_demo: bool = os.getenv("PUBLIC_DEMO", "").strip().lower() in ("1", "true", "yes", "on")
        # Limits on live AI use. 0 turns a limit off.
        self.ai_runs_per_minute: int = int(os.getenv("AI_RUNS_PER_MINUTE", "").strip() or 5)
        self.ai_runs_per_day: int = int(os.getenv("AI_RUNS_PER_DAY", "").strip() or 30)
        self.ai_requests_per_day: int = int(os.getenv("AI_REQUESTS_PER_DAY", "").strip() or 95)
        self.max_upload_bytes: int = int(os.getenv("MAX_UPLOAD_BYTES", str(5 * 1024 * 1024)))
        self.upload_dir: Path = BACKEND_DIR / "uploads"
        self.data_dir: Path = BACKEND_DIR / "data"
        # The compiled site. When it exists, the API serves it from the same address.
        self.frontend_dist: Path = Path(os.getenv("FRONTEND_DIST", "").strip() or BACKEND_DIR.parent / "frontend" / "dist")
        self.tesseract_cmd: str = os.getenv("TESSERACT_CMD", "").strip()

        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.data_dir.mkdir(parents=True, exist_ok=True)

    @property
    def effective_llm_mode(self) -> str:
        """Provider that a run will use. An explicit choice is never swapped for another provider."""
        if self.llm_provider != "auto":
            return self.llm_provider
        if self.gemini_api_key:
            return "gemini"
        return "groq" if self.groq_api_key else "offline"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
