"""Financial correctness verification and independent brute-force reference solver."""

from __future__ import annotations

from itertools import product
from typing import Any, Dict, List, Optional, Set


def verify_settlement_result(
    result: Dict[str, Any],
    excluded_invoice_ids: Optional[Set[str]] = None,
    withdrawn_business_ids: Optional[Set[str]] = None,
    invoice_caps: Optional[Dict[str, int]] = None,
    business_caps: Optional[Dict[str, Optional[int]]] = None,
) -> Dict[str, Any]:
    """Verify every financial invariant on an optimization result.

    Checks:
      1. All offsets are non-negative integers.
      2. No offset exceeds invoice outstanding balance or effective capacity.
      3. No ineligible, disputed, unverified, excluded, or withdrawn invoice has positive offset.
      4. For every business, total outgoing offset == total incoming offset.
      5. For every business, net financial position before == net financial position after.
      6. Every business respects its participant-level settlement cap (if set).
      7. Gross accounting identity: original - total_offset == remaining.
      8. Cycle decomposition exactly reconstructs every invoice's offset_amount.
    """
    excluded_inv = set(excluded_invoice_ids or ())
    withdrawn_biz = set(withdrawn_business_ids or ())
    inv_caps = dict(invoice_caps or {})
    biz_caps = dict(business_caps or {})

    checks: List[Dict[str, Any]] = []

    def add_check(name: str, passed: bool, detail: str = "") -> None:
        checks.append({"check": name, "passed": bool(passed), "detail": detail})

    inv_rows = result["invoice_level_offsets"]
    comp_rows = result["company_level_offsets"]
    cycles = result["selected_cycles"]

    # 1. Integer non-negative offsets
    bad_types = [
        r["invoice_id"]
        for r in inv_rows
        if isinstance(r["offset_amount"], bool)
        or not isinstance(r["offset_amount"], int)
        or r["offset_amount"] < 0
    ]
    add_check(
        "non_negative_integer_offsets",
        len(bad_types) == 0,
        f"Violations: {bad_types}" if bad_types else "All offsets are non-negative integers.",
    )

    # 2. Capacity bounds & no new obligations
    cap_violations = []
    for r in inv_rows:
        max_cap = r["effective_capacity"] if r["eligible"] else 0
        if r["invoice_id"] in inv_caps:
            max_cap = min(max_cap, inv_caps[r["invoice_id"]])
        if r["offset_amount"] > r["outstanding_before"] or r["offset_amount"] > max_cap:
            cap_violations.append(r["invoice_id"])
        if r["remaining_after"] != r["outstanding_before"] - r["offset_amount"]:
            cap_violations.append(f"{r['invoice_id']}:remaining_mismatch")
        if r["remaining_after"] < 0 or r["remaining_after"] > r["outstanding_before"]:
            cap_violations.append(f"{r['invoice_id']}:new_obligation")
    add_check(
        "capacity_and_no_new_obligations",
        len(cap_violations) == 0,
        f"Violations: {cap_violations}" if cap_violations else "All offsets within capacity; no new obligations.",
    )

    # 3. Excluded / ineligible / withdrawn invoices untouched
    excl_violations = []
    for r in inv_rows:
        if r["offset_amount"] > 0:
            if not r["eligible"]:
                excl_violations.append(f"{r['invoice_id']}:ineligible")
            if r["invoice_id"] in excluded_inv:
                excl_violations.append(f"{r['invoice_id']}:excluded")
            if r["debtor_id"] in withdrawn_biz or r["creditor_id"] in withdrawn_biz:
                excl_violations.append(f"{r['invoice_id']}:withdrawn_party")
    add_check(
        "ineligible_and_withdrawn_untouched",
        len(excl_violations) == 0,
        f"Violations: {excl_violations}" if excl_violations else "No ineligible or withdrawn invoices offset.",
    )

    # 4 & 5. Flow conservation & net position preservation per business
    conservation_violations = []
    net_pos_violations = []
    biz_cap_violations = []
    for c in comp_rows:
        bid = c["business_id"]
        if c["outgoing_offset"] != c["incoming_offset"]:
            conservation_violations.append(bid)
        if c["net_position_before"] != c["net_position_after"] or c["net_position_delta"] != 0:
            net_pos_violations.append(bid)
        cap = biz_caps.get(bid, c.get("settlement_limit"))
        if cap is not None and (c["outgoing_offset"] > cap or c["incoming_offset"] > cap):
            biz_cap_violations.append(f"{bid}:{c['outgoing_offset']}>{cap}")

    add_check(
        "flow_conservation",
        len(conservation_violations) == 0,
        f"Unbalanced: {conservation_violations}"
        if conservation_violations
        else "Outgoing offset equals incoming offset for every business.",
    )
    add_check(
        "net_position_preservation",
        len(net_pos_violations) == 0,
        f"Changed: {net_pos_violations}"
        if net_pos_violations
        else "Every business preserved its exact net financial position.",
    )
    add_check(
        "participant_settlement_caps",
        len(biz_cap_violations) == 0,
        f"Exceeded: {biz_cap_violations}"
        if biz_cap_violations
        else "All participant-level settlement limits respected.",
    )

    # 6. Gross accounting identity
    sum_orig = sum(r["outstanding_before"] for r in inv_rows)
    sum_off = sum(r["offset_amount"] for r in inv_rows)
    sum_rem = sum(r["remaining_after"] for r in inv_rows)
    gross_ok = (
        sum_orig == result["original_gross_obligations"]
        and sum_off == result["total_offset"]
        and sum_rem == result["remaining_gross_obligations"]
        and sum_orig - sum_off == sum_rem
    )
    add_check(
        "gross_accounting_identity",
        gross_ok,
        f"{sum_orig} - {sum_off} = {sum_rem}",
    )

    # 7. Cycle decomposition matches invoice offsets exactly
    decomp_by_inv: Dict[str, int] = {}
    for cyc in cycles:
        amt = cyc["flow_amount"]
        for inv_id in cyc["invoice_ids"]:
            decomp_by_inv[inv_id] = decomp_by_inv.get(inv_id, 0) + amt
    actual_by_inv = {r["invoice_id"]: r["offset_amount"] for r in inv_rows if r["offset_amount"] > 0}
    decomp_ok = decomp_by_inv == actual_by_inv
    add_check(
        "cycle_decomposition_exact",
        decomp_ok,
        "Cycle flows reconstruct every invoice offset exactly."
        if decomp_ok
        else "Mismatch between cycle decomposition and invoice offsets.",
    )

    all_passed = all(c["passed"] for c in checks)
    return {
        "all_passed": all_passed,
        "passed_count": sum(1 for c in checks if c["passed"]),
        "total_checks": len(checks),
        "checks": checks,
    }


def brute_force_max_circulation(
    business_ids: List[str],
    edges: List[Dict[str, Any]],
    business_caps: Optional[Dict[str, Optional[int]]] = None,
) -> int:
    """Independent brute-force enumerator for small integer-capacity graphs (used in tests).

    Each item in `edges` has keys: debtor_id, creditor_id, capacity (small non-negative int).
    Returns the exact maximum sum of integer edge flows subject to conservation and caps.
    """
    caps = business_caps or {}
    ranges = [range(0, int(e["capacity"]) + 1) for e in edges]
    best = 0
    for assignment in product(*ranges):
        total = sum(assignment)
        if total <= best:
            continue
        out_sum = {b: 0 for b in business_ids}
        in_sum = {b: 0 for b in business_ids}
        for e, val in zip(edges, assignment):
            if val > 0:
                out_sum[e["debtor_id"]] += val
                in_sum[e["creditor_id"]] += val
        ok = True
        for b in business_ids:
            if out_sum[b] != in_sum[b]:
                ok = False
                break
            bcap = caps.get(b)
            if bcap is not None and out_sum[b] > bcap:
                ok = False
                break
        if ok:
            best = total
    return best
