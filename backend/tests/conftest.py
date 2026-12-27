"""Fixed settings for every test run, set before the app loads.

They take priority over backend/.env, so tests give the same result on any machine and never
see a real API key or the local ledger.
"""

import os
import tempfile
from pathlib import Path

_db = Path(tempfile.mkdtemp(prefix="netzero-tests-")) / "tests.db"
os.environ.update(
    LLM_PROVIDER="groq",
    GROQ_API_KEY="gsk_test_not_a_real_key",
    GROQ_MODEL="openai/gpt-oss-120b",
    GEMINI_API_KEY="",
    PUBLIC_DEMO="false",
    DATABASE_URL=f"sqlite:///{_db.as_posix()}",
)
