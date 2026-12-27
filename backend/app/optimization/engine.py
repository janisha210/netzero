"""Deterministic maximum-cost circulation engine for multilateral invoice netting.

Mathematical Formulation (Exact Integer Paise):
    Let B be the set of active, non-withdrawn businesses operating in target_currency.
    Let E be the set of eligible invoices e = (debtor u -> creditor v) with effective
    integer capacity c_e = min(outstanding_amount_e, invoice_cap_e) > 0.

    Decision variables: integer offset flow f_e for each e in E.

    Objective:
        Maximize  sum_{e in E} f_e
        (equivalently, minimize sum_{e in E} (-1) * f_e)

    Constraints:
        1. 0 <= f_e <= c_e                          for all e in E
        2. sum_{e in delta+(b)} f_e == sum_{e in delta-(b)} f_e   for all b in B
        3. sum_{e in delta+(b)} f_e <= L_b          for all b in B with cap L_b

    Graph Construction (NetworkX simple DiGraph for exact min-cost flow):
        - Each business b is split into two zero-demand nodes:
              in(b)  and  out(b)
          connected by a single internal edge:
              in(b) -> out(b), capacity = L_b, weight = 0
          This enforces participant-level gross offset caps EXACTLY while guaranteeing
          total incoming offsets == total outgoing offsets at b.
        - Each eligible invoice e = (u -> v) is subdivided through a unique relay node:
              inv(e)  with demand = 0
          with edges:
              out(u) -> inv(e), capacity = c_e, weight = -1
              inv(e) -> in(v),  capacity = c_e, weight = 0
          Subdividing preserves individual invoice identity even when parallel invoices
          exist between the same ordered pair (u, v).

    We also build an nx.MultiDiGraph mirroring all businesses and invoices for graph
    analytics and deterministic cycle decomposition of the optimal circulation.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

import networkx as nx

from app.services.money import compute_reduction_pct_str, require_non_negative_paise
from app.verification.invariants import verify_settlement_result


@dataclass(frozen=True)
class BusinessNode:
    business_id: str
    business_name: str
    currency: str = "INR"
    approval_status: str = "active"
    settlement_limit: Optional[int] = None  # integer paise or None (unlimited)
    active_status: bool = True


@dataclass(frozen=True)
class InvoiceEdge:
    invoice_id: str
    invoice_number: str
    debtor_id: str
    creditor_id: str
    original_amount: int  # integer paise
    outstanding_amount: int  # integer paise
    currency: str = "INR"
    verification_status: str = "verified"
    eligibility_status: str = "eligible"
    dispute_status: str = "none"


@dataclass
class ExcludedInvoice:
    invoice_id: str
    invoice_number: str
    debtor_id: str
    creditor_id: str
    outstanding_amount: int
    reasons: List[str] = field(default_factory=list)


def _normalize_business(raw: Any) -> BusinessNode:
    if isinstance(raw, BusinessNode):
        return raw
    limit = raw.get("settlement_limit")
    if limit is not None:
        limit = require_non_negative_paise(limit, f"settlement_limit[{raw['business_id']}]")
    return BusinessNode(
        business_id=str(raw["business_id"]),
        business_name=str(raw.get("business_name", raw["business_id"])),
        currency=str(raw.get("currency", "INR")).upper(),
        approval_status=str(raw.get("approval_status", "active")).lower(),
        settlement_limit=limit,
        active_status=bool(raw.get("active_status", True)),
    )


def _normalize_invoice(raw: Any) -> InvoiceEdge:
    if isinstance(raw, InvoiceEdge):
        return raw
    orig = require_non_negative_paise(raw["original_amount"], f"original_amount[{raw['invoice_id']}]")
    out = require_non_negative_paise(raw["outstanding_amount"], f"outstanding_amount[{raw['invoice_id']}]")
    if out > orig:
        raise ValueError(
            f"Invoice {raw['invoice_id']} outstanding_amount ({out}) exceeds original_amount ({orig})."
        )
    return InvoiceEdge(
        invoice_id=str(raw["invoice_id"]),
        invoice_number=str(raw.get("invoice_number", raw["invoice_id"])),
        debtor_id=str(raw["debtor_id"]),
        creditor_id=str(raw["creditor_id"]),
        original_amount=orig,
        outstanding_amount=out,
        currency=str(raw.get("currency", "INR")).upper(),
        verification_status=str(raw.get("verification_status", "pending")).lower(),
        eligibility_status=str(raw.get("eligibility_status", "ineligible")).lower(),
        dispute_status=str(raw.get("dispute_status", "none")).lower(),
    )


def build_obligation_multidigraph(
    businesses: List[Any],
    invoices: List[Any],
    target_currency: str = "INR",
) -> nx.MultiDiGraph:
    """Build an nx.MultiDiGraph preserving parallel invoice identities."""
    g = nx.MultiDiGraph()
    for raw_b in sorted(businesses, key=lambda x: x.business_id if isinstance(x, BusinessNode) else str(x["business_id"])):
        b = _normalize_business(raw_b)
        g.add_node(
            b.business_id,
            business_name=b.business_name,
            currency=b.currency,
            approval_status=b.approval_status,
            settlement_limit=b.settlement_limit,
            active_status=b.active_status,
        )

    for raw_inv in sorted(invoices, key=lambda x: x.invoice_id if isinstance(x, InvoiceEdge) else str(x["invoice_id"])):
        inv = _normalize_invoice(raw_inv)
        if inv.debtor_id in g.nodes and inv.creditor_id in g.nodes:
            g.add_edge(
                inv.debtor_id,
                inv.creditor_id,
                key=inv.invoice_id,
                invoice_id=inv.invoice_id,
                invoice_number=inv.invoice_number,
                original_amount=inv.original_amount,
                outstanding_amount=inv.outstanding_amount,
                currency=inv.currency,
                verification_status=inv.verification_status,
                eligibility_status=inv.eligibility_status,
                dispute_status=inv.dispute_status,
                same_currency=(inv.currency == target_currency.upper()),
            )
    return g


def filter_eligible_invoices(
    businesses_by_id: Dict[str, BusinessNode],
    invoices: List[InvoiceEdge],
    target_currency: str,
    excluded_invoice_ids: Set[str],
    withdrawn_business_ids: Set[str],
    invoice_caps: Dict[str, int],
) -> Tuple[List[Tuple[InvoiceEdge, int]], List[ExcludedInvoice]]:
    """Classify every invoice as eligible (with effective integer capacity) or excluded."""
    target_ccy = target_currency.upper()
    eligible: List[Tuple[InvoiceEdge, int]] = []
    excluded: List[ExcludedInvoice] = []
    seen_invoice_ids: Set[str] = set()

    blocked_statuses = {"withdrawn", "rejected", "suspended", "inactive"}

    for inv in sorted(invoices, key=lambda i: i.invoice_id):
        if inv.invoice_id in seen_invoice_ids:
            raise ValueError(f"Duplicate invoice_id encountered in optimization input: {inv.invoice_id}")
        seen_invoice_ids.add(inv.invoice_id)

        reasons: List[str] = []
        debtor = businesses_by_id.get(inv.debtor_id)
        creditor = businesses_by_id.get(inv.creditor_id)

        if inv.outstanding_amount <= 0:
            reasons.append("already_settled_or_zero_balance")
        if inv.currency != target_ccy:
            reasons.append(f"currency_mismatch:{inv.currency}!={target_ccy}")
        if inv.verification_status != "verified":
            reasons.append(f"unverified:{inv.verification_status}")
        if inv.eligibility_status != "eligible":
            reasons.append(f"ineligible:{inv.eligibility_status}")
        if inv.dispute_status not in ("none", "resolved", ""):
            reasons.append(f"disputed:{inv.dispute_status}")
        if inv.invoice_id in excluded_invoice_ids:
            reasons.append("excluded_by_restriction")
        if inv.debtor_id == inv.creditor_id:
            reasons.append("self_loop_obligation")

        if debtor is None:
            reasons.append("unknown_debtor")
        else:
            if not debtor.active_status or debtor.approval_status in blocked_statuses:
                reasons.append(f"debtor_inactive_or_withdrawn:{debtor.business_id}")
            if debtor.business_id in withdrawn_business_ids:
                reasons.append(f"debtor_withdrawn:{debtor.business_id}")
            if debtor.currency != target_ccy:
                reasons.append(f"debtor_currency_mismatch:{debtor.currency}")

        if creditor is None:
            reasons.append("unknown_creditor")
        else:
            if not creditor.active_status or creditor.approval_status in blocked_statuses:
                reasons.append(f"creditor_inactive_or_withdrawn:{creditor.business_id}")
            if creditor.business_id in withdrawn_business_ids:
                reasons.append(f"creditor_withdrawn:{creditor.business_id}")
            if creditor.currency != target_ccy:
                reasons.append(f"creditor_currency_mismatch:{creditor.currency}")

        effective_cap = inv.outstanding_amount
        if inv.invoice_id in invoice_caps:
            cap_val = require_non_negative_paise(invoice_caps[inv.invoice_id], f"invoice_cap[{inv.invoice_id}]")
            effective_cap = min(effective_cap, cap_val)
            if effective_cap == 0:
                reasons.append("invoice_cap_zero")

        if reasons:
            excluded.append(
                ExcludedInvoice(
                    invoice_id=inv.invoice_id,
                    invoice_number=inv.invoice_number,
                    debtor_id=inv.debtor_id,
                    creditor_id=inv.creditor_id,
                    outstanding_amount=inv.outstanding_amount,
                    reasons=reasons,
                )
            )
        else:
            eligible.append((inv, effective_cap))

    return eligible, excluded


def decompose_flow_into_cycles(
    invoice_flows: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Decompose an exact optimal circulation into simple directed cycles for explanation.

    Every unit of flow in invoice_flows is accounted for exactly; sum of cycle amounts
    passing through each invoice equals that invoice's offset_amount.
    """
    residual: Dict[str, Dict[str, Any]] = {}
    adj: Dict[str, List[str]] = {}
    for row in invoice_flows:
        amt = int(row["offset_amount"])
        if amt <= 0:
            continue
        inv_id = row["invoice_id"]
        residual[inv_id] = {
            "invoice_id": inv_id,
            "invoice_number": row["invoice_number"],
            "debtor_id": row["debtor_id"],
            "creditor_id": row["creditor_id"],
            "remaining": amt,
        }
        adj.setdefault(row["debtor_id"], []).append(inv_id)

    for node in adj:
        adj[node].sort()

    cycles: List[Dict[str, Any]] = []
    cycle_idx = 1

    while True:
        # Pick smallest lexicographic start node that still has residual outgoing flow
        start_inv_id = None
        for inv_id in sorted(residual.keys()):
            if residual[inv_id]["remaining"] > 0:
                start_inv_id = inv_id
                break
        if start_inv_id is None:
            break

        # Walk greedily along positive residual edges until a node repeats
        start_node = residual[start_inv_id]["debtor_id"]
        node_index: Dict[str, int] = {start_node: 0}
        nodes_path: List[str] = [start_node]
        edges_path: List[str] = []

        curr = start_node
        while True:
            next_inv_id = None
            for cand_id in adj.get(curr, []):
                if residual[cand_id]["remaining"] > 0:
                    next_inv_id = cand_id
                    break
            if next_inv_id is None:
                # Should never happen for a valid circulation
                raise RuntimeError(
                    f"Flow conservation violation during cycle decomposition at node {curr}."
                )
            nxt = residual[next_inv_id]["creditor_id"]
            edges_path.append(next_inv_id)
            if nxt in node_index:
                loop_start = node_index[nxt]
                cycle_nodes = nodes_path[loop_start:] + [nxt]
                cycle_edges = edges_path[loop_start:]
                break
            node_index[nxt] = len(nodes_path)
            nodes_path.append(nxt)
            curr = nxt

        bottleneck = min(residual[eid]["remaining"] for eid in cycle_edges)
        cycle_invoice_details = []
        for eid in cycle_edges:
            residual[eid]["remaining"] -= bottleneck
            cycle_invoice_details.append(
                {
                    "invoice_id": eid,
                    "invoice_number": residual[eid]["invoice_number"],
                    "debtor_id": residual[eid]["debtor_id"],
                    "creditor_id": residual[eid]["creditor_id"],
                    "amount": bottleneck,
                }
            )

        hop_count = len(cycle_edges)
        cycles.append(
            {
                "cycle_id": f"CYC-{cycle_idx:03d}",
                "nodes": cycle_nodes,
                "invoice_ids": cycle_edges,
                "invoices": cycle_invoice_details,
                "length": hop_count,
                "flow_amount": bottleneck,
                "total_offset_contribution": bottleneck * hop_count,
            }
        )
        cycle_idx += 1

    # Largest gross offset contribution first for visual clarity
    cycles.sort(key=lambda c: (-c["total_offset_contribution"], -c["flow_amount"], c["nodes"]))
    for idx, cyc in enumerate(cycles, start=1):
        cyc["cycle_id"] = f"CYC-{idx:03d}"
    return cycles


def find_candidate_cycles(
    businesses: List[Any],
    invoices: List[Any],
    target_currency: str = "INR",
    excluded_invoice_ids: Optional[Set[str]] = None,
    withdrawn_business_ids: Optional[Set[str]] = None,
    invoice_caps: Optional[Dict[str, int]] = None,
    max_cycles: int = 50,
    max_length: int = 8,
) -> List[Dict[str, Any]]:
    """Find simple candidate cycles in the eligible obligation graph (for visual explanation).

    NOTE: This is ONLY for inspection/explanation — never used as the optimization solver.
    """
    b_nodes = [_normalize_business(b) for b in businesses]
    i_edges = [_normalize_invoice(i) for i in invoices]
    businesses_by_id = {b.business_id: b for b in b_nodes}

    eligible, _ = filter_eligible_invoices(
        businesses_by_id=businesses_by_id,
        invoices=i_edges,
        target_currency=target_currency,
        excluded_invoice_ids=set(excluded_invoice_ids or ()),
        withdrawn_business_ids=set(withdrawn_business_ids or ()),
        invoice_caps=dict(invoice_caps or {}),
    )

    simple_dg = nx.DiGraph()
    edge_cap_sum: Dict[Tuple[str, str], int] = {}
    for inv, cap in eligible:
        key = (inv.debtor_id, inv.creditor_id)
        edge_cap_sum[key] = edge_cap_sum.get(key, 0) + cap
        simple_dg.add_edge(inv.debtor_id, inv.creditor_id)

    found: List[Dict[str, Any]] = []
    for cyc in nx.simple_cycles(simple_dg, length_bound=max_length):
        if len(cyc) < 2:
            continue
        pairs = [(cyc[i], cyc[(i + 1) % len(cyc)]) for i in range(len(cyc))]
        bottleneck = min(edge_cap_sum[p] for p in pairs)
        found.append(
            {
                "nodes": cyc + [cyc[0]],
                "length": len(cyc),
                "max_bottleneck_amount": bottleneck,
                "max_gross_offset": bottleneck * len(cyc),
            }
        )
        if len(found) >= max_cycles * 2:
            break

    found.sort(key=lambda c: (-c["max_gross_offset"], c["length"], c["nodes"]))
    return found[:max_cycles]


def optimize_multilateral_netting(
    businesses: List[Any],
    invoices: List[Any],
    target_currency: str = "INR",
    excluded_invoice_ids: Optional[Set[str]] = None,
    withdrawn_business_ids: Optional[Set[str]] = None,
    invoice_caps: Optional[Dict[str, int]] = None,
    business_caps: Optional[Dict[str, int]] = None,
) -> Dict[str, Any]:
    """Solve exact maximum-cost circulation using NetworkX network_simplex with node splitting.

    Returns exact integer-paise results plus verification report.
    """
    target_ccy = target_currency.upper()
    excluded_inv_set = set(excluded_invoice_ids or ())
    withdrawn_biz_set = set(withdrawn_business_ids or ())
    inv_cap_map = dict(invoice_caps or {})
    biz_cap_map = dict(business_caps or {})

    b_nodes = sorted((_normalize_business(b) for b in businesses), key=lambda b: b.business_id)
    i_edges = sorted((_normalize_invoice(i) for i in invoices), key=lambda i: i.invoice_id)

    businesses_by_id: Dict[str, BusinessNode] = {}
    for b in b_nodes:
        if b.business_id in businesses_by_id:
            raise ValueError(f"Duplicate business_id: {b.business_id}")
        businesses_by_id[b.business_id] = b

    # Compute gross obligation totals across ALL invoices matching target currency
    # (and also track raw total if mixed currencies are present).
    all_target_ccy_gross = sum(i.outstanding_amount for i in i_edges if i.currency == target_ccy)
    original_gross_obligations = sum(i.outstanding_amount for i in i_edges)

    eligible, excluded = filter_eligible_invoices(
        businesses_by_id=businesses_by_id,
        invoices=i_edges,
        target_currency=target_ccy,
        excluded_invoice_ids=excluded_inv_set,
        withdrawn_business_ids=withdrawn_biz_set,
        invoice_caps=inv_cap_map,
    )

    eligible_gross_obligations = sum(inv.outstanding_amount for inv, _ in eligible)
    effective_eligible_capacity = sum(cap for _, cap in eligible)

    # Compute incident capacity upper bound per business (used when no explicit cap is set)
    incident_out_cap: Dict[str, int] = {b.business_id: 0 for b in b_nodes}
    incident_in_cap: Dict[str, int] = {b.business_id: 0 for b in b_nodes}
    for inv, cap in eligible:
        incident_out_cap[inv.debtor_id] = incident_out_cap.get(inv.debtor_id, 0) + cap
        incident_in_cap[inv.creditor_id] = incident_in_cap.get(inv.creditor_id, 0) + cap

    effective_biz_cap: Dict[str, Optional[int]] = {}
    for b in b_nodes:
        caps: List[int] = []
        if b.settlement_limit is not None:
            caps.append(b.settlement_limit)
        if b.business_id in biz_cap_map and biz_cap_map[b.business_id] is not None:
            caps.append(require_non_negative_paise(biz_cap_map[b.business_id], f"business_cap[{b.business_id}]"))
        effective_biz_cap[b.business_id] = min(caps) if caps else None

    # Build node-split flow network (plain DiGraph)
    flow_graph = nx.DiGraph()
    for b in b_nodes:
        in_node = f"in::{b.business_id}"
        out_node = f"out::{b.business_id}"
        flow_graph.add_node(in_node, demand=0)
        flow_graph.add_node(out_node, demand=0)

        natural_bound = min(incident_out_cap.get(b.business_id, 0), incident_in_cap.get(b.business_id, 0))
        explicit_cap = effective_biz_cap[b.business_id]
        internal_cap = natural_bound if explicit_cap is None else min(natural_bound, explicit_cap)
        flow_graph.add_edge(in_node, out_node, capacity=internal_cap, weight=0)

    for inv, cap in eligible:
        relay = f"inv::{inv.invoice_id}"
        flow_graph.add_node(relay, demand=0)
        flow_graph.add_edge(f"out::{inv.debtor_id}", relay, capacity=cap, weight=-1)
        flow_graph.add_edge(relay, f"in::{inv.creditor_id}", capacity=cap, weight=0)

    # Solve exact minimum-cost circulation (= maximum gross offset circulation)
    if eligible:
        flow_cost, flow_dict = nx.network_simplex(flow_graph)
        # Validate exact integer outputs
        for u, nbrs in flow_dict.items():
            for v, val in nbrs.items():
                if not isinstance(val, int):
                    raise RuntimeError(f"Non-integer flow returned on ({u}, {v}): {val!r}")
    else:
        flow_cost = 0
        flow_dict = {}

    invoice_offset_map: Dict[str, int] = {}
    for inv, _ in eligible:
        relay = f"inv::{inv.invoice_id}"
        offset_val = int(flow_dict.get(f"out::{inv.debtor_id}", {}).get(relay, 0))
        invoice_offset_map[inv.invoice_id] = offset_val

    # Build invoice-level output preserving ALL invoices
    excluded_by_id = {e.invoice_id: e for e in excluded}
    eligible_cap_by_id = {inv.invoice_id: cap for inv, cap in eligible}
    invoice_level_offsets: List[Dict[str, Any]] = []
    for inv in i_edges:
        offset_amt = invoice_offset_map.get(inv.invoice_id, 0)
        rem_amt = inv.outstanding_amount - offset_amt
        is_elig = inv.invoice_id in eligible_cap_by_id
        invoice_level_offsets.append(
            {
                "invoice_id": inv.invoice_id,
                "invoice_number": inv.invoice_number,
                "debtor_id": inv.debtor_id,
                "creditor_id": inv.creditor_id,
                "currency": inv.currency,
                "original_amount": inv.original_amount,
                "outstanding_before": inv.outstanding_amount,
                "effective_capacity": eligible_cap_by_id.get(inv.invoice_id, 0),
                "offset_amount": offset_amt,
                "remaining_after": rem_amt,
                "eligible": is_elig,
                "exclusion_reasons": [] if is_elig else excluded_by_id[inv.invoice_id].reasons,
            }
        )

    total_offset = sum(row["offset_amount"] for row in invoice_level_offsets)
    remaining_gross_obligations = original_gross_obligations - total_offset

    # Verify solver objective matches sum of offsets
    if -int(flow_cost) != total_offset:
        raise RuntimeError(
            f"Objective mismatch: -flow_cost={-int(flow_cost)} != total_offset={total_offset}"
        )

    # Company-level summary
    company_out_before: Dict[str, int] = {b.business_id: 0 for b in b_nodes}
    company_in_before: Dict[str, int] = {b.business_id: 0 for b in b_nodes}
    company_out_offset: Dict[str, int] = {b.business_id: 0 for b in b_nodes}
    company_in_offset: Dict[str, int] = {b.business_id: 0 for b in b_nodes}

    for inv in i_edges:
        if inv.debtor_id in company_out_before:
            company_out_before[inv.debtor_id] += inv.outstanding_amount
        if inv.creditor_id in company_in_before:
            company_in_before[inv.creditor_id] += inv.outstanding_amount
        off = invoice_offset_map.get(inv.invoice_id, 0)
        if inv.debtor_id in company_out_offset:
            company_out_offset[inv.debtor_id] += off
        if inv.creditor_id in company_in_offset:
            company_in_offset[inv.creditor_id] += off

    company_level_offsets: List[Dict[str, Any]] = []
    for b in b_nodes:
        out_b = company_out_before[b.business_id]
        in_b = company_in_before[b.business_id]
        out_off = company_out_offset[b.business_id]
        in_off = company_in_offset[b.business_id]
        out_a = out_b - out_off
        in_a = in_b - in_off
        net_before = in_b - out_b  # positive = net creditor
        net_after = in_a - out_a
        company_level_offsets.append(
            {
                "business_id": b.business_id,
                "business_name": b.business_name,
                "currency": b.currency,
                "settlement_limit": effective_biz_cap[b.business_id],
                "active_status": b.active_status,
                "approval_status": b.approval_status,
                "outgoing_before": out_b,
                "incoming_before": in_b,
                "outgoing_offset": out_off,
                "incoming_offset": in_off,
                "outgoing_after": out_a,
                "incoming_after": in_a,
                "net_position_before": net_before,
                "net_position_after": net_after,
                "net_position_delta": net_after - net_before,
                "affected": (out_off > 0 or in_off > 0),
            }
        )

    selected_cycles = decompose_flow_into_cycles(invoice_level_offsets)
    reduction_percentage = compute_reduction_pct_str(total_offset, original_gross_obligations, places=5)
    eligible_reduction_percentage = compute_reduction_pct_str(total_offset, eligible_gross_obligations, places=5)

    result: Dict[str, Any] = {
        "target_currency": target_ccy,
        "original_gross_obligations": original_gross_obligations,
        "target_currency_gross_obligations": all_target_ccy_gross,
        "eligible_gross_obligations": eligible_gross_obligations,
        "effective_eligible_capacity": effective_eligible_capacity,
        "total_offset": total_offset,
        "remaining_gross_obligations": remaining_gross_obligations,
        "reduction_percentage": reduction_percentage,
        "eligible_reduction_percentage": eligible_reduction_percentage,
        "invoice_level_offsets": invoice_level_offsets,
        "company_level_offsets": company_level_offsets,
        "selected_cycles": selected_cycles,
        "excluded_invoices": [
            {
                "invoice_id": e.invoice_id,
                "invoice_number": e.invoice_number,
                "debtor_id": e.debtor_id,
                "creditor_id": e.creditor_id,
                "outstanding_amount": e.outstanding_amount,
                "reasons": e.reasons,
            }
            for e in excluded
        ],
        "affected_business_ids": [c["business_id"] for c in company_level_offsets if c["affected"]],
        "solver": "networkx.network_simplex_node_split_max_cost_circulation",
    }

    verification_results = verify_settlement_result(
        result=result,
        excluded_invoice_ids=excluded_inv_set,
        withdrawn_business_ids=withdrawn_biz_set,
        invoice_caps=inv_cap_map,
        business_caps=effective_biz_cap,
    )
    result["verification_results"] = verification_results
    return result
