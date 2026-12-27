"""Visitor isolation for public demos, and server-side limits on live AI use."""

from __future__ import annotations

import hashlib
import re
import threading
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Depends, Header, HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.session import get_db
from app.models.entities import AiUsage, DemoSession, SessionOwner
from app.services.settlement_service import DEFAULT_SESSION_ID, ensure_session

MAX_SESSIONS_PER_VISITOR = 25
# The Simulator page always uses this name. In a public demo it means the visitor's own copy.
LAB_SESSION_ID = "simulator-lab"
_TOKEN = re.compile(r"[A-Za-z0-9_\-]{32,128}")
_lock = threading.Lock()


def visitor_hash(x_netzero_visitor: Optional[str] = Header(default=None)) -> Optional[str]:
    """Identify the visitor in a public demo. None when sessions are shared, as on a local machine."""
    if not get_settings().public_demo:
        return None
    if not x_netzero_visitor or not _TOKEN.fullmatch(x_netzero_visitor):
        raise HTTPException(status_code=401, detail="This demo needs a visitor token. Reload the page and try again.")
    return hashlib.sha256(x_netzero_visitor.encode("ascii")).hexdigest()


def default_session_for(visitor: Optional[str]) -> str:
    return f"demo-{visitor[:32]}" if visitor else DEFAULT_SESSION_ID


def ensure_default_session(db: Session, visitor: Optional[str]) -> str:
    return _ensure_own_session(db, default_session_for(visitor), visitor)


def _ensure_own_session(db: Session, sid: str, visitor: Optional[str]) -> str:
    with _lock:
        ensure_session(db, sid, "scenario_a")
        if visitor and db.get(SessionOwner, sid) is None:
            claim_session(db, sid, visitor)
    return sid


def claim_session(db: Session, session_id: str, visitor: Optional[str]) -> None:
    if visitor:
        db.add(SessionOwner(session_id=session_id, owner_hash=visitor))
        db.commit()


def assert_can_create_session(db: Session, visitor: Optional[str]) -> None:
    if not visitor:
        return
    owned = db.scalar(select(func.count()).select_from(SessionOwner).where(SessionOwner.owner_hash == visitor))
    if owned >= MAX_SESSIONS_PER_VISITOR:
        raise HTTPException(status_code=429, detail="This demo has reached its limit of workspaces for one visitor. Use an existing workspace.")


def assert_owner(db: Session, session_id: str, visitor: Optional[str]) -> None:
    if visitor:
        owner = db.get(SessionOwner, session_id)
        if owner is None or owner.owner_hash != visitor:
            # The same answer for missing and foreign sessions, so ids cannot be probed.
            raise HTTPException(status_code=404, detail="Workspace not found.")


def resolve_session_id(
    session_id: Optional[str] = Query(default=None),
    visitor: Optional[str] = Depends(visitor_hash),
    db: Session = Depends(get_db),
) -> str:
    """The session a request may use. In a public demo it must belong to the visitor."""
    sid = (session_id or "").strip()
    if not visitor:
        return sid or DEFAULT_SESSION_ID
    if sid in ("", DEFAULT_SESSION_ID, default_session_for(visitor)):
        return ensure_default_session(db, visitor)
    if sid == LAB_SESSION_ID:
        return _ensure_own_session(db, f"lab-{visitor[:32]}", visitor)
    assert_owner(db, sid, visitor)
    return sid


def owned_sessions(db: Session, visitor: Optional[str]) -> list[DemoSession]:
    query = select(DemoSession).order_by(DemoSession.created_at)
    if visitor:
        query = query.join(SessionOwner, SessionOwner.session_id == DemoSession.session_id).where(SessionOwner.owner_hash == visitor)
    return list(db.scalars(query).all())


# ---- Live AI limits ----


def ai_client_key(request: Request, visitor: Optional[str] = Depends(visitor_hash)) -> str:
    if visitor:
        return visitor
    host = request.client.host if request.client else "unknown"
    return hashlib.sha256(host.encode("utf-8")).hexdigest()


def reserve_ai_use(db: Session, client_key: str) -> int:
    """Record one live AI use, or refuse it with HTTP 429. Counts survive a restart."""
    s = get_settings()
    now = datetime.now(timezone.utc)
    minute, day = now - timedelta(minutes=1), now - timedelta(days=1)

    def refuse(message: str, retry_after: int) -> None:
        raise HTTPException(status_code=429, detail=message, headers={"Retry-After": str(retry_after)})

    def count(since: datetime) -> int:
        return db.scalar(select(func.count(AiUsage.id)).where(AiUsage.client_key == client_key, AiUsage.created_at >= since)) or 0

    with _lock:
        if s.ai_runs_per_minute and count(minute) >= s.ai_runs_per_minute:
            refuse("Too many AI requests in the last minute. Wait a minute, or switch to offline rules.", 60)
        if s.ai_runs_per_day and count(day) >= s.ai_runs_per_day:
            refuse("You have used today's AI runs. Offline rules are still available.", 3600)
        used = db.scalar(select(func.sum(AiUsage.model_calls)).where(AiUsage.created_at >= day)) or 0
        if s.ai_requests_per_day and used >= s.ai_requests_per_day:
            refuse("The shared AI allowance for today has been used. Offline rules are still available.", 3600)
        row = AiUsage(client_key=client_key, model_calls=1)
        db.add(row)
        db.commit()
        return row.id


def record_ai_calls(db: Session, usage_id: int, model_calls: Optional[int]) -> None:
    row = db.get(AiUsage, usage_id)
    if row is not None and model_calls is not None:
        row.model_calls = max(1, int(model_calls))
        db.commit()
