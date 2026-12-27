"""Reproducible synthetic demonstration scenarios for NETZERO.

Scenario A: Mandatory verified 4-company INR example (exact values from specification).
Scenario B: 15-business MSME network with overlapping cycles, parallel invoices & disputes.
Scenario C: 50-business financial network with interconnected & independent cycles.
"""

from __future__ import annotations

import random
from datetime import date, timedelta
from typing import Any, Dict, List, Tuple


def _inr(rupees: int) -> int:
    return int(rupees) * 100


def scenario_a() -> Tuple[str, List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Verified 4-company case: 210,000 gross -> 190,000 offset -> 20,000 remaining."""
    businesses = [
        {
            "business_id": "A",
            "business_name": "Aarav Textiles Pvt Ltd",
            "industry": "Textiles & Apparel",
            "currency": "INR",
            "approval_status": "active",
            "settlement_limit": None,
            "active_status": True,
        },
        {
            "business_id": "B",
            "business_name": "Bharat Freight Systems",
            "industry": "Logistics & Freight",
            "currency": "INR",
            "approval_status": "active",
            "settlement_limit": None,
            "active_status": True,
        },
        {
            "business_id": "C",
            "business_name": "Crest Packaging Co.",
            "industry": "Industrial Packaging",
            "currency": "INR",
            "approval_status": "active",
            "settlement_limit": None,
            "active_status": True,
        },
        {
            "business_id": "D",
            "business_name": "Deccan Precision Parts",
            "industry": "Precision Engineering",
            "currency": "INR",
            "approval_status": "active",
            "settlement_limit": None,
            "active_status": True,
        },
    ]

    invoices = [
        {
            "invoice_id": "INV-A-001",
            "invoice_number": "NZ-A-2026-001",
            "debtor_id": "A",
            "creditor_id": "B",
            "original_amount": _inr(80_000),
            "outstanding_amount": _inr(80_000),
            "invoice_date": "2026-11-01",
            "due_date": "2026-12-31",
            "currency": "INR",
            "verification_status": "verified",
            "eligibility_status": "eligible",
            "dispute_status": "none",
            "notes": "Q4 freight services corridor",
        },
        {
            "invoice_id": "INV-A-002",
            "invoice_number": "NZ-A-2026-002",
            "debtor_id": "B",
            "creditor_id": "C",
            "original_amount": _inr(60_000),
            "outstanding_amount": _inr(60_000),
            "invoice_date": "2026-11-04",
            "due_date": "2027-01-03",
            "currency": "INR",
            "verification_status": "verified",
            "eligibility_status": "eligible",
            "dispute_status": "none",
            "notes": "Corrugated transit crates batch",
        },
        {
            "invoice_id": "INV-A-003",
            "invoice_number": "NZ-A-2026-003",
            "debtor_id": "C",
            "creditor_id": "A",
            "original_amount": _inr(50_000),
            "outstanding_amount": _inr(50_000),
            "invoice_date": "2026-11-07",
            "due_date": "2027-01-06",
            "currency": "INR",
            "verification_status": "verified",
            "eligibility_status": "eligible",
            "dispute_status": "none",
            "notes": "Cotton lining & woven wraps",
        },
        {
            "invoice_id": "INV-A-004",
            "invoice_number": "NZ-A-2026-004",
            "debtor_id": "C",
            "creditor_id": "D",
            "original_amount": _inr(10_000),
            "outstanding_amount": _inr(10_000),
            "invoice_date": "2026-11-10",
            "due_date": "2027-01-09",
            "currency": "INR",
            "verification_status": "verified",
            "eligibility_status": "eligible",
            "dispute_status": "none",
            "notes": "Die-cut stamping blades",
        },
        {
            "invoice_id": "INV-A-005",
            "invoice_number": "NZ-A-2026-005",
            "debtor_id": "D",
            "creditor_id": "A",
            "original_amount": _inr(10_000),
            "outstanding_amount": _inr(10_000),
            "invoice_date": "2026-11-12",
            "due_date": "2027-01-11",
            "currency": "INR",
            "verification_status": "verified",
            "eligibility_status": "eligible",
            "dispute_status": "none",
            "notes": "Industrial felt gaskets",
        },
    ]
    return "Scenario A — Verified 4-Company Network", businesses, invoices


def _msme_names() -> List[Tuple[str, str]]:
    return [
        ("Meridian Steel Works", "Metallurgy"),
        ("Kaveri Logistics Hub", "Logistics"),
        ("Narmada Polymers", "Chemicals & Plastics"),
        ("Vindhya Electronics", "Electronics"),
        ("Sahyadri Packaging", "Packaging"),
        ("Godavari Agro Foods", "Agri Processing"),
        ("Tapti Machineries", "Industrial Equipment"),
        ("Indus Fasteners", "Auto Components"),
        ("Konkan Cold Chain", "Cold Storage"),
        ("Malwa Textiles", "Textiles"),
        ("Chambal Energy Grid", "Utilities"),
        ("Satpura Print Media", "Print & Labels"),
        ("Aravalli Ceramics", "Building Materials"),
        ("Deccan Tooling Lab", "Precision Tooling"),
        ("Nilgiri Paper Mills", "Paper & Pulp"),
        ("Coromandel Shipping", "Maritime Freight"),
        ("Krishna Pharma Labs", "Pharmaceuticals"),
        ("Tungabhadra Solar", "Renewables"),
        ("Sutlej Wire & Cable", "Electricals"),
        ("Ganga Hydraulics", "Fluid Systems"),
        ("Yamuna Foundry", "Casting & Forging"),
        ("Brahmputra Tea Co", "Beverages"),
        ("Sunderban Jute Works", "Natural Fibers"),
        ("Luni Mineral Corp", "Mining & Minerals"),
        ("Sabarmati Dye House", "Specialty Chemicals"),
        ("Mahi Rubber Seals", "Elastomers"),
        ("Beas Bearings Ltd", "Mechanical Parts"),
        ("Chenab Hardware", "Fasteners"),
        ("Ravi Automation", "Robotics"),
        ("Jhelum Fibre Optics", "Telecom Hardware"),
        ("Kosi Bearings Corp", "Industrial Parts"),
        ("Betwa Transformers", "Power Equipment"),
        ("Son Valley Cement", "Construction"),
        ("Damodar Valves", "Flow Control"),
        ("Subarnarekha Alloys", "Specialty Metals"),
        ("Mahanadi Containers", "Shipping Containers"),
        ("Pennar Solar Glass", "Optics & Glass"),
        ("Cauvery Pumps", "Water Systems"),
        ("Periyar Spice Exports", "Food Ingredients"),
        ("Mandovi Shipyard", "Marine Engineering"),
        ("Zuari Fertilizers", "Agrochemicals"),
        ("Tapi Resin Works", "Polymers"),
        ("Hampi Stone Craft", "Materials"),
        ("Palar Leather Goods", "Apparel"),
        ("Vaigai Yarn Spinners", "Textiles"),
        ("Netravati Marine", "Port Logistics"),
        ("Sharavati Power", "Energy"),
        ("Bhimashankar Agro", "Produce"),
        ("Bansagar Plastics", "Molding"),
        ("Panchmahal Forgings", "Heavy Engineering"),
    ]


def scenario_b(seed: int = 202615) -> Tuple[str, List[Dict[str, Any]], List[Dict[str, Any]]]:
    """15-business MSME network with overlapping cycles, parallel invoices, and disputed obligations."""
    rng = random.Random(seed)
    catalog = _msme_names()[:15]
    businesses = []
    for i, (name, industry) in enumerate(catalog, start=1):
        bid = f"B{i:02d}"
        businesses.append(
            {
                "business_id": bid,
                "business_name": name,
                "industry": industry,
                "currency": "INR",
                "approval_status": "active",
                "settlement_limit": _inr(450_000) if i in (2, 7) else None,
                "active_status": True,
            }
        )

    base_date = date(2026, 10, 15)
    invoices: List[Dict[str, Any]] = []
    seq = 1

    def add_inv(
        d: str,
        c: str,
        rupees: int,
        *,
        dispute: str = "none",
        verif: str = "verified",
        elig: str = "eligible",
        currency: str = "INR",
        notes: str = "",
    ) -> None:
        nonlocal seq
        inv_date = base_date + timedelta(days=(seq * 2) % 35)
        due = inv_date + timedelta(days=45)
        invoices.append(
            {
                "invoice_id": f"INV-B-{seq:03d}",
                "invoice_number": f"MSME-26-{seq:04d}",
                "debtor_id": d,
                "creditor_id": c,
                "original_amount": _inr(rupees),
                "outstanding_amount": _inr(rupees),
                "invoice_date": inv_date.isoformat(),
                "due_date": due.isoformat(),
                "currency": currency,
                "verification_status": verif,
                "eligibility_status": elig,
                "dispute_status": dispute,
                "notes": notes,
            }
        )
        seq += 1

    # Structured overlapping supply-chain cycles
    structured_cycles = [
        (["B01", "B02", "B03", "B04", "B05", "B01"], 120_000),
        (["B02", "B06", "B07", "B08", "B02"], 95_000),
        (["B04", "B09", "B10", "B11", "B04"], 78_000),
        (["B05", "B12", "B13", "B14", "B15", "B05"], 64_000),
        (["B03", "B07", "B12", "B03"], 52_000),
        (["B08", "B11", "B14", "B01", "B08"], 45_000),
    ]
    for cyc, amt in structured_cycles:
        for u, v in zip(cyc[:-1], cyc[1:]):
            jitter = rng.randint(0, 35) * 1_000
            add_inv(u, v, amt + jitter, notes="Core trade cycle obligation")

    # Parallel invoices between the same ordered pairs
    add_inv("B01", "B02", 42_000, notes="Parallel shipment batch #2")
    add_inv("B01", "B02", 28_000, notes="Parallel express surcharge")
    add_inv("B07", "B08", 35_000, notes="Parallel tooling invoice")

    # Realistic non-eligible items (disputed, unverified, currency mismatch)
    add_inv("B06", "B10", 54_000, dispute="open", notes="Quantity variance claim under review")
    add_inv("B09", "B13", 31_000, verif="pending", elig="ineligible", notes="Awaiting GRN confirmation")
    add_inv("B14", "B03", 2_500, currency="USD", notes="Export component invoice (USD)")
    add_inv("B15", "B09", 48_000, dispute="open", notes="Quality inspection dispute")

    return "Scenario B — 15-Business MSME Network", businesses, invoices


def scenario_c(seed: int = 202650) -> Tuple[str, List[Dict[str, Any]], List[Dict[str, Any]]]:
    """50-business financial network with interconnected and independent circular obligations."""
    rng = random.Random(seed)
    catalog = _msme_names()
    businesses = []
    for i, (name, industry) in enumerate(catalog, start=1):
        bid = f"C{i:02d}"
        businesses.append(
            {
                "business_id": bid,
                "business_name": name,
                "industry": industry,
                "currency": "INR",
                "approval_status": "active",
                "settlement_limit": _inr(800_000) if i % 10 == 0 else None,
                "active_status": True,
            }
        )

    base_date = date(2026, 10, 1)
    invoices: List[Dict[str, Any]] = []
    seq = 1

    def add_inv(d: str, c: str, rupees: int, *, dispute: str = "none", verif: str = "verified", elig: str = "eligible") -> None:
        nonlocal seq
        inv_date = base_date + timedelta(days=(seq * 3) % 45)
        due = inv_date + timedelta(days=60)
        invoices.append(
            {
                "invoice_id": f"INV-C-{seq:03d}",
                "invoice_number": f"NET50-{seq:04d}",
                "debtor_id": d,
                "creditor_id": c,
                "original_amount": _inr(rupees),
                "outstanding_amount": _inr(rupees),
                "invoice_date": inv_date.isoformat(),
                "due_date": due.isoformat(),
                "currency": "INR",
                "verification_status": verif,
                "eligibility_status": elig,
                "dispute_status": dispute,
                "notes": "Synthetic interconnected B2B trade obligation",
            }
        )
        seq += 1

    # 5 regional clusters of 8-10 businesses with internal cycles
    for cluster in range(5):
        start = cluster * 10 + 1
        members = [f"C{i:02d}" for i in range(start, start + 10)]
        # Ring across cluster
        amt = rng.randint(60, 150) * 1_000
        for i in range(len(members)):
            add_inv(members[i], members[(i + 1) % len(members)], amt + rng.randint(0, 40) * 1_000)
        # Two chord triangles inside cluster
        add_inv(members[0], members[3], rng.randint(40, 90) * 1_000)
        add_inv(members[3], members[6], rng.randint(40, 90) * 1_000)
        add_inv(members[6], members[0], rng.randint(40, 90) * 1_000)

    # Inter-cluster bridge cycle across all 5 clusters
    bridges = ["C01", "C11", "C21", "C31", "C41"]
    for i in range(len(bridges)):
        add_inv(bridges[i], bridges[(i + 1) % len(bridges)], rng.randint(80, 140) * 1_000)

    # Cross-cluster overlapping obligations
    for _ in range(18):
        u, v = rng.sample([b["business_id"] for b in businesses], 2)
        add_inv(u, v, rng.randint(25, 110) * 1_000)

    # A few disputed and unverified items
    for u, v in [("C04", "C15"), ("C22", "C38"), ("C44", "C08")]:
        add_inv(u, v, rng.randint(30, 70) * 1_000, dispute="open")
    for u, v in [("C19", "C27"), ("C33", "C49")]:
        add_inv(u, v, rng.randint(20, 50) * 1_000, verif="pending", elig="ineligible")

    return "Scenario C — 50-Business Network", businesses, invoices


def generate_random_scenario(num_businesses: int = 8, seed: int | None = None) -> Tuple[str, List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Generate a reproducible synthetic network with guaranteed circular obligations."""
    n = max(3, min(50, int(num_businesses)))
    actual_seed = seed if seed is not None else random.randint(1000, 999999)
    rng = random.Random(actual_seed)
    names = _msme_names()

    businesses = []
    for i in range(n):
        bid = f"G{i + 1:02d}"
        name, industry = names[i % len(names)]
        businesses.append(
            {
                "business_id": bid,
                "business_name": f"{name} #{i + 1}" if i >= len(names) else name,
                "industry": industry,
                "currency": "INR",
                "approval_status": "active",
                "settlement_limit": None,
                "active_status": True,
            }
        )

    ids = [b["business_id"] for b in businesses]
    invoices = []
    seq = 1
    base = date(2026, 11, 1)

    # Guarantee at least one spanning cycle + extra overlapping cycles
    ring_amt = rng.randint(40, 120) * 1_000
    for i in range(n):
        u, v = ids[i], ids[(i + 1) % n]
        amt = ring_amt + rng.randint(0, 40) * 1_000
        invoices.append(
            {
                "invoice_id": f"INV-G-{seq:03d}",
                "invoice_number": f"GEN-{actual_seed % 1000}-{seq:03d}",
                "debtor_id": u,
                "creditor_id": v,
                "original_amount": _inr(amt),
                "outstanding_amount": _inr(amt),
                "invoice_date": (base + timedelta(days=seq % 20)).isoformat(),
                "due_date": (base + timedelta(days=45 + seq % 20)).isoformat(),
                "currency": "INR",
                "verification_status": "verified",
                "eligibility_status": "eligible",
                "dispute_status": "none",
                "notes": f"Generated synthetic trade obligation (seed={actual_seed})",
            }
        )
        seq += 1

    extra_edges = min(n * 2, 40)
    for _ in range(extra_edges):
        u, v = rng.sample(ids, 2)
        amt = rng.randint(15, 95) * 1_000
        invoices.append(
            {
                "invoice_id": f"INV-G-{seq:03d}",
                "invoice_number": f"GEN-{actual_seed % 1000}-{seq:03d}",
                "debtor_id": u,
                "creditor_id": v,
                "original_amount": _inr(amt),
                "outstanding_amount": _inr(amt),
                "invoice_date": (base + timedelta(days=seq % 25)).isoformat(),
                "due_date": (base + timedelta(days=50 + seq % 25)).isoformat(),
                "currency": "INR",
                "verification_status": "verified",
                "eligibility_status": "eligible",
                "dispute_status": "open" if rng.random() < 0.08 else "none",
                "notes": f"Generated trade obligation (seed={actual_seed})",
            }
        )
        seq += 1

    return f"Synthetic {n}-Business Network (Seed {actual_seed})", businesses, invoices
