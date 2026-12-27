"""Automated tests for NETZERO mathematical settlement engine and invariants."""

from __future__ import annotations

import random
import pytest

from app.optimization.engine import (
    build_obligation_multidigraph,
    find_candidate_cycles,
    optimize_multilateral_netting,
)
from app.services.money import compute_reduction_pct_str, format_paise, parse_major_to_paise
from app.verification.invariants import brute_force_max_circulation


def _biz(bid: str, currency: str = "INR", active: bool = True, status: str = "active", limit: int | None = None):
    return {
        "business_id": bid,
        "business_name": f"Company {bid}",
        "currency": currency,
        "approval_status": status,
        "settlement_limit": limit,
        "active_status": active,
    }


def _inv(
    iid: str,
    debtor: str,
    creditor: str,
    rupees: int,
    outstanding_rupees: int | None = None,
    currency: str = "INR",
    verification_status: str = "verified",
    eligibility_status: str = "eligible",
    dispute_status: str = "none",
):
    orig = rupees * 100
    out = orig if outstanding_rupees is None else outstanding_rupees * 100
    return {
        "invoice_id": iid,
        "invoice_number": f"INV-{iid}",
        "debtor_id": debtor,
        "creditor_id": creditor,
        "original_amount": orig,
        "outstanding_amount": out,
        "currency": currency,
        "verification_status": verification_status,
        "eligibility_status": eligibility_status,
        "dispute_status": dispute_status,
    }


def test_mandatory_verified_four_company_case():
    """Verify exact prompt numbers: 210000 gross, 190000 offset, 20000 remaining, ~90.47619%."""
    businesses = [_biz("A"), _biz("B"), _biz("C"), _biz("D")]
    invoices = [
        _inv("1", "A", "B", 80_000),
        _inv("2", "B", "C", 60_000),
        _inv("3", "C", "A", 50_000),
        _inv("4", "C", "D", 10_000),
        _inv("5", "D", "A", 10_000),
    ]

    res = optimize_multilateral_netting(businesses, invoices, target_currency="INR")
    assert res["verification_results"]["all_passed"] is True
    assert res["original_gross_obligations"] == 210_000 * 100
    assert res["eligible_gross_obligations"] == 210_000 * 100
    assert res["total_offset"] == 190_000 * 100
    assert res["remaining_gross_obligations"] == 20_000 * 100
    assert res["reduction_percentage"] == "90.47619"

    rem_map = {r["invoice_id"]: r["remaining_after"] for r in res["invoice_level_offsets"] if r["remaining_after"] > 0}
    assert rem_map == {"1": 20_000 * 100}


def test_mandatory_verified_case_after_d_withdraws():
    """When D withdraws: 150000 offset, 60000 remaining, exact remaining invoices."""
    businesses = [_biz("A"), _biz("B"), _biz("C"), _biz("D", status="withdrawn")]
    invoices = [
        _inv("1", "A", "B", 80_000),
        _inv("2", "B", "C", 60_000),
        _inv("3", "C", "A", 50_000),
        _inv("4", "C", "D", 10_000),
        _inv("5", "D", "A", 10_000),
    ]

    res = optimize_multilateral_netting(businesses, invoices, target_currency="INR", withdrawn_business_ids={"D"})
    assert res["verification_results"]["all_passed"] is True
    assert res["original_gross_obligations"] == 210_000 * 100
    assert res["total_offset"] == 150_000 * 100
    assert res["remaining_gross_obligations"] == 60_000 * 100

    rem_map = {
        (r["debtor_id"], r["creditor_id"]): r["remaining_after"]
        for r in res["invoice_level_offsets"]
        if r["remaining_after"] > 0
    }
    assert rem_map == {
        ("A", "B"): 30_000 * 100,
        ("B", "C"): 10_000 * 100,
        ("C", "D"): 10_000 * 100,
        ("D", "A"): 10_000 * 100,
    }

    excl_ids = {e["invoice_id"] for e in res["excluded_invoices"]}
    assert excl_ids == {"4", "5"}


def test_simple_three_company_cycle():
    businesses = [_biz("A"), _biz("B"), _biz("C")]
    invoices = [_inv("1", "A", "B", 5000), _inv("2", "B", "C", 5000), _inv("3", "C", "A", 5000)]
    res = optimize_multilateral_netting(businesses, invoices)
    assert res["verification_results"]["all_passed"] is True
    assert res["total_offset"] == 15_000 * 100
    assert res["remaining_gross_obligations"] == 0
    assert res["reduction_percentage"] == "100.00000"


def test_no_circular_obligations():
    businesses = [_biz("A"), _biz("B"), _biz("C")]
    invoices = [_inv("1", "A", "B", 10_000), _inv("2", "B", "C", 7_000)]
    res = optimize_multilateral_netting(businesses, invoices)
    assert res["verification_results"]["all_passed"] is True
    assert res["total_offset"] == 0
    assert res["remaining_gross_obligations"] == 17_000 * 100
    assert res["selected_cycles"] == []
    assert find_candidate_cycles(businesses, invoices) == []


def test_multiple_overlapping_cycles_beats_naive_greedy():
    """Construct graph where optimal circulation uses combined overlapping cycles."""
    businesses = [_biz("A"), _biz("B"), _biz("C"), _biz("D"), _biz("E")]
    # Two intersecting 3-cycles plus a 4-cycle sharing A->B
    invoices = [
        _inv("1", "A", "B", 10),
        _inv("2", "B", "C", 6),
        _inv("3", "C", "A", 6),
        _inv("4", "B", "D", 5),
        _inv("5", "D", "E", 5),
        _inv("6", "E", "A", 5),
    ]
    res = optimize_multilateral_netting(businesses, invoices)
    assert res["verification_results"]["all_passed"] is True
    # Cycle B->D->E->A->B (length 4) gives 4*5 = 20; Cycle A->B->C->A (length 3) gives 3*5 = 15
    # Total = 35 rupees = 3500 paise
    # Whereas greedily picking A->B->C->A (6) first would give 6*3 + 4*4 = 34!
    assert res["total_offset"] == 35 * 100
    assert res["remaining_gross_obligations"] == 2 * 100


def test_partial_settlements_and_lower_invoice_cap():
    businesses = [_biz("A"), _biz("B"), _biz("C")]
    invoices = [
        _inv("1", "A", "B", 10_000),
        _inv("2", "B", "C", 10_000),
        _inv("3", "C", "A", 10_000),
    ]
    res = optimize_multilateral_netting(businesses, invoices, invoice_caps={"2": 4_000 * 100})
    assert res["verification_results"]["all_passed"] is True
    assert res["total_offset"] == 12_000 * 100
    assert res["remaining_gross_obligations"] == 18_000 * 100


def test_rejected_and_disputed_and_unverified_invoices_excluded():
    businesses = [_biz("A"), _biz("B"), _biz("C")]
    invoices = [
        _inv("1", "A", "B", 1000),
        _inv("2", "B", "C", 1000),
        _inv("3", "C", "A", 1000),
        _inv("4", "A", "C", 500, dispute_status="open"),
        _inv("5", "C", "A", 500, verification_status="pending"),
        _inv("6", "B", "A", 500, eligibility_status="ineligible"),
    ]
    res = optimize_multilateral_netting(businesses, invoices, excluded_invoice_ids={"1"})
    assert res["verification_results"]["all_passed"] is True
    # Because invoice 1 is excluded, no valid cycle remains.
    assert res["total_offset"] == 0
    excl_ids = {e["invoice_id"] for e in res["excluded_invoices"]}
    assert excl_ids == {"1", "4", "5", "6"}


def test_parallel_invoices_preserved_in_multidigraph():
    businesses = [_biz("A"), _biz("B"), _biz("C")]
    invoices = [
        _inv("p1", "A", "B", 300),
        _inv("p2", "A", "B", 400),
        _inv("p3", "B", "C", 600),
        _inv("p4", "C", "A", 600),
    ]
    mg = build_obligation_multidigraph(businesses, invoices)
    assert mg.number_of_edges("A", "B") == 2

    res = optimize_multilateral_netting(businesses, invoices)
    assert res["verification_results"]["all_passed"] is True
    assert res["total_offset"] == 1800 * 100
    assert res["remaining_gross_obligations"] == 100 * 100
    by_id = {r["invoice_id"]: r["offset_amount"] for r in res["invoice_level_offsets"]}
    assert by_id["p1"] + by_id["p2"] == 600 * 100


def test_zero_balances_and_currency_mismatch():
    businesses = [_biz("A"), _biz("B"), _biz("C")]
    invoices = [
        _inv("1", "A", "B", 1000, outstanding_rupees=0),
        _inv("2", "B", "C", 1000, currency="USD"),
        _inv("3", "C", "A", 1000, currency="INR"),
    ]
    res = optimize_multilateral_netting(businesses, invoices, target_currency="INR")
    assert res["verification_results"]["all_passed"] is True
    assert res["total_offset"] == 0
    assert len(res["excluded_invoices"]) == 2


def test_participant_level_caps_node_splitting():
    businesses = [_biz("A", limit=6_000 * 100), _biz("B"), _biz("C")]
    invoices = [
        _inv("1", "A", "B", 10_000),
        _inv("2", "B", "C", 10_000),
        _inv("3", "C", "A", 10_000),
    ]
    res = optimize_multilateral_netting(businesses, invoices)
    assert res["verification_results"]["all_passed"] is True
    assert res["total_offset"] == 18_000 * 100
    comp_a = next(c for c in res["company_level_offsets"] if c["business_id"] == "A")
    assert comp_a["outgoing_offset"] == 6_000 * 100
    assert comp_a["incoming_offset"] == 6_000 * 100


def test_invalid_amounts_and_duplicates_raise():
    with pytest.raises(ValueError):
        parse_major_to_paise(12.34)  # float forbidden
    with pytest.raises(ValueError):
        parse_major_to_paise("-100")
    with pytest.raises(ValueError):
        parse_major_to_paise("10.123")
    assert parse_major_to_paise("80,000.50") == 8_000_050
    assert format_paise(8_000_000, "INR") == "₹80,000"
    assert compute_reduction_pct_str(190_000, 210_000, 5) == "90.47619"

    businesses = [_biz("A"), _biz("B")]
    with pytest.raises(ValueError):
        optimize_multilateral_netting(businesses, [_inv("dup", "A", "B", 100), _inv("dup", "B", "A", 100)])


def test_random_small_graphs_match_brute_force():
    """Verify exact optimality on 25 random small directed multigraphs with participant caps."""
    rng = random.Random(42)
    biz_ids = ["A", "B", "C", "D"]
    for trial in range(25):
        caps = {b: (rng.randint(1, 4) if rng.random() < 0.5 else None) for b in biz_ids}
        businesses = [_biz(b, limit=(c * 100 if c is not None else None)) for b, c in caps.items()]
        num_edges = rng.randint(3, 6)
        invoices = []
        raw_edges = []
        for idx in range(num_edges):
            u, v = rng.sample(biz_ids, 2)
            cap = rng.randint(1, 3)  # small integers (representing 100 paise units -> test directly with unit capacities)
            raw_edges.append({"debtor_id": u, "creditor_id": v, "capacity": cap})
            invoices.append(
                {
                    "invoice_id": f"t{trial}_e{idx}",
                    "invoice_number": f"INV-{trial}-{idx}",
                    "debtor_id": u,
                    "creditor_id": v,
                    "original_amount": cap,
                    "outstanding_amount": cap,
                    "currency": "INR",
                    "verification_status": "verified",
                    "eligibility_status": "eligible",
                    "dispute_status": "none",
                }
            )
        # Keep unscaled unit caps matching raw_edges
        businesses_unit = [_biz(b, limit=c) for b, c in caps.items()]
        res = optimize_multilateral_netting(businesses_unit, invoices, target_currency="INR")
        bf = brute_force_max_circulation(biz_ids, raw_edges, business_caps=caps)
        assert res["verification_results"]["all_passed"] is True
        assert res["total_offset"] == bf, f"Trial {trial}: solver={res['total_offset']} != brute_force={bf}"
