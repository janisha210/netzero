"""Complete REST API routes for NETZERO."""

from __future__ import annotations

import json
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.agents.connection import connection_status
from app.agents.llm_provider import get_llm_provider
from app.agents.orchestrator import list_agent_runs, run_settlement_agent
from app.config import get_settings
from app.database.session import get_db
from app.models.entities import SettlementExecution, SettlementProposal, UploadedDocument
from app.schemas.api import (
    AgentRunRequest,
    ApprovalActionRequest,
    BusinessCreate,
    BusinessUpdate,
    ConfirmUploadRequest,
    ExecuteSettlementRequest,
    InvoiceCreate,
    InvoiceUpdate,
    ProviderCheckRequest,
    ScenarioResetRequest,
    SessionCreate,
    SimulatorMutateRequest,
)
from app.services.access import (
    ai_client_key,
    assert_can_create_session,
    assert_owner,
    claim_session,
    ensure_default_session,
    owned_sessions,
    record_ai_calls,
    reserve_ai_use,
    resolve_session_id,
    visitor_hash,
)
from app.services.certificate_service import build_certificate_json, build_certificate_pdf
from app.services.invoice_parser import parse_uploaded_file
from app.services.money import parse_major_to_paise
from app.services.simulation_service import create_proposal_from_simulation
from app.services.settlement_service import (
    apply_simulator_mutation,
    create_business,
    create_invoice,
    create_proposal,
    ensure_session,
    execute_settlement,
    get_active_constraints,
    get_network_graph_payload,
    list_audit_events,
    list_businesses,
    list_executions,
    list_invoices,
    list_proposals,
    proposal_origin,
    record_approval_action,
    record_audit_event,
    reset_session_scenario,
    run_optimization_snapshot,
    serialize_execution,
    serialize_proposal,
    update_business,
    update_invoice,
)

router = APIRouter(prefix="/api")


def database_ready(db: Session = Depends(get_db)) -> None:
    try:
        db.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(status_code=503, detail="The ledger database is not available.") from exc


@router.get("/health", dependencies=[Depends(database_ready)])
def health() -> Dict[str, Any]:
    settings = get_settings()
    return {
        "status": "ok",
        "app": settings.app_name,
        "tagline": settings.tagline,
        "sandbox": True,
        "public_demo": settings.public_demo,
        "llm_mode": settings.effective_llm_mode,
        "llm_provider_config": settings.llm_provider,
        "gemini_model": settings.gemini_model,
        "gemini_key_configured": bool(settings.gemini_api_key),
        "groq_model": settings.groq_model,
        "groq_key_configured": bool(settings.groq_api_key),
        "ai_connection": connection_status(),
        "disclaimer": "SANDBOX SIMULATION ONLY. No real funds moved. Synthetic data only.",
    }


@router.get("/sessions")
def get_sessions(visitor: Optional[str] = Depends(visitor_hash), db: Session = Depends(get_db)) -> Dict[str, Any]:
    default_id = ensure_default_session(db, visitor)
    rows = owned_sessions(db, visitor)
    return {
        "default_session_id": default_id,
        "sessions": [
            {
                "session_id": s.session_id,
                "label": s.label,
                "scenario_name": s.scenario_name,
                "currency": s.currency,
                "created_at": s.created_at.isoformat() if s.created_at else None,
            }
            for s in rows
        ]
    }


@router.post("/sessions")
def post_session(
    body: SessionCreate, visitor: Optional[str] = Depends(visitor_hash), db: Session = Depends(get_db)
) -> Dict[str, Any]:
    assert_can_create_session(db, visitor)
    sid = f"sbx-{uuid.uuid4().hex[:8]}"
    sess = ensure_session(db, sid, scenario=body.scenario)
    sess.label = body.label
    db.commit()
    claim_session(db, sid, visitor)
    return {
        "session_id": sess.session_id,
        "label": sess.label,
        "scenario_name": sess.scenario_name,
        "currency": sess.currency,
    }


@router.post("/scenarios/reset")
def post_reset_scenario(
    body: ScenarioResetRequest,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        sess = reset_session_scenario(
            db, sid, scenario=body.scenario, num_businesses=body.num_businesses or 8, seed=body.seed
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "session": {
            "session_id": sess.session_id,
            "label": sess.label,
            "scenario_name": sess.scenario_name,
            "currency": sess.currency,
        },
        "network": get_network_graph_payload(db, sid),
    }


@router.get("/businesses")
def get_businesses(
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_session(db, sid)
    return {"session_id": sid, "businesses": list_businesses(db, sid)}


@router.post("/businesses")
def post_business(
    body: BusinessCreate,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        return {"business": create_business(db, sid, body.model_dump())}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.patch("/businesses/{business_id}")
def patch_business(
    business_id: str,
    body: BusinessUpdate,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        return {"business": update_business(db, sid, business_id, body.model_dump(exclude_none=True))}
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/invoices")
def get_invoices(
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_session(db, sid)
    return {"session_id": sid, "invoices": list_invoices(db, sid)}


@router.post("/invoices")
def post_invoice(
    body: InvoiceCreate,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        return {"invoice": create_invoice(db, sid, body.model_dump(), source_type="manual")}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.patch("/invoices/{invoice_id}")
def patch_invoice(
    invoice_id: str,
    body: InvoiceUpdate,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        return {"invoice": update_invoice(db, sid, invoice_id, body.model_dump(exclude_none=True))}
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/invoices/upload")
async def upload_invoice_document(
    file: UploadFile = File(...),
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_session(db, sid)
    content = await file.read(get_settings().max_upload_bytes + 1)
    known_ids = [b["business_id"] for b in list_businesses(db, sid)]
    try:
        # In a worker thread, so a slow document does not hold up other visitors.
        parsed = await run_in_threadpool(parse_uploaded_file, file.filename or "upload.csv", content, known_ids)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    doc_id = f"DOC-{uuid.uuid4().hex[:10].upper()}"
    doc = UploadedDocument(
        doc_id=doc_id,
        session_id=sid,
        filename=parsed["filename"],
        file_type=parsed["file_type"],
        file_size=parsed["file_size"],
        sha256=parsed["sha256"],
        extracted_drafts_json=json.dumps(parsed["drafts"]),
        warnings_json=json.dumps(parsed["warnings"]),
        status="pending_confirmation",
    )
    db.add(doc)
    record_audit_event(
        db,
        sid,
        "DOCUMENT_UPLOADED",
        f"Uploaded untrusted {parsed['file_type']} '{parsed['filename']}' ({len(parsed['drafts'])} draft(s) awaiting confirmation).",
        actor="sandbox_operator",
        entity_type="document",
        entity_id=doc_id,
        payload={"sha256": parsed["sha256"], "warnings": parsed["warnings"]},
    )
    db.commit()
    return {"doc_id": doc_id, "status": doc.status, **parsed}


@router.post("/invoices/uploads/{doc_id}/confirm")
def confirm_uploaded_invoice(
    doc_id: str,
    body: ConfirmUploadRequest,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    doc = db.scalar(select(UploadedDocument).where(UploadedDocument.session_id == sid, UploadedDocument.doc_id == doc_id))
    if doc is None:
        raise HTTPException(status_code=404, detail=f"Upload draft '{doc_id}' not found.")
    if doc.status == "confirmed":
        raise HTTPException(status_code=400, detail="Upload draft has already been confirmed.")

    created: List[Dict[str, Any]] = []
    errors: List[Dict[str, Any]] = []
    for idx, draft in enumerate(body.drafts):
        try:
            inv = create_invoice(db, sid, draft.model_dump(), source_type=doc.file_type)
            created.append(inv)
        except ValueError as exc:
            errors.append({"index": idx, "invoice_number": draft.invoice_number, "error": str(exc)})

    doc.status = "confirmed" if created else "failed"
    db.commit()
    return {"doc_id": doc_id, "created": created, "errors": errors}


@router.get("/network")
def get_network(
    sid: str = Depends(resolve_session_id),
    currency: str = Query(default="INR"),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return get_network_graph_payload(db, sid, target_currency=currency)


@router.post("/optimize")
def post_optimize(
    sid: str = Depends(resolve_session_id),
    currency: str = Query(default="INR"),
    persist_proposal: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    if persist_proposal:
        return {"proposal": create_proposal(db, sid, created_by="manual_optimizer", target_currency=currency)}
    return {"optimization": run_optimization_snapshot(db, sid, target_currency=currency)}


@router.get("/proposals")
def get_proposals(
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_session(db, sid)
    return {
        "session_id": sid,
        "proposals": list_proposals(db, sid),
        "active_constraints": get_active_constraints(db, sid)["items"],
    }


@router.post("/proposals")
def post_create_proposal(
    sid: str = Depends(resolve_session_id),
    currency: str = Query(default="INR"),
    replan_of: Optional[int] = Query(default=None, ge=1, description="Keep the constraints of this earlier proposal version."),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    origin = None
    if replan_of is not None:
        prev = db.scalar(select(SettlementProposal).where(SettlementProposal.session_id == sid, SettlementProposal.version == replan_of))
        if prev is None:
            raise HTTPException(status_code=404, detail=f"Proposal v{replan_of} not found.")
        if prev.status == "executed":
            raise HTTPException(status_code=409, detail=f"Proposal v{replan_of} has already been executed.")
        origin = proposal_origin(db, prev.proposal_id)
    return {"proposal": create_proposal(db, sid, created_by="sandbox_operator", target_currency=currency, origin=origin)}


@router.post("/simulations/{simulation_id}/proposal")
def post_proposal_from_simulation(
    simulation_id: str,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Turn a reviewed simulation into a proposal. The client sends only its id; constraints come from the server's record."""
    try:
        return create_proposal_from_simulation(db, sid, simulation_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/proposals/{version}/approvals")
def post_approval_action(
    version: int,
    body: ApprovalActionRequest,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    cap_paise = body.approved_cap_paise
    if cap_paise is None and body.approved_cap_major and body.approved_cap_major.strip():
        try:
            cap_paise = parse_major_to_paise(body.approved_cap_major)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        return record_approval_action(
            db,
            sid,
            version=version,
            business_id=body.business_id,
            decision=body.decision,
            approved_cap_paise=cap_paise,
            excluded_invoice_ids=body.excluded_invoice_ids,
            comment=body.comment,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/settlements/execute")
def post_execute_settlement(
    body: ExecuteSettlementRequest,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        return {
            "execution": execute_settlement(
                db,
                sid,
                proposal_version=body.proposal_version,
                idempotency_key=body.idempotency_key,
            )
        }
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Settlement rolled back: {exc}") from exc


@router.get("/executions")
def get_executions(
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_session(db, sid)
    return {"session_id": sid, "executions": list_executions(db, sid)}


@router.get("/executions/{execution_id}/certificate.json")
def download_certificate_json(
    execution_id: str, visitor: Optional[str] = Depends(visitor_hash), db: Session = Depends(get_db)
) -> Response:
    ex = db.scalar(select(SettlementExecution).where(SettlementExecution.execution_id == execution_id))
    if ex is None:
        raise HTTPException(status_code=404, detail="Execution not found.")
    assert_owner(db, ex.session_id, visitor)
    prop = db.scalar(select(SettlementProposal).where(SettlementProposal.proposal_id == ex.proposal_id))
    if prop is None:
        raise HTTPException(status_code=404, detail="Underlying proposal not found.")
    ex_data = serialize_execution(db, ex)
    prop_data = serialize_proposal(db, prop)
    content = build_certificate_json(ex_data, prop_data, ex_data["journal_entries"])
    return Response(
        content=content,
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{execution_id}-certificate.json"'},
    )


@router.get("/executions/{execution_id}/certificate.pdf")
def download_certificate_pdf(
    execution_id: str, visitor: Optional[str] = Depends(visitor_hash), db: Session = Depends(get_db)
) -> Response:
    ex = db.scalar(select(SettlementExecution).where(SettlementExecution.execution_id == execution_id))
    if ex is None:
        raise HTTPException(status_code=404, detail="Execution not found.")
    assert_owner(db, ex.session_id, visitor)
    prop = db.scalar(select(SettlementProposal).where(SettlementProposal.proposal_id == ex.proposal_id))
    if prop is None:
        raise HTTPException(status_code=404, detail="Underlying proposal not found.")
    ex_data = serialize_execution(db, ex)
    prop_data = serialize_proposal(db, prop)
    pdf_bytes = build_certificate_pdf(ex_data, prop_data, ex_data["journal_entries"])
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{execution_id}-certificate.pdf"'},
    )


@router.post("/simulator/mutate")
def post_simulator_mutate(
    body: SimulatorMutateRequest,
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        return apply_simulator_mutation(db, sid, body.model_dump())
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/agent/runs")
def get_agent_runs(
    sid: str = Depends(resolve_session_id),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_session(db, sid)
    settings = get_settings()
    return {
        "session_id": sid,
        "effective_llm_mode": settings.effective_llm_mode,
        "gemini_model": settings.gemini_model,
        "gemini_key_configured": bool(settings.gemini_api_key),
        "groq_model": settings.groq_model,
        "groq_key_configured": bool(settings.groq_api_key),
        "ai_connection": connection_status(),
        "runs": list_agent_runs(db, sid),
    }


@router.post("/agent/connection/check")
def post_connection_check(
    body: ProviderCheckRequest, client_key: str = Depends(ai_client_key), db: Session = Depends(get_db)
) -> Dict[str, Any]:
    """Send one minimal request to the live provider and report what happened."""
    try:
        provider = get_llm_provider(body.provider)
        if provider.provider_name == "offline":
            raise ValueError("Offline mode has no connection to check.")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    reserve_ai_use(db, client_key)
    try:
        provider.verify_connection()
    except Exception:  # The failure is recorded, with a safe message, in the connection status.
        pass
    return {"ai_connection": connection_status(provider.provider_name)}


@router.post("/agent/run")
def post_agent_run(
    body: AgentRunRequest,
    sid: str = Depends(resolve_session_id),
    client_key: str = Depends(ai_client_key),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        live = get_llm_provider(body.provider).provider_name != "offline"
        usage_id = reserve_ai_use(db, client_key) if live else None
        run = run_settlement_agent(
            db,
            sid,
            objective=body.objective,
            requested_provider=body.provider,
            max_steps=body.max_steps,
        )
        if usage_id is not None:
            record_ai_calls(db, usage_id, run["model_calls"])
        return {"run": run, "proposals": list_proposals(db, sid)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/audit")
def get_audit(
    sid: str = Depends(resolve_session_id),
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_session(db, sid)
    return {"session_id": sid, "events": list_audit_events(db, sid, limit=limit)}
