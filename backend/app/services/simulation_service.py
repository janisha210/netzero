"""Saved what-if results: comparison figures, staleness, and conversion into a proposal by a person.

A simulation never changes the ledger. Its constraints belong to that simulation and to any proposal
created from it. They are never written to businesses, invoices or the session's recorded restrictions.
"""

from __future__ import annotations

import json
from typing import Any, Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.entities import SettlementProposal, SettlementSimulation
from app.services.money import format_paise
from app.services.settlement_service import (
    _iso,
    _uid,
    compute_state_hash,
    create_proposal,
    get_active_constraints,
    list_businesses,
    list_invoices,
    merge_scope,
    record_audit_event,
    run_optimization_snapshot,
    scope_items,
    serialize_proposal,
)


class StaleSimulationError(ValueError):
    """The ledger moved on since the simulation was calculated."""


def _join(parts: List[str]) -> str:
    return parts[0] if len(parts) == 1 else f"{', '.join(parts[:-1])} and {parts[-1]}"


def build_comparison(base: Dict[str, Any], res: Dict[str, Any], scope: Dict[str, Any]) -> Dict[str, Any]:
    """Compare two solver results. Every figure is copied or subtracted from solver output."""
    before = {c["business_id"]: c["outgoing_offset"] for c in base["company_level_offsets"]}
    companies = []
    for c in res["company_level_offsets"]:
        bid = c["business_id"]
        role = "excluded" if bid in scope["withdrawn_business_ids"] else "limited" if bid in scope["business_caps"] else "indirect"
        change = c["outgoing_offset"] - before[bid]
        if change or role != "indirect":
            companies.append(
                {
                    "business_id": bid,
                    "business_name": c["business_name"],
                    "role": role,
                    "limit": scope["business_caps"].get(bid),
                    "offset_without": before[bid],
                    "offset_with": c["outgoing_offset"],
                    "change": change,
                }
            )
    checks = res["verification_results"]
    comparison = {
        "original_gross": res["original_gross_obligations"],
        "unconstrained_offset": base["total_offset"],
        "unconstrained_remaining": base["remaining_gross_obligations"],
        "unconstrained_reduction_percentage": base["reduction_percentage"],
        "constrained_offset": res["total_offset"],
        "remaining": res["remaining_gross_obligations"],
        "reduction_percentage": res["reduction_percentage"],
        "difference": res["total_offset"] - base["total_offset"],
        "affected_companies": companies,
        "net_positions_preserved": all(c["net_position_delta"] == 0 for c in res["company_level_offsets"]),
        "verification": {k: checks[k] for k in ("all_passed", "passed_count", "total_checks", "checks")},
    }
    comparison["explanation"] = _explain(comparison, scope, res)
    return comparison


def _explain(c: Dict[str, Any], scope: Dict[str, Any], res: Dict[str, Any]) -> str:
    names = {x["business_id"]: x["business_name"] for x in res["company_level_offsets"]}
    numbers = {x["invoice_id"]: x["invoice_number"] for x in res["invoice_level_offsets"]}
    numbers.update({x["invoice_id"]: x["invoice_number"] for x in res["excluded_invoices"]})
    acts = []
    if scope["withdrawn_business_ids"]:
        acts.append(f"leaving out {_join([names.get(b, b) for b in scope['withdrawn_business_ids']])}")
    if scope["excluded_invoice_ids"]:
        acts.append(f"leaving out invoice {_join([numbers.get(i, i) for i in scope['excluded_invoice_ids']])}")
    if scope["business_caps"]:
        acts.append(f"limiting {_join([f'{names.get(b, b)} to {format_paise(v)}' for b, v in scope['business_caps'].items()])}")
    full, now = format_paise(c["unconstrained_offset"]), format_paise(c["constrained_offset"])
    left, gross = format_paise(c["remaining"]), format_paise(c["original_gross"])
    if not acts:
        return f"No constraints were applied. {now} of the {gross} owed can be offset and {left} would still be paid as normal."
    lead = _join(acts)
    lead = lead[0].upper() + lead[1:]
    if c["difference"] == 0:
        text = f"{lead} does not change the result. {now} can still be offset and {left} would be paid as normal."
    else:
        text = (
            f"{lead} lowers the offset by {format_paise(-c['difference'])}, from {full} to {now}. "
            f"{left} of the {gross} owed would still be paid as normal, instead of {format_paise(c['unconstrained_remaining'])}."
        )
    indirect = [x["business_name"] for x in c["affected_companies"] if x["role"] == "indirect" and x["change"] < 0]
    if indirect:
        who = _join(indirect) if len(indirect) <= 3 else f"{len(indirect)} other companies"
        text += f" {who} also {'offsets' if len(indirect) == 1 else 'offset'} less because some of their payment circles depend on the constrained companies or invoices."
    if c["net_positions_preserved"] and c["verification"]["all_passed"]:
        text += " No company's net position changes."
    return text


def save_simulation(
    db: Session,
    session_id: str,
    *,
    run_id: Optional[str],
    objective: str,
    scope: Dict[str, Any],
    state_hash: str,
    base: Dict[str, Any],
    result: Dict[str, Any],
) -> SettlementSimulation:
    sim = SettlementSimulation(
        simulation_id=_uid("SIM"),
        session_id=session_id,
        run_id=run_id,
        objective=objective,
        constraints_json=json.dumps(scope),
        state_hash=state_hash,
        total_offset=result["total_offset"],
        comparison_json=json.dumps(build_comparison(base, result, scope)),
    )
    db.add(sim)
    db.commit()
    return sim


def simulations_by_run(db: Session, session_id: str, run_ids: List[str]) -> Dict[str, List[Dict[str, Any]]]:
    rows = db.scalars(
        select(SettlementSimulation)
        .where(SettlementSimulation.session_id == session_id, SettlementSimulation.run_id.in_(run_ids))
        .order_by(SettlementSimulation.id)
    ).all()
    if not rows:
        return {}
    businesses, invoices = list_businesses(db, session_id), list_invoices(db, session_id)
    recorded = get_active_constraints(db, session_id)
    out: Dict[str, List[Dict[str, Any]]] = {}
    for s in rows:
        scope = json.loads(s.constraints_json)
        out.setdefault(s.run_id, []).append(
            {
                "simulation_id": s.simulation_id,
                "objective": s.objective,
                "created_at": _iso(s.created_at),
                "is_current": compute_state_hash(businesses, invoices, merge_scope(recorded, scope)) == s.state_hash,
                "proposal_version": s.proposal_version,
                "constraints": scope_items(scope),
                "comparison": json.loads(s.comparison_json),
            }
        )
    return out


def create_proposal_from_simulation(db: Session, session_id: str, simulation_id: str) -> Dict[str, Any]:
    """Recalculate a saved simulation and store it as a proposal awaiting fresh human approvals."""
    sim = db.scalar(
        select(SettlementSimulation).where(
            SettlementSimulation.session_id == session_id, SettlementSimulation.simulation_id == simulation_id
        )
    )
    if sim is None:
        raise LookupError("This simulation was not found in the current workspace.")

    if sim.proposal_version is not None:
        existing = db.scalar(
            select(SettlementProposal).where(
                SettlementProposal.session_id == session_id, SettlementProposal.version == sim.proposal_version
            )
        )
        if existing is not None and existing.status in ("proposed", "ready_to_execute"):
            current = serialize_proposal(db, existing)
            if not current["is_stale"]:
                return {"proposal": current, "created": False}

    scope = json.loads(sim.constraints_json)
    fresh = run_optimization_snapshot(db, session_id, scope=scope)
    if fresh["state_hash"] != sim.state_hash or fresh["total_offset"] != sim.total_offset:
        record_audit_event(
            db, session_id, "SIMULATION_STALE",
            f"Refused to create a proposal from simulation {simulation_id}: the ledger changed after it was calculated.",
            actor="settlement_engine", entity_type="simulation", entity_id=simulation_id,
        )
        db.commit()
        raise StaleSimulationError(
            "Invoices, balances or restrictions changed after this simulation. Run the request again to recalculate it."
        )
    if not fresh["verification_results"]["all_passed"]:
        raise ValueError("The recalculated result did not pass every financial check, so no proposal was created.")
    if fresh["total_offset"] <= 0:
        raise ValueError("Nothing can be offset under these constraints, so there is no proposal to create.")

    proposal = create_proposal(
        db,
        session_id,
        created_by="sandbox_operator",
        origin={"simulation_id": simulation_id, "objective": sim.objective, "scope": scope, "first_version": None},
    )
    sim.proposal_version = proposal["version"]
    db.commit()
    return {"proposal": proposal, "created": True}
