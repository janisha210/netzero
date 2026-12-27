"""Core business logic, persistent ledger operations, approval workflow, and atomic settlement execution."""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.entities import (
    AuditEvent,
    Business,
    DemoSession,
    Invoice,
    JournalEntry,
    ProposalApproval,
    ProposalOrigin,
    RejectionConstraint,
    SettlementExecution,
    SettlementProposal,
    SettlementSimulation,
    UploadedDocument,
)
from app.optimization.engine import (
    build_obligation_multidigraph,
    find_candidate_cycles,
    optimize_multilateral_netting,
)
from app.services.money import SUPPORTED_CURRENCIES, parse_major_to_paise
from app.services.scenarios import generate_random_scenario, scenario_a, scenario_b, scenario_c

DEFAULT_SESSION_ID = "default-sandbox"


def _uid(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10].upper()}"


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def compute_invoice_dedup_hash(
    debtor_id: str,
    creditor_id: str,
    invoice_number: str,
    original_amount: int,
    currency: str,
) -> str:
    canonical = f"{debtor_id.strip().upper()}|{creditor_id.strip().upper()}|{invoice_number.strip().upper()}|{int(original_amount)}|{currency.strip().upper()}"
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def record_audit_event(
    db: Session,
    session_id: str,
    event_type: str,
    summary: str,
    actor: str = "system",
    entity_type: str = "",
    entity_id: str = "",
    payload: Optional[Dict[str, Any]] = None,
) -> AuditEvent:
    ev = AuditEvent(
        event_id=_uid("AUD"),
        session_id=session_id,
        event_type=event_type,
        actor=actor,
        entity_type=entity_type,
        entity_id=entity_id,
        summary=summary,
        payload_json=json.dumps(payload or {}, sort_keys=True),
    )
    db.add(ev)
    return ev


def ensure_session(db: Session, session_id: str = DEFAULT_SESSION_ID, scenario: str = "scenario_a") -> DemoSession:
    sess = db.get(DemoSession, session_id)
    if sess is not None:
        return sess
    label, businesses, invoices = _load_scenario_data(scenario)
    sess = DemoSession(session_id=session_id, label=label, scenario_name=scenario, currency="INR")
    db.add(sess)
    db.flush()
    _seed_entities(db, session_id, businesses, invoices)
    record_audit_event(
        db,
        session_id,
        "SESSION_CREATED",
        f"Initialized sandbox session '{session_id}' with {label}.",
        actor="system",
        entity_type="session",
        entity_id=session_id,
        payload={"scenario": scenario, "businesses": len(businesses), "invoices": len(invoices)},
    )
    db.commit()
    db.refresh(sess)
    return sess


def _load_scenario_data(
    scenario: str, num_businesses: int = 8, seed: Optional[int] = None
) -> Tuple[str, List[Dict[str, Any]], List[Dict[str, Any]]]:
    if scenario == "scenario_a":
        return scenario_a()
    if scenario == "scenario_b":
        return scenario_b()
    if scenario == "scenario_c":
        return scenario_c()
    if scenario == "random":
        return generate_random_scenario(num_businesses=num_businesses, seed=seed)
    if scenario == "empty":
        return "Empty Sandbox Session", [], []
    raise ValueError(f"Unknown scenario: {scenario}")


def _seed_entities(
    db: Session,
    session_id: str,
    businesses: List[Dict[str, Any]],
    invoices: List[Dict[str, Any]],
) -> None:
    for b in businesses:
        db.add(
            Business(
                session_id=session_id,
                business_id=b["business_id"],
                business_name=b["business_name"],
                industry=b.get("industry", "General Commerce"),
                currency=b.get("currency", "INR").upper(),
                approval_status=b.get("approval_status", "active"),
                settlement_limit=b.get("settlement_limit"),
                active_status=bool(b.get("active_status", True)),
            )
        )
    db.flush()
    for inv in invoices:
        dedup = compute_invoice_dedup_hash(
            inv["debtor_id"],
            inv["creditor_id"],
            inv["invoice_number"],
            inv["original_amount"],
            inv.get("currency", "INR"),
        )
        db.add(
            Invoice(
                session_id=session_id,
                invoice_id=inv["invoice_id"],
                invoice_number=inv["invoice_number"],
                debtor_id=inv["debtor_id"],
                creditor_id=inv["creditor_id"],
                original_amount=int(inv["original_amount"]),
                outstanding_amount=int(inv["outstanding_amount"]),
                invoice_date=inv.get("invoice_date", "2026-11-01"),
                due_date=inv.get("due_date", "2026-12-31"),
                currency=inv.get("currency", "INR").upper(),
                verification_status=inv.get("verification_status", "verified"),
                eligibility_status=inv.get("eligibility_status", "eligible"),
                dispute_status=inv.get("dispute_status", "none"),
                dedup_hash=dedup,
                source_type="scenario",
                notes=inv.get("notes", ""),
            )
        )


def reset_session_scenario(
    db: Session,
    session_id: str,
    scenario: str,
    num_businesses: int = 8,
    seed: Optional[int] = None,
) -> DemoSession:
    ensure_session(db, session_id)
    label, businesses, invoices = _load_scenario_data(scenario, num_businesses=num_businesses, seed=seed)

    # Clear all session data cleanly
    db.query(JournalEntry).filter_by(session_id=session_id).delete()
    db.query(SettlementExecution).filter_by(session_id=session_id).delete()
    db.query(ProposalApproval).filter_by(session_id=session_id).delete()
    db.query(ProposalOrigin).filter_by(session_id=session_id).delete()
    db.query(SettlementSimulation).filter_by(session_id=session_id).delete()
    db.query(SettlementProposal).filter_by(session_id=session_id).delete()
    db.query(RejectionConstraint).filter_by(session_id=session_id).delete()
    db.query(Invoice).filter_by(session_id=session_id).delete()
    db.query(Business).filter_by(session_id=session_id).delete()
    db.query(UploadedDocument).filter_by(session_id=session_id).delete()

    sess = db.get(DemoSession, session_id)
    assert sess is not None
    sess.label = label
    sess.scenario_name = scenario
    db.flush()
    _seed_entities(db, session_id, businesses, invoices)
    record_audit_event(
        db,
        session_id,
        "SCENARIO_RESET",
        f"Reset session to {label} ({len(businesses)} businesses, {len(invoices)} invoices).",
        actor="sandbox_operator",
        entity_type="session",
        entity_id=session_id,
        payload={"scenario": scenario, "businesses": len(businesses), "invoices": len(invoices)},
    )
    db.commit()
    db.refresh(sess)
    return sess


def list_businesses(db: Session, session_id: str) -> List[Dict[str, Any]]:
    rows = db.scalars(
        select(Business).where(Business.session_id == session_id).order_by(Business.business_id)
    ).all()
    invoices = db.scalars(select(Invoice).where(Invoice.session_id == session_id)).all()

    out_map: Dict[str, int] = {}
    in_map: Dict[str, int] = {}
    for inv in invoices:
        out_map[inv.debtor_id] = out_map.get(inv.debtor_id, 0) + int(inv.outstanding_amount)
        in_map[inv.creditor_id] = in_map.get(inv.creditor_id, 0) + int(inv.outstanding_amount)

    return [
        {
            "business_id": b.business_id,
            "business_name": b.business_name,
            "industry": b.industry,
            "currency": b.currency,
            "approval_status": b.approval_status,
            "settlement_limit": b.settlement_limit,
            "active_status": b.active_status,
            "total_payable": out_map.get(b.business_id, 0),
            "total_receivable": in_map.get(b.business_id, 0),
            "net_position": in_map.get(b.business_id, 0) - out_map.get(b.business_id, 0),
        }
        for b in rows
    ]


def serialize_invoice(inv: Invoice) -> Dict[str, Any]:
    return {
        "invoice_id": inv.invoice_id,
        "invoice_number": inv.invoice_number,
        "debtor_id": inv.debtor_id,
        "creditor_id": inv.creditor_id,
        "original_amount": int(inv.original_amount),
        "outstanding_amount": int(inv.outstanding_amount),
        "invoice_date": inv.invoice_date,
        "due_date": inv.due_date,
        "currency": inv.currency,
        "verification_status": inv.verification_status,
        "eligibility_status": inv.eligibility_status,
        "dispute_status": inv.dispute_status,
        "source_type": inv.source_type,
        "notes": inv.notes,
        "created_at": _iso(inv.created_at),
        "updated_at": _iso(inv.updated_at),
    }


def list_invoices(db: Session, session_id: str) -> List[Dict[str, Any]]:
    rows = db.scalars(
        select(Invoice).where(Invoice.session_id == session_id).order_by(Invoice.invoice_id)
    ).all()
    return [serialize_invoice(r) for r in rows]


def _resolve_optional_paise(major: Optional[str], paise: Optional[int]) -> Optional[int]:
    if paise is not None:
        return int(paise)
    if major is not None and str(major).strip() != "":
        return parse_major_to_paise(major)
    return None


def create_business(db: Session, session_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    ensure_session(db, session_id)
    bid = payload["business_id"].strip().upper()
    ccy = payload.get("currency", "INR").strip().upper()
    if ccy not in SUPPORTED_CURRENCIES:
        raise ValueError(f"Unsupported currency: {ccy}")
    limit = _resolve_optional_paise(payload.get("settlement_limit_major"), payload.get("settlement_limit_paise"))

    existing = db.scalar(select(Business).where(Business.session_id == session_id, Business.business_id == bid))
    if existing is not None:
        raise ValueError(f"Business '{bid}' already exists in this session.")

    biz = Business(
        session_id=session_id,
        business_id=bid,
        business_name=payload["business_name"].strip(),
        industry=payload.get("industry", "General Commerce").strip(),
        currency=ccy,
        approval_status="active",
        settlement_limit=limit,
        active_status=bool(payload.get("active_status", True)),
    )
    db.add(biz)
    invalidate_open_proposals(db, session_id, f"Business '{bid}' added to network.")
    record_audit_event(
        db, session_id, "BUSINESS_CREATED", f"Created business {bid} ({biz.business_name}).",
        actor="sandbox_operator", entity_type="business", entity_id=bid,
    )
    db.commit()
    return next(b for b in list_businesses(db, session_id) if b["business_id"] == bid)


def update_business(db: Session, session_id: str, business_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    bid = business_id.strip().upper()
    biz = db.scalar(select(Business).where(Business.session_id == session_id, Business.business_id == bid))
    if biz is None:
        raise LookupError(f"Business '{bid}' not found.")

    if payload.get("business_name") is not None:
        biz.business_name = payload["business_name"].strip()
    if payload.get("industry") is not None:
        biz.industry = payload["industry"].strip()
    if payload.get("approval_status") is not None:
        biz.approval_status = payload["approval_status"]
        if biz.approval_status == "withdrawn":
            biz.active_status = False
        elif biz.approval_status == "active" and payload.get("active_status") is None:
            biz.active_status = True
    if payload.get("active_status") is not None:
        biz.active_status = bool(payload["active_status"])
    if payload.get("clear_settlement_limit"):
        biz.settlement_limit = None
    else:
        limit = _resolve_optional_paise(payload.get("settlement_limit_major"), payload.get("settlement_limit_paise"))
        if limit is not None:
            biz.settlement_limit = limit

    invalidate_open_proposals(db, session_id, f"Business '{bid}' parameters updated.")
    record_audit_event(
        db, session_id, "BUSINESS_UPDATED",
        f"Updated business {bid} (status={biz.approval_status}, active={biz.active_status}, limit={biz.settlement_limit}).",
        actor="sandbox_operator", entity_type="business", entity_id=bid,
        payload={"approval_status": biz.approval_status, "settlement_limit": biz.settlement_limit},
    )
    db.commit()
    return next(b for b in list_businesses(db, session_id) if b["business_id"] == bid)


def create_invoice(db: Session, session_id: str, payload: Dict[str, Any], source_type: str = "manual") -> Dict[str, Any]:
    ensure_session(db, session_id)
    debtor_id = payload["debtor_id"].strip().upper()
    creditor_id = payload["creditor_id"].strip().upper()
    if debtor_id == creditor_id:
        raise ValueError("Debtor and creditor cannot be the same business.")

    debtor = db.scalar(select(Business).where(Business.session_id == session_id, Business.business_id == debtor_id))
    creditor = db.scalar(select(Business).where(Business.session_id == session_id, Business.business_id == creditor_id))
    if debtor is None or creditor is None:
        raise ValueError(f"Both debtor ({debtor_id}) and creditor ({creditor_id}) must exist in this session.")

    orig = _resolve_optional_paise(payload.get("original_amount_major"), payload.get("original_amount_paise"))
    if orig is None or orig <= 0:
        raise ValueError("original_amount must be greater than zero.")
    out = _resolve_optional_paise(payload.get("outstanding_amount_major"), payload.get("outstanding_amount_paise"))
    if out is None:
        out = orig
    if out > orig:
        raise ValueError("outstanding_amount cannot exceed original_amount.")

    ccy = payload.get("currency", "INR").strip().upper()
    if ccy not in SUPPORTED_CURRENCIES:
        raise ValueError(f"Unsupported currency: {ccy}")

    inv_num = payload["invoice_number"].strip()
    dedup = compute_invoice_dedup_hash(debtor_id, creditor_id, inv_num, orig, ccy)
    existing_dup = db.scalar(select(Invoice).where(Invoice.session_id == session_id, Invoice.dedup_hash == dedup))
    if existing_dup is not None:
        raise ValueError(
            f"Duplicate invoice rejected: {inv_num} ({debtor_id}->{creditor_id}, {orig} paise {ccy}) already exists as {existing_dup.invoice_id}."
        )

    inv_id = (payload.get("invoice_id") or "").strip().upper() or _uid("INV")
    inv = Invoice(
        session_id=session_id,
        invoice_id=inv_id,
        invoice_number=inv_num,
        debtor_id=debtor_id,
        creditor_id=creditor_id,
        original_amount=orig,
        outstanding_amount=out,
        invoice_date=payload.get("invoice_date", "2026-12-01"),
        due_date=payload.get("due_date", "2027-01-30"),
        currency=ccy,
        verification_status=payload.get("verification_status", "verified"),
        eligibility_status=payload.get("eligibility_status", "eligible"),
        dispute_status=payload.get("dispute_status", "none"),
        dedup_hash=dedup,
        source_type=source_type,
        notes=payload.get("notes", ""),
    )
    db.add(inv)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise ValueError("Duplicate invoice ID or duplicate invoice fingerprint detected.") from exc

    invalidate_open_proposals(db, session_id, f"New invoice {inv_num} added.")
    record_audit_event(
        db, session_id, "INVOICE_CREATED",
        f"Created invoice {inv_num} ({debtor_id} → {creditor_id}, {out} paise {ccy}).",
        actor="sandbox_operator", entity_type="invoice", entity_id=inv_id,
        payload={"invoice_number": inv_num, "source_type": source_type, "outstanding_amount": out},
    )
    db.commit()
    db.refresh(inv)
    return serialize_invoice(inv)


def update_invoice(db: Session, session_id: str, invoice_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    inv = db.scalar(select(Invoice).where(Invoice.session_id == session_id, Invoice.invoice_id == invoice_id))
    if inv is None:
        raise LookupError(f"Invoice '{invoice_id}' not found.")

    out = _resolve_optional_paise(payload.get("outstanding_amount_major"), payload.get("outstanding_amount_paise"))
    if out is not None:
        if out > inv.original_amount:
            raise ValueError("outstanding_amount cannot exceed original_amount.")
        inv.outstanding_amount = out
        if out == 0:
            inv.eligibility_status = "settled"

    if payload.get("verification_status") is not None:
        inv.verification_status = payload["verification_status"]
    if payload.get("eligibility_status") is not None:
        inv.eligibility_status = payload["eligibility_status"]
    if payload.get("dispute_status") is not None:
        inv.dispute_status = payload["dispute_status"]
    if payload.get("notes") is not None:
        inv.notes = payload["notes"]

    invalidate_open_proposals(db, session_id, f"Invoice {inv.invoice_number} modified.")
    record_audit_event(
        db, session_id, "INVOICE_UPDATED",
        f"Updated invoice {inv.invoice_number} (outstanding={inv.outstanding_amount}, dispute={inv.dispute_status}, eligibility={inv.eligibility_status}).",
        actor="sandbox_operator", entity_type="invoice", entity_id=inv.invoice_id,
    )
    db.commit()
    db.refresh(inv)
    return serialize_invoice(inv)


def get_active_constraints(db: Session, session_id: str) -> Dict[str, Any]:
    rows = db.scalars(
        select(RejectionConstraint)
        .where(RejectionConstraint.session_id == session_id, RejectionConstraint.active.is_(True))
        .order_by(RejectionConstraint.id)
    ).all()
    excluded_invoice_ids: Set[str] = set()
    withdrawn_business_ids: Set[str] = set()
    invoice_caps: Dict[str, int] = {}
    business_caps: Dict[str, int] = {}
    raw_list: List[Dict[str, Any]] = []

    for r in rows:
        if r.constraint_type == "exclude_invoice":
            excluded_invoice_ids.add(r.target_id)
        elif r.constraint_type == "withdraw_business":
            withdrawn_business_ids.add(r.target_id)
        elif r.constraint_type == "invoice_cap" and r.cap_amount is not None:
            prev = invoice_caps.get(r.target_id)
            invoice_caps[r.target_id] = int(r.cap_amount) if prev is None else min(prev, int(r.cap_amount))
        elif r.constraint_type == "business_cap" and r.cap_amount is not None:
            prev = business_caps.get(r.target_id)
            business_caps[r.target_id] = int(r.cap_amount) if prev is None else min(prev, int(r.cap_amount))

        raw_list.append(
            {
                "id": r.id,
                "constraint_type": r.constraint_type,
                "target_id": r.target_id,
                "cap_amount": r.cap_amount,
                "reason": r.reason,
                "source_business_id": r.source_business_id,
                "source_proposal_version": r.source_proposal_version,
                "created_at": _iso(r.created_at),
            }
        )

    return {
        "excluded_invoice_ids": excluded_invoice_ids,
        "withdrawn_business_ids": withdrawn_business_ids,
        "invoice_caps": invoice_caps,
        "business_caps": business_caps,
        "items": raw_list,
    }


# ---- Constraints that belong to one simulation or proposal ("scope") ----


def empty_scope() -> Dict[str, Any]:
    return {"withdrawn_business_ids": [], "excluded_invoice_ids": [], "business_caps": {}}


def scope_items(scope: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Describe a scope in the same shape as recorded restrictions."""
    rows = (
        [("withdraw_business", b, None) for b in scope["withdrawn_business_ids"]]
        + [("exclude_invoice", i, None) for i in scope["excluded_invoice_ids"]]
        + [("business_cap", b, cap) for b, cap in scope["business_caps"].items()]
    )
    return [
        {
            # Negative so it cannot clash with a recorded restriction, and stable between versions.
            "id": -int(hashlib.sha256(f"{kind}|{target}|{cap}".encode("utf-8")).hexdigest()[:10], 16),
            "constraint_type": kind,
            "target_id": target,
            "cap_amount": cap,
            "reason": "",
            "source_business_id": "",
            "source_proposal_version": None,
            "created_at": None,
        }
        for kind, target, cap in rows
    ]


def merge_scope(recorded: Dict[str, Any], scope: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Recorded restrictions plus proposal-specific ones. The tighter limit wins."""
    if not scope:
        return recorded
    caps = dict(recorded["business_caps"])
    for bid, cap in scope["business_caps"].items():
        caps[bid] = min(int(cap), caps.get(bid, int(cap)))
    return {
        "excluded_invoice_ids": recorded["excluded_invoice_ids"] | set(scope["excluded_invoice_ids"]),
        "withdrawn_business_ids": recorded["withdrawn_business_ids"] | set(scope["withdrawn_business_ids"]),
        "invoice_caps": recorded["invoice_caps"],
        "business_caps": caps,
        "items": recorded["items"] + scope_items(scope),
    }


def proposal_origin(db: Session, proposal_id: str) -> Optional[Dict[str, Any]]:
    row = db.get(ProposalOrigin, proposal_id)
    if row is None:
        return None
    return {
        "simulation_id": row.simulation_id,
        "objective": row.objective,
        "scope": json.loads(row.constraints_json),
        "first_version": row.first_version,
    }


def assert_offsets_respect_constraints(offsets: List[Dict[str, Any]], constraints: Dict[str, Any]) -> None:
    """Independent check, straight from the offsets, that no constraint is broken."""
    used: Dict[str, int] = {}
    for row in offsets:
        if row["invoice_id"] in constraints["excluded_invoice_ids"]:
            raise ValueError(f"Invoice {row['invoice_number']} is excluded from this proposal.")
        for bid in (row["debtor_id"], row["creditor_id"]):
            if bid in constraints["withdrawn_business_ids"]:
                raise ValueError(f"Business {bid} is excluded from this proposal.")
        cap = constraints["invoice_caps"].get(row["invoice_id"])
        if cap is not None and row["offset_amount"] > cap:
            raise ValueError(f"Invoice {row['invoice_number']} exceeds its limit.")
        used[row["debtor_id"]] = used.get(row["debtor_id"], 0) + int(row["offset_amount"])
    for bid, cap in constraints["business_caps"].items():
        if used.get(bid, 0) > cap:
            raise ValueError(f"Business {bid} exceeds its settlement limit in this proposal.")


def compute_state_hash(
    businesses: List[Dict[str, Any]],
    invoices: List[Dict[str, Any]],
    constraints: Dict[str, Any],
) -> str:
    payload = {
        "businesses": [
            (
                b["business_id"],
                b["currency"],
                b["approval_status"],
                b["settlement_limit"],
                b["active_status"],
            )
            for b in sorted(businesses, key=lambda x: x["business_id"])
        ],
        "invoices": [
            (
                i["invoice_id"],
                i["debtor_id"],
                i["creditor_id"],
                i["outstanding_amount"],
                i["currency"],
                i["verification_status"],
                i["eligibility_status"],
                i["dispute_status"],
            )
            for i in sorted(invoices, key=lambda x: x["invoice_id"])
        ],
        "excluded_invoice_ids": sorted(constraints["excluded_invoice_ids"]),
        "withdrawn_business_ids": sorted(constraints["withdrawn_business_ids"]),
        "invoice_caps": sorted(constraints["invoice_caps"].items()),
        "business_caps": sorted(constraints["business_caps"].items()),
    }
    return hashlib.sha256(json.dumps(payload, separators=(",", ":")).encode("utf-8")).hexdigest()


def run_optimization_snapshot(
    db: Session, session_id: str, target_currency: str = "INR", scope: Optional[Dict[str, Any]] = None
) -> Dict[str, Any]:
    ensure_session(db, session_id)
    businesses = list_businesses(db, session_id)
    invoices = list_invoices(db, session_id)
    constraints = merge_scope(get_active_constraints(db, session_id), scope)

    result = optimize_multilateral_netting(
        businesses=businesses,
        invoices=invoices,
        target_currency=target_currency,
        excluded_invoice_ids=constraints["excluded_invoice_ids"],
        withdrawn_business_ids=constraints["withdrawn_business_ids"],
        invoice_caps=constraints["invoice_caps"],
        business_caps=constraints["business_caps"],
    )
    result["state_hash"] = compute_state_hash(businesses, invoices, constraints)
    result["active_constraints"] = constraints["items"]
    return result


def get_network_graph_payload(db: Session, session_id: str, target_currency: str = "INR") -> Dict[str, Any]:
    """Return full MultiDiGraph nodes/edges + live optimization preview for interactive React Flow UI."""
    ensure_session(db, session_id)
    businesses = list_businesses(db, session_id)
    invoices = list_invoices(db, session_id)
    constraints = get_active_constraints(db, session_id)
    opt = optimize_multilateral_netting(
        businesses=businesses,
        invoices=invoices,
        target_currency=target_currency,
        excluded_invoice_ids=constraints["excluded_invoice_ids"],
        withdrawn_business_ids=constraints["withdrawn_business_ids"],
        invoice_caps=constraints["invoice_caps"],
        business_caps=constraints["business_caps"],
    )
    mg = build_obligation_multidigraph(businesses, invoices, target_currency=target_currency)
    # Count parallel edges per ordered pair so frontend curves parallel arrows cleanly
    pair_totals: Dict[Tuple[str, str], int] = {}
    pair_indices: Dict[Tuple[str, str], int] = {}
    for inv in invoices:
        pair = (inv["debtor_id"], inv["creditor_id"])
        pair_totals[pair] = pair_totals.get(pair, 0) + 1

    offset_by_inv = {r["invoice_id"]: r for r in opt["invoice_level_offsets"]}
    comp_by_id = {c["business_id"]: c for c in opt["company_level_offsets"]}

    # Track cycle membership per invoice
    cycles_by_inv: Dict[str, List[str]] = {}
    for cyc in opt["selected_cycles"]:
        for iid in cyc["invoice_ids"]:
            cycles_by_inv.setdefault(iid, []).append(cyc["cycle_id"])

    nodes = []
    for b in businesses:
        comp = comp_by_id.get(b["business_id"], {})
        nodes.append(
            {
                **b,
                "outgoing_before": comp.get("outgoing_before", b["total_payable"]),
                "incoming_before": comp.get("incoming_before", b["total_receivable"]),
                "outgoing_offset": comp.get("outgoing_offset", 0),
                "incoming_offset": comp.get("incoming_offset", 0),
                "outgoing_after": comp.get("outgoing_after", b["total_payable"]),
                "incoming_after": comp.get("incoming_after", b["total_receivable"]),
                "net_position_before": comp.get("net_position_before", b["net_position"]),
                "net_position_after": comp.get("net_position_after", b["net_position"]),
                "is_withdrawn": (
                    b["business_id"] in constraints["withdrawn_business_ids"]
                    or b["approval_status"] == "withdrawn"
                    or not b["active_status"]
                ),
            }
        )

    edges = []
    for inv in sorted(invoices, key=lambda x: x["invoice_id"]):
        pair = (inv["debtor_id"], inv["creditor_id"])
        p_idx = pair_indices.get(pair, 0)
        pair_indices[pair] = p_idx + 1
        off_row = offset_by_inv.get(inv["invoice_id"], {})
        edges.append(
            {
                **inv,
                "parallel_index": p_idx,
                "parallel_count": pair_totals[pair],
                "offset_amount": off_row.get("offset_amount", 0),
                "remaining_after": off_row.get("remaining_after", inv["outstanding_amount"]),
                "effective_capacity": off_row.get("effective_capacity", 0),
                "eligible": off_row.get("eligible", False),
                "exclusion_reasons": off_row.get("exclusion_reasons", []),
                "cycle_ids": cycles_by_inv.get(inv["invoice_id"], []),
            }
        )

    candidate_cycles = []
    if len(businesses) <= 20:
        candidate_cycles = find_candidate_cycles(
            businesses,
            invoices,
            target_currency=target_currency,
            excluded_invoice_ids=constraints["excluded_invoice_ids"],
            withdrawn_business_ids=constraints["withdrawn_business_ids"],
            invoice_caps=constraints["invoice_caps"],
            max_cycles=15,
            max_length=6,
        )

    return {
        "session_id": session_id,
        "graph_stats": {
            "node_count": mg.number_of_nodes(),
            "edge_count": mg.number_of_edges(),
            "parallel_pair_count": sum(1 for v in pair_totals.values() if v > 1),
        },
        "nodes": nodes,
        "edges": edges,
        "optimization": opt,
        "candidate_cycles": candidate_cycles,
        "active_constraints": constraints["items"],
    }


def invalidate_open_proposals(db: Session, session_id: str, reason: str) -> int:
    open_props = db.scalars(
        select(SettlementProposal).where(
            SettlementProposal.session_id == session_id,
            SettlementProposal.status.in_(["proposed", "ready_to_execute"]),
        )
    ).all()
    for p in open_props:
        p.status = "superseded"
        p.invalidation_reason = reason
    return len(open_props)


def serialize_proposal(db: Session, prop: SettlementProposal) -> Dict[str, Any]:
    approvals = db.scalars(
        select(ProposalApproval)
        .where(ProposalApproval.proposal_id == prop.proposal_id)
        .order_by(ProposalApproval.business_id)
    ).all()
    affected = json.loads(prop.affected_business_ids_json)
    result = json.loads(prop.result_json)

    # Check live staleness
    businesses = list_businesses(db, prop.session_id)
    invoices = list_invoices(db, prop.session_id)
    origin = proposal_origin(db, prop.proposal_id)
    constraints = merge_scope(get_active_constraints(db, prop.session_id), origin and origin["scope"])
    live_hash = compute_state_hash(businesses, invoices, constraints)
    is_stale = prop.status in ("proposed", "ready_to_execute") and live_hash != prop.state_hash

    return {
        "proposal_id": prop.proposal_id,
        "session_id": prop.session_id,
        "version": prop.version,
        "status": prop.status,
        "is_stale": is_stale,
        "state_hash": prop.state_hash,
        "target_currency": prop.target_currency,
        "original_gross_obligations": int(prop.original_gross_obligations),
        "eligible_gross_obligations": int(prop.eligible_gross_obligations),
        "total_offset": int(prop.total_offset),
        "remaining_gross_obligations": int(prop.remaining_gross_obligations),
        "reduction_percentage": prop.reduction_percentage,
        "affected_business_ids": affected,
        "invalidation_reason": prop.invalidation_reason,
        "origin": origin
        and {
            "simulation_id": origin["simulation_id"],
            "objective": origin["objective"],
            "first_version": origin["first_version"],
            "constraints": scope_items(origin["scope"]),
        },
        "created_by": prop.created_by,
        "created_at": _iso(prop.created_at),
        "approvals": [
            {
                "business_id": a.business_id,
                "decision": a.decision,
                "approved_cap": a.approved_cap,
                "excluded_invoice_ids": json.loads(a.excluded_invoice_ids_json),
                "comment": a.comment,
                "actor_type": a.actor_type,
                "updated_at": _iso(a.updated_at),
            }
            for a in approvals
        ],
        "result": result,
    }


def list_proposals(db: Session, session_id: str) -> List[Dict[str, Any]]:
    rows = db.scalars(
        select(SettlementProposal)
        .where(SettlementProposal.session_id == session_id)
        .order_by(SettlementProposal.version.desc())
    ).all()
    return [serialize_proposal(db, p) for p in rows]


def create_proposal(
    db: Session,
    session_id: str,
    created_by: str = "system",
    target_currency: str = "INR",
    origin: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Optimize current network state and persist a new uniquely versioned proposal.

    ``origin`` carries the constraints of the simulation or proposal this one continues.
    """
    ensure_session(db, session_id)
    opt = run_optimization_snapshot(db, session_id, target_currency=target_currency, scope=origin and origin["scope"])

    # Supersede any prior open proposals
    invalidate_open_proposals(db, session_id, "Superseded by newer optimization proposal.")

    max_ver = db.scalar(
        select(func.max(SettlementProposal.version)).where(SettlementProposal.session_id == session_id)
    )
    next_version = int(max_ver or 0) + 1
    status = "proposed" if opt["total_offset"] > 0 else "no_cycle"

    prop = SettlementProposal(
        session_id=session_id,
        proposal_id=_uid(f"PROP-V{next_version}"),
        version=next_version,
        status=status,
        state_hash=opt["state_hash"],
        target_currency=target_currency.upper(),
        original_gross_obligations=opt["original_gross_obligations"],
        eligible_gross_obligations=opt["eligible_gross_obligations"],
        total_offset=opt["total_offset"],
        remaining_gross_obligations=opt["remaining_gross_obligations"],
        reduction_percentage=opt["reduction_percentage"],
        affected_business_ids_json=json.dumps(opt["affected_business_ids"]),
        result_json=json.dumps(opt),
        created_by=created_by,
    )
    db.add(prop)
    db.flush()
    if origin:
        db.add(
            ProposalOrigin(
                proposal_id=prop.proposal_id,
                session_id=session_id,
                simulation_id=origin["simulation_id"],
                objective=origin["objective"],
                constraints_json=json.dumps(origin["scope"]),
                first_version=origin["first_version"] or next_version,
            )
        )

    for bid in opt["affected_business_ids"]:
        db.add(
            ProposalApproval(
                session_id=session_id,
                proposal_id=prop.proposal_id,
                version=next_version,
                business_id=bid,
                decision="pending",
                actor_type="sandbox_participant",
            )
        )

    record_audit_event(
        db,
        session_id,
        "PROPOSAL_CREATED",
        (
            f"Created proposal v{next_version}: offset {opt['total_offset']} paise "
            f"({opt['reduction_percentage']}% reduction across {len(opt['affected_business_ids'])} businesses)."
            if opt["total_offset"] > 0
            else f"Created proposal v{next_version}: no valid netting cycle remains."
        ),
        actor=created_by,
        entity_type="proposal",
        entity_id=prop.proposal_id,
        payload={
            "version": next_version,
            "total_offset": opt["total_offset"],
            "remaining_gross": opt["remaining_gross_obligations"],
            "affected_businesses": opt["affected_business_ids"],
            "status": status,
            **(
                {"simulation_id": origin["simulation_id"], "objective": origin["objective"], "proposal_constraints": origin["scope"]}
                if origin
                else {}
            ),
        },
    )
    db.commit()
    db.refresh(prop)
    return serialize_proposal(db, prop)


def record_approval_action(
    db: Session,
    session_id: str,
    version: int,
    business_id: str,
    decision: str,
    approved_cap_paise: Optional[int] = None,
    excluded_invoice_ids: Optional[List[str]] = None,
    comment: str = "",
) -> Dict[str, Any]:
    """Record a sandbox participant decision on a specific proposal version.

    AI is NEVER allowed to invoke this function to approve on behalf of a business.
    When a restriction changes (reject, lower cap, exclude invoice, withdraw),
    this invalidates the old proposal, preserves constraints, and replans a fresh version!
    """
    bid = business_id.strip().upper()
    prop = db.scalar(
        select(SettlementProposal).where(
            SettlementProposal.session_id == session_id, SettlementProposal.version == version
        )
    )
    if prop is None:
        raise LookupError(f"Proposal v{version} not found.")
    if prop.status in ("executed", "superseded", "no_cycle"):
        raise ValueError(f"Proposal v{version} is '{prop.status}' and cannot accept new approval decisions.")

    approval = db.scalar(
        select(ProposalApproval).where(
            ProposalApproval.proposal_id == prop.proposal_id,
            ProposalApproval.business_id == bid,
        )
    )
    if approval is None:
        raise ValueError(f"Business '{bid}' is not an affected participant in proposal v{version}.")

    excl_list = [x.strip().upper() for x in (excluded_invoice_ids or []) if x.strip()]
    approval.decision = decision
    approval.approved_cap = approved_cap_paise
    approval.excluded_invoice_ids_json = json.dumps(excl_list)
    approval.comment = comment
    approval.actor_type = "sandbox_participant"

    replan_needed = False
    replan_reason = ""

    if decision == "withdrawn":
        db.add(
            RejectionConstraint(
                session_id=session_id,
                constraint_type="withdraw_business",
                target_id=bid,
                reason=comment or f"{bid} withdrew before execution of v{version}.",
                source_business_id=bid,
                source_proposal_version=version,
                active=True,
            )
        )
        biz = db.scalar(select(Business).where(Business.session_id == session_id, Business.business_id == bid))
        if biz is not None:
            biz.approval_status = "withdrawn"
            biz.active_status = False
        replan_needed = True
        replan_reason = f"Business {bid} withdrew from proposal v{version}."

    elif decision == "rejected":
        if excl_list:
            for iid in excl_list:
                db.add(
                    RejectionConstraint(
                        session_id=session_id,
                        constraint_type="exclude_invoice",
                        target_id=iid,
                        reason=comment or f"{bid} excluded {iid} on v{version}.",
                        source_business_id=bid,
                        source_proposal_version=version,
                        active=True,
                    )
                )
        else:
            # Rejecting without specifying individual invoices withdraws this participant from this netting round
            db.add(
                RejectionConstraint(
                    session_id=session_id,
                    constraint_type="withdraw_business",
                    target_id=bid,
                    reason=comment or f"{bid} rejected proposal v{version}.",
                    source_business_id=bid,
                    source_proposal_version=version,
                    active=True,
                )
            )
        replan_needed = True
        replan_reason = (
            f"Business {bid} rejected proposal v{version}"
            + (f" and excluded invoice(s): {', '.join(excl_list)}." if excl_list else ".")
        )

    elif decision == "approved_partial":
        if excl_list:
            for iid in excl_list:
                db.add(
                    RejectionConstraint(
                        session_id=session_id,
                        constraint_type="exclude_invoice",
                        target_id=iid,
                        reason=comment or f"{bid} excluded {iid} during partial approval of v{version}.",
                        source_business_id=bid,
                        source_proposal_version=version,
                        active=True,
                    )
                )
            replan_needed = True
        if approved_cap_paise is not None:
            db.add(
                RejectionConstraint(
                    session_id=session_id,
                    constraint_type="business_cap",
                    target_id=bid,
                    cap_amount=int(approved_cap_paise),
                    reason=comment or f"{bid} capped approval to {approved_cap_paise} paise on v{version}.",
                    source_business_id=bid,
                    source_proposal_version=version,
                    active=True,
                )
            )
            replan_needed = True
        replan_reason = f"Business {bid} approved a lower amount / partial exclusions on v{version}."

    elif excl_list:
        for iid in excl_list:
            db.add(
                RejectionConstraint(
                    session_id=session_id,
                    constraint_type="exclude_invoice",
                    target_id=iid,
                    reason=comment or f"{bid} excluded {iid} on v{version}.",
                    source_business_id=bid,
                    source_proposal_version=version,
                    active=True,
                )
            )
        replan_needed = True
        replan_reason = f"Business {bid} excluded invoice(s) {', '.join(excl_list)} on v{version}."

    record_audit_event(
        db,
        session_id,
        "APPROVAL_RECORDED",
        f"Participant {bid} recorded '{decision}' on proposal v{version}.",
        actor=f"sandbox_participant:{bid}",
        entity_type="proposal",
        entity_id=prop.proposal_id,
        payload={
            "version": version,
            "decision": decision,
            "approved_cap_paise": approved_cap_paise,
            "excluded_invoice_ids": excl_list,
            "comment": comment,
        },
    )

    replanned_proposal = None
    if replan_needed:
        prop.status = "rejected" if decision in ("rejected", "withdrawn") else "superseded"
        prop.invalidation_reason = replan_reason
        db.commit()
        replanned_proposal = create_proposal(
            db, session_id, created_by="replan_engine", target_currency=prop.target_currency,
            origin=proposal_origin(db, prop.proposal_id),
        )
        return {
            "action_proposal": serialize_proposal(db, prop),
            "replanned": True,
            "new_proposal": replanned_proposal,
        }

    # Check if all affected businesses approved
    db.flush()
    all_approvals = db.scalars(
        select(ProposalApproval).where(ProposalApproval.proposal_id == prop.proposal_id)
    ).all()
    if all_approvals and all(a.decision == "approved" for a in all_approvals):
        prop.status = "ready_to_execute"
        record_audit_event(
            db, session_id, "PROPOSAL_READY",
            f"All {len(all_approvals)} affected participants approved proposal v{version}.",
            actor="system", entity_type="proposal", entity_id=prop.proposal_id,
        )
    db.commit()
    return {
        "action_proposal": serialize_proposal(db, prop),
        "replanned": False,
        "new_proposal": None,
    }


def execute_settlement(
    db: Session,
    session_id: str,
    proposal_version: int,
    idempotency_key: Optional[str] = None,
    simulate_failure: bool = False,
) -> Dict[str, Any]:
    """Execute an approved settlement proposal atomically inside a DB transaction.

    Verifies before commit:
      - Idempotency (no repeated execution)
      - Proposal exists and is not already executed/superseded/no_cycle
      - All affected participants approved the EXACT same proposal version
      - Balances and constraints are unchanged since proposal creation (no stale proposal)
      - Selected invoices remain eligible & within capacity
      - Net financial position is preserved for every business
    Rolls back the entire transaction on any invariant or runtime failure.
    """
    idem_key = (idempotency_key or f"{session_id}:v{proposal_version}").strip()

    # Check idempotency first
    existing_exec = db.scalar(
        select(SettlementExecution).where(SettlementExecution.idempotency_key == idem_key)
    )
    if existing_exec is not None:
        if existing_exec.session_id != session_id or existing_exec.proposal_version != proposal_version:
            raise ValueError("This idempotency key was already used for a different settlement.")
        return serialize_execution(db, existing_exec)

    existing_ver_exec = db.scalar(
        select(SettlementExecution).where(
            SettlementExecution.session_id == session_id,
            SettlementExecution.proposal_version == proposal_version,
        )
    )
    if existing_ver_exec is not None:
        raise ValueError(f"Proposal v{proposal_version} has already been executed ({existing_ver_exec.execution_id}).")

    prop = db.scalar(
        select(SettlementProposal).where(
            SettlementProposal.session_id == session_id,
            SettlementProposal.version == proposal_version,
        )
    )
    if prop is None:
        raise LookupError(f"Proposal v{proposal_version} not found.")
    if prop.status in ("superseded", "rejected"):
        raise ValueError(f"Proposal v{proposal_version} is '{prop.status}' and cannot be executed.")
    if prop.status == "no_cycle" or prop.total_offset <= 0:
        raise ValueError(f"Proposal v{proposal_version} has zero offset and cannot be executed.")

    approvals = db.scalars(
        select(ProposalApproval)
        .where(ProposalApproval.proposal_id == prop.proposal_id)
        .order_by(ProposalApproval.business_id)
    ).all()
    affected_ids = set(json.loads(prop.affected_business_ids_json))
    approved_ids = {a.business_id for a in approvals if a.decision == "approved" and a.version == proposal_version}
    missing = sorted(affected_ids - approved_ids)
    if missing:
        raise ValueError(f"Missing participant approval(s) for proposal v{proposal_version}: {', '.join(missing)}.")

    # Verify state has not changed since proposal creation (stale proposal check)
    businesses = list_businesses(db, session_id)
    invoices_before = list_invoices(db, session_id)
    origin = proposal_origin(db, prop.proposal_id)
    constraints = merge_scope(get_active_constraints(db, session_id), origin and origin["scope"])
    live_hash = compute_state_hash(businesses, invoices_before, constraints)
    if live_hash != prop.state_hash:
        raise ValueError(
            f"Proposal v{proposal_version} is stale: ledger balances or restrictions changed since creation. Replan required."
        )

    prop_result = json.loads(prop.result_json)
    inv_offsets = [r for r in prop_result["invoice_level_offsets"] if r["offset_amount"] > 0]
    assert_offsets_respect_constraints(inv_offsets, constraints)

    # Atomic transaction execution
    exec_id = _uid("SETL")
    approval_snapshot = [
        {
            "business_id": a.business_id,
            "decision": a.decision,
            "approved_cap": a.approved_cap,
            "actor_type": a.actor_type,
            "comment": a.comment,
            "updated_at": _iso(a.updated_at),
        }
        for a in approvals
    ]

    try:
        # Track net positions before
        net_before: Dict[str, int] = {b["business_id"]: 0 for b in businesses}
        for inv in invoices_before:
            net_before[inv["debtor_id"]] = net_before.get(inv["debtor_id"], 0) - int(inv["outstanding_amount"])
            net_before[inv["creditor_id"]] = net_before.get(inv["creditor_id"], 0) + int(inv["outstanding_amount"])

        # Apply offsets invoice by invoice
        journal_rows: List[JournalEntry] = []
        for row in inv_offsets:
            inv_obj = db.scalar(
                select(Invoice).where(
                    Invoice.session_id == session_id,
                    Invoice.invoice_id == row["invoice_id"],
                )
            )
            if inv_obj is None:
                raise ValueError(f"Invoice {row['invoice_id']} disappeared before execution.")
            if inv_obj.outstanding_amount != row["outstanding_before"]:
                raise ValueError(f"Balance changed for invoice {inv_obj.invoice_number}.")
            if inv_obj.verification_status != "verified" or inv_obj.eligibility_status != "eligible" or inv_obj.dispute_status not in ("none", "resolved", ""):
                raise ValueError(f"Invoice {inv_obj.invoice_number} is no longer eligible.")
            offset_amt = int(row["offset_amount"])
            if offset_amt <= 0 or offset_amt > inv_obj.outstanding_amount:
                raise ValueError(f"Offset {offset_amt} exceeds balance for invoice {inv_obj.invoice_number}.")

            before_bal = int(inv_obj.outstanding_amount)
            after_bal = before_bal - offset_amt
            inv_obj.outstanding_amount = after_bal
            if after_bal == 0:
                inv_obj.eligibility_status = "settled"

            journal_rows.append(
                JournalEntry(
                    entry_id=_uid("JRN"),
                    session_id=session_id,
                    execution_id=exec_id,
                    invoice_id=inv_obj.invoice_id,
                    invoice_number=inv_obj.invoice_number,
                    debtor_id=inv_obj.debtor_id,
                    creditor_id=inv_obj.creditor_id,
                    offset_amount=offset_amt,
                    outstanding_before=before_bal,
                    outstanding_after=after_bal,
                    currency=inv_obj.currency,
                    entry_type="multilateral_offset",
                )
            )

        if simulate_failure:
            raise RuntimeError("Simulated mid-transaction failure to verify atomic rollback.")

        db.flush()

        # Verify post-execution net position preservation across ALL invoices in DB
        all_inv_after = db.scalars(select(Invoice).where(Invoice.session_id == session_id)).all()
        net_after: Dict[str, int] = {b["business_id"]: 0 for b in businesses}
        for inv_a in all_inv_after:
            net_after[inv_a.debtor_id] = net_after.get(inv_a.debtor_id, 0) - int(inv_a.outstanding_amount)
            net_after[inv_a.creditor_id] = net_after.get(inv_a.creditor_id, 0) + int(inv_a.outstanding_amount)

        if net_before != net_after:
            raise RuntimeError("Post-execution invariant failure: net financial positions changed!")

        gross_before = sum(int(i["outstanding_amount"]) for i in invoices_before)
        gross_after = sum(int(i.outstanding_amount) for i in all_inv_after)
        if gross_before - int(prop.total_offset) != gross_after:
            raise RuntimeError("Post-execution invariant failure: gross obligation delta mismatch!")

        post_verification = {
            "all_passed": True,
            "passed_count": 4,
            "total_checks": 4,
            "checks": [
                {"check": "all_participants_approved_same_version", "passed": True, "detail": f"v{proposal_version}: {sorted(affected_ids)}"},
                {"check": "post_exec_net_positions_preserved", "passed": True, "detail": "Exact integer match for every business."},
                {"check": "post_exec_gross_identity", "passed": True, "detail": f"{gross_before} - {prop.total_offset} = {gross_after}"},
                {"check": "atomic_journal_entries_written", "passed": True, "detail": f"{len(journal_rows)} ledger entries recorded."},
            ],
        }
        if origin:
            post_verification["checks"].append(
                {"check": "proposal_constraints_enforced", "passed": True, "detail": f"{len(scope_items(origin['scope']))} proposal-specific constraint(s) respected."}
            )
            post_verification["passed_count"] = post_verification["total_checks"] = 5

        exec_row = SettlementExecution(
            session_id=session_id,
            execution_id=exec_id,
            proposal_id=prop.proposal_id,
            proposal_version=proposal_version,
            idempotency_key=idem_key,
            status="committed",
            target_currency=prop.target_currency,
            total_offset=int(prop.total_offset),
            remaining_gross_obligations=gross_after,
            reduction_percentage=prop.reduction_percentage,
            approval_snapshot_json=json.dumps(approval_snapshot),
            before_snapshot_json=json.dumps({"gross": gross_before, "net_positions": net_before}),
            after_snapshot_json=json.dumps({"gross": gross_after, "net_positions": net_after}),
            verification_json=json.dumps(post_verification),
        )
        db.add(exec_row)
        db.flush()
        for jr in journal_rows:
            db.add(jr)

        prop.status = "executed"
        record_audit_event(
            db,
            session_id,
            "SETTLEMENT_EXECUTED",
            f"Atomically executed sandbox settlement {exec_id} (proposal v{proposal_version}, offset {prop.total_offset} paise, {len(journal_rows)} journal entries).",
            actor="settlement_engine",
            entity_type="execution",
            entity_id=exec_id,
            payload={"proposal_version": proposal_version, "total_offset": int(prop.total_offset), "remaining_gross": gross_after},
        )
        db.commit()
        db.refresh(exec_row)
        return serialize_execution(db, exec_row)

    except IntegrityError as exc:
        # Another request executed the same version first. Nothing from this attempt was kept.
        db.rollback()
        raise ValueError(f"Proposal v{proposal_version} has already been executed.") from exc

    except Exception as exc:
        db.rollback()
        record_audit_event(
            db,
            session_id,
            "SETTLEMENT_ROLLED_BACK",
            f"Execution of proposal v{proposal_version} rolled back cleanly: {exc}",
            actor="settlement_engine",
            entity_type="proposal",
            entity_id=prop.proposal_id,
            payload={"error": str(exc)},
        )
        db.commit()
        raise


def serialize_execution(db: Session, ex: SettlementExecution) -> Dict[str, Any]:
    journal = db.scalars(
        select(JournalEntry).where(JournalEntry.execution_id == ex.execution_id).order_by(JournalEntry.id)
    ).all()
    return {
        "execution_id": ex.execution_id,
        "session_id": ex.session_id,
        "proposal_id": ex.proposal_id,
        "proposal_version": ex.proposal_version,
        "idempotency_key": ex.idempotency_key,
        "status": ex.status,
        "target_currency": ex.target_currency,
        "total_offset": int(ex.total_offset),
        "remaining_gross_obligations": int(ex.remaining_gross_obligations),
        "reduction_percentage": ex.reduction_percentage,
        "approval_snapshot": json.loads(ex.approval_snapshot_json),
        "before_snapshot": json.loads(ex.before_snapshot_json),
        "after_snapshot": json.loads(ex.after_snapshot_json),
        "verification": json.loads(ex.verification_json),
        "executed_at": _iso(ex.executed_at),
        "journal_entries": [
            {
                "entry_id": j.entry_id,
                "invoice_id": j.invoice_id,
                "invoice_number": j.invoice_number,
                "debtor_id": j.debtor_id,
                "creditor_id": j.creditor_id,
                "offset_amount": int(j.offset_amount),
                "outstanding_before": int(j.outstanding_before),
                "outstanding_after": int(j.outstanding_after),
                "currency": j.currency,
                "entry_type": j.entry_type,
                "created_at": _iso(j.created_at),
            }
            for j in journal
        ],
    }


def list_executions(db: Session, session_id: str) -> List[Dict[str, Any]]:
    rows = db.scalars(
        select(SettlementExecution)
        .where(SettlementExecution.session_id == session_id)
        .order_by(SettlementExecution.id.desc())
    ).all()
    return [serialize_execution(db, ex) for ex in rows]


def list_audit_events(db: Session, session_id: str, limit: int = 200) -> List[Dict[str, Any]]:
    rows = db.scalars(
        select(AuditEvent)
        .where(AuditEvent.session_id == session_id)
        .order_by(AuditEvent.id.desc())
        .limit(limit)
    ).all()
    return [
        {
            "event_id": r.event_id,
            "event_type": r.event_type,
            "actor": r.actor,
            "entity_type": r.entity_type,
            "entity_id": r.entity_id,
            "summary": r.summary,
            "payload": json.loads(r.payload_json),
            "created_at": _iso(r.created_at),
        }
        for r in rows
    ]


def apply_simulator_mutation(db: Session, session_id: str, req: Dict[str, Any]) -> Dict[str, Any]:
    """Quick simulator actions that directly mutate persisted backend state and invalidate proposals."""
    action = req["action"]
    target_id = req["target_id"].strip().upper()
    reason = req.get("reason", "Sandbox simulator action")

    if action == "withdraw_business":
        biz = db.scalar(select(Business).where(Business.session_id == session_id, Business.business_id == target_id))
        if biz is None:
            raise LookupError(f"Business '{target_id}' not found.")
        biz.approval_status = "withdrawn"
        biz.active_status = False
        db.add(
            RejectionConstraint(
                session_id=session_id,
                constraint_type="withdraw_business",
                target_id=target_id,
                reason=reason,
                source_business_id=target_id,
                active=True,
            )
        )
        invalidate_open_proposals(db, session_id, f"Simulator withdrew {target_id}.")
        record_audit_event(db, session_id, "SIMULATOR_WITHDRAW", f"Withdrew business {target_id}.", actor="simulator", entity_type="business", entity_id=target_id)
        db.commit()

    elif action == "reactivate_business":
        biz = db.scalar(select(Business).where(Business.session_id == session_id, Business.business_id == target_id))
        if biz is None:
            raise LookupError(f"Business '{target_id}' not found.")
        biz.approval_status = "active"
        biz.active_status = True
        db.query(RejectionConstraint).filter_by(
            session_id=session_id, constraint_type="withdraw_business", target_id=target_id, active=True
        ).update({"active": False})
        invalidate_open_proposals(db, session_id, f"Simulator reactivated {target_id}.")
        record_audit_event(db, session_id, "SIMULATOR_REACTIVATE", f"Reactivated business {target_id}.", actor="simulator", entity_type="business", entity_id=target_id)
        db.commit()

    elif action == "exclude_invoice":
        inv = db.scalar(select(Invoice).where(Invoice.session_id == session_id, Invoice.invoice_id == target_id))
        if inv is None:
            raise LookupError(f"Invoice '{target_id}' not found.")
        db.add(
            RejectionConstraint(
                session_id=session_id,
                constraint_type="exclude_invoice",
                target_id=target_id,
                reason=reason,
                source_business_id="simulator",
                active=True,
            )
        )
        invalidate_open_proposals(db, session_id, f"Simulator excluded invoice {target_id}.")
        record_audit_event(db, session_id, "SIMULATOR_EXCLUDE", f"Excluded invoice {target_id}.", actor="simulator", entity_type="invoice", entity_id=target_id)
        db.commit()

    elif action == "dispute_invoice":
        inv = db.scalar(select(Invoice).where(Invoice.session_id == session_id, Invoice.invoice_id == target_id))
        if inv is None:
            raise LookupError(f"Invoice '{target_id}' not found.")
        inv.dispute_status = "open"
        invalidate_open_proposals(db, session_id, f"Invoice {inv.invoice_number} disputed.")
        record_audit_event(db, session_id, "SIMULATOR_DISPUTE", f"Marked invoice {inv.invoice_number} as disputed.", actor="simulator", entity_type="invoice", entity_id=target_id)
        db.commit()

    elif action == "clear_dispute":
        inv = db.scalar(select(Invoice).where(Invoice.session_id == session_id, Invoice.invoice_id == target_id))
        if inv is None:
            raise LookupError(f"Invoice '{target_id}' not found.")
        inv.dispute_status = "none"
        db.query(RejectionConstraint).filter_by(
            session_id=session_id, constraint_type="exclude_invoice", target_id=target_id, active=True
        ).update({"active": False})
        invalidate_open_proposals(db, session_id, f"Dispute cleared on {inv.invoice_number}.")
        record_audit_event(db, session_id, "SIMULATOR_CLEAR_DISPUTE", f"Cleared dispute on invoice {inv.invoice_number}.", actor="simulator", entity_type="invoice", entity_id=target_id)
        db.commit()

    elif action == "set_business_limit":
        biz = db.scalar(select(Business).where(Business.session_id == session_id, Business.business_id == target_id))
        if biz is None:
            raise LookupError(f"Business '{target_id}' not found.")
        limit_val = _resolve_optional_paise(req.get("limit_major"), req.get("limit_paise"))
        biz.settlement_limit = limit_val
        invalidate_open_proposals(db, session_id, f"Settlement limit updated on {target_id}.")
        record_audit_event(
            db, session_id, "SIMULATOR_LIMIT",
            f"Set settlement limit on {target_id} to {limit_val} paise.",
            actor="simulator", entity_type="business", entity_id=target_id,
        )
        db.commit()

    return get_network_graph_payload(db, session_id)
