"""Bounded AI agent orchestrator with persistent observable tool traces."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.connection import redact
from app.agents.llm_provider import get_llm_provider
from app.agents.tools import ToolExecutor
from app.models.entities import AgentRun, AgentStep
from app.services.simulation_service import simulations_by_run
from app.services.settlement_service import (
    ensure_session,
    get_active_constraints,
    list_businesses,
    list_invoices,
    list_proposals,
    record_audit_event,
)


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def serialize_agent_run(run: AgentRun) -> Dict[str, Any]:
    return {
        "run_id": run.run_id,
        "session_id": run.session_id,
        "provider": run.provider,
        "model": run.model,
        "objective": run.objective,
        "status": run.status,
        "stop_reason": run.stop_reason,
        "final_summary": run.final_summary,
        "proposal_version": run.proposal_version,
        "created_at": _iso(run.created_at),
        "completed_at": _iso(run.completed_at),
        "steps": [
            {
                "step_index": s.step_index,
                "tool_name": s.tool_name,
                "status": s.status,
                "arguments_summary": json.loads(s.arguments_summary_json),
                "result_summary": json.loads(s.result_summary_json),
                "duration_ms": s.duration_ms,
                "error_message": s.error_message,
                "timestamp": _iso(s.created_at),
            }
            for s in sorted(run.steps, key=lambda x: x.step_index)
        ],
    }


def list_agent_runs(db: Session, session_id: str, limit: int = 20) -> List[Dict[str, Any]]:
    rows = db.scalars(
        select(AgentRun)
        .where(AgentRun.session_id == session_id)
        .order_by(AgentRun.id.desc())
        .limit(limit)
    ).all()
    sims = simulations_by_run(db, session_id, [r.run_id for r in rows])
    return [{**serialize_agent_run(r), "simulations": sims.get(r.run_id, [])} for r in rows]


def run_settlement_agent(
    db: Session,
    session_id: str,
    objective: str,
    requested_provider: Optional[str] = None,
    max_steps: int = 12,
) -> Dict[str, Any]:
    ensure_session(db, session_id)
    provider = get_llm_provider(requested_provider)
    executor = ToolExecutor(db, session_id)

    businesses = list_businesses(db, session_id)
    invoices = list_invoices(db, session_id)
    proposals = list_proposals(db, session_id)
    constraints = get_active_constraints(db, session_id)

    context_summary = {
        "business_count": len(businesses),
        "invoice_count": len(invoices),
        "active_constraints_count": len(constraints["items"]),
        "latest_proposal_version": proposals[0]["version"] if proposals else None,
        "latest_proposal_status": proposals[0]["status"] if proposals else None,
    }

    run_id = f"RUN-{uuid.uuid4().hex[:10].upper()}"
    executor.run_id = run_id
    executor.objective = objective
    run = AgentRun(
        run_id=run_id,
        session_id=session_id,
        provider=provider.provider_name,
        model=provider.model_name,
        objective=objective,
        status="running",
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    try:
        steps, status, stop_reason, final_summary = provider.run_workflow(
            objective=objective,
            executor=executor,
            context_summary=context_summary,
            max_steps=max(1, min(20, int(max_steps))),
        )
    except Exception as exc:
        db.rollback()
        steps = []
        status = "failed"
        stop_reason = f"orchestrator_exception: {redact(exc)}"
        final_summary = f"Agent run stopped safely due to error: {redact(exc)}"

    for idx, s in enumerate(steps, start=1):
        db.add(
            AgentStep(
                run_id=run.run_id,
                step_index=idx,
                tool_name=s["tool_name"],
                status=s["status"],
                arguments_summary_json=json.dumps(s.get("arguments_summary", {})),
                result_summary_json=json.dumps(s.get("result_summary", {})),
                duration_ms=int(s.get("duration_ms", 0)),
                error_message=str(s.get("error_message", "")),
            )
        )

    # The model that actually answered, which the provider reports after its first response.
    run.model = provider.model_name
    run.status = status
    run.stop_reason = stop_reason
    run.final_summary = final_summary
    run.proposal_version = executor.latest_proposal_version
    run.completed_at = datetime.now(timezone.utc)

    record_audit_event(
        db,
        session_id,
        "AGENT_RUN_COMPLETED",
        f"Agent run {run_id} ({provider.provider_name}/{provider.model_name}) finished with status '{status}' ({len(steps)} tool calls).",
        actor=f"ai_agent:{provider.provider_name}",
        entity_type="agent_run",
        entity_id=run_id,
        payload={"stop_reason": stop_reason, "proposal_version": executor.latest_proposal_version, "steps": len(steps),
                 "model_calls": getattr(provider, "model_calls", None), "tokens": getattr(provider, "total_tokens", None)},
    )
    db.commit()
    db.refresh(run)
    return {
        **serialize_agent_run(run),
        "simulations": simulations_by_run(db, session_id, [run_id]).get(run_id, []),
        "model_calls": getattr(provider, "model_calls", None),
    }
