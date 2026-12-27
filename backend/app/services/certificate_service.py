"""Downloadable JSON and PDF sandbox settlement certificate generator."""

from __future__ import annotations

import io
import json
from typing import Any, Dict

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.services.money import format_paise


def _amount(paise: int, currency: str) -> str:
    """The PDF's built-in Helvetica has no rupee sign and would print a black box."""
    return format_paise(paise, currency).replace("₹", "Rs. ")


def build_certificate_json(execution: Dict[str, Any], proposal: Dict[str, Any], journal: list[Dict[str, Any]]) -> bytes:
    """Build deterministic JSON settlement certificate payload."""
    payload = {
        "certificate_type": "NETZERO_SANDBOX_SETTLEMENT_CERTIFICATE",
        "disclaimer": (
            "SANDBOX SIMULATION ONLY. No real funds were moved. This document does not "
            "constitute regulatory approval, tax clearance, or legally binding settlement."
        ),
        "execution_id": execution["execution_id"],
        "proposal_id": execution["proposal_id"],
        "proposal_version": execution["proposal_version"],
        "idempotency_key": execution["idempotency_key"],
        "executed_at": execution["executed_at"],
        "currency": execution["target_currency"],
        "summary": {
            "original_gross_obligations_paise": proposal["original_gross_obligations"],
            "eligible_gross_obligations_paise": proposal["eligible_gross_obligations"],
            "total_offset_paise": execution["total_offset"],
            "remaining_gross_obligations_paise": execution["remaining_gross_obligations"],
            "reduction_percentage": execution["reduction_percentage"],
        },
        "proposal_constraints": proposal.get("origin"),
        "approvals_snapshot": execution["approval_snapshot"],
        "verification": execution["verification"],
        "journal_entries": journal,
    }
    return json.dumps(payload, indent=2, sort_keys=False).encode("utf-8")


def build_certificate_pdf(execution: Dict[str, Any], proposal: Dict[str, Any], journal: list[Dict[str, Any]]) -> bytes:
    """Generate a crisp institutional PDF sandbox settlement certificate using ReportLab."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
    )
    styles = getSampleStyleSheet()
    navy = colors.HexColor("#0B1628")
    cobalt = colors.HexColor("#1D4ED8")
    emerald = colors.HexColor("#059669")
    slate = colors.HexColor("#475569")
    border = colors.HexColor("#CBD5E1")
    bg_soft = colors.HexColor("#F8F7F4")

    title_style = ParagraphStyle("NZTitle", parent=styles["Heading1"], fontSize=20, textColor=navy, spaceAfter=2)
    subtitle_style = ParagraphStyle("NZSub", parent=styles["Normal"], fontSize=9.5, textColor=slate, spaceAfter=10)
    section_style = ParagraphStyle("NZSec", parent=styles["Heading2"], fontSize=11, textColor=navy, spaceBefore=12, spaceAfter=6)
    warn_style = ParagraphStyle("NZWarn", parent=styles["Normal"], fontSize=8, textColor=colors.HexColor("#9A3412"), leading=11)
    cell_style = ParagraphStyle("NZCell", parent=styles["Normal"], fontSize=8, textColor=navy, leading=10)

    ccy = execution["target_currency"]
    elements = [
        Paragraph("NETZERO — Sandbox Settlement Certificate", title_style),
        Paragraph("Settle more. Transfer less. · Autonomous Multilateral Invoice Netting Ledger", subtitle_style),
    ]

    banner_tbl = Table(
        [[Paragraph(
            "<b>SANDBOX SIMULATION NOTICE:</b> Synthetic demonstration data only. "
            "No real money moved and no banking rails were invoked. This record does not "
            "represent regulatory approval or legally binding settlement.",
            warn_style,
        )]],
        colWidths=[174 * mm],
    )
    banner_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#FFF7ED")),
        ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#FDBA74")),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    elements.append(banner_tbl)
    elements.append(Spacer(1, 10))

    meta_data = [
        ["Execution ID", execution["execution_id"], "Proposal Version", f"v{execution['proposal_version']}"],
        ["Proposal ID", execution["proposal_id"], "Currency", ccy],
        ["Executed At (UTC)", execution["executed_at"][:19].replace("T", " "), "Idempotency Key", execution["idempotency_key"][:28]],
        ["Status", execution["status"].upper(), "Invariants", "ALL PASSED" if execution["verification"].get("all_passed") else "FAILED"],
    ]
    meta_tbl = Table(meta_data, colWidths=[34 * mm, 55 * mm, 34 * mm, 51 * mm])
    meta_tbl.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.5, border),
        ("BACKGROUND", (0, 0), (0, -1), bg_soft),
        ("BACKGROUND", (2, 0), (2, -1), bg_soft),
        ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
        ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("TEXTCOLOR", (0, 0), (-1, -1), navy),
        ("TEXTCOLOR", (3, 3), (3, 3), emerald if execution["verification"].get("all_passed") else colors.red),
        ("PADDING", (0, 0), (-1, -1), 5),
    ]))
    elements.append(meta_tbl)

    elements.append(Paragraph("1. Settlement Financial Summary", section_style))
    sum_data = [
        ["Metric", "Amount (Major)", "Amount (Integer Paise)"],
        ["Original Gross Obligations", _amount(proposal["original_gross_obligations"], ccy), str(proposal["original_gross_obligations"])],
        ["Eligible Gross Obligations", _amount(proposal["eligible_gross_obligations"], ccy), str(proposal["eligible_gross_obligations"])],
        ["Total Multilateral Offset", _amount(execution["total_offset"], ccy), str(execution["total_offset"])],
        ["Remaining Gross Obligations", _amount(execution["remaining_gross_obligations"], ccy), str(execution["remaining_gross_obligations"])],
        ["Gross Reduction Percentage", f"{execution['reduction_percentage']}%", "Exact integer ratio"],
    ]
    sum_tbl = Table(sum_data, colWidths=[72 * mm, 52 * mm, 50 * mm])
    sum_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), navy),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("GRID", (0, 0), (-1, -1), 0.5, border),
        ("ALIGN", (1, 1), (-1, -1), "RIGHT"),
        ("BACKGROUND", (0, 3), (-1, 3), colors.HexColor("#ECFDF5")),
        ("TEXTCOLOR", (1, 3), (1, 3), emerald),
        ("FONTNAME", (0, 3), (-1, 3), "Helvetica-Bold"),
        ("PADDING", (0, 0), (-1, -1), 5),
    ]))
    elements.append(sum_tbl)

    elements.append(Paragraph("2. Journal Ledger Entries", section_style))
    j_data = [["Invoice #", "Debtor → Creditor", "Before", "Offset", "After"]]
    for row in journal[:60]:
        j_data.append([
            Paragraph(row["invoice_number"], cell_style),
            f"{row['debtor_id']} → {row['creditor_id']}",
            _amount(row["outstanding_before"], ccy),
            _amount(row["offset_amount"], ccy),
            _amount(row["outstanding_after"], ccy),
        ])
    if len(journal) > 60:
        j_data.append([f"... and {len(journal) - 60} more journal entries (see JSON export)", "", "", "", ""])
    j_tbl = Table(j_data, colWidths=[46 * mm, 36 * mm, 30 * mm, 30 * mm, 32 * mm])
    j_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), cobalt),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 7.5),
        ("GRID", (0, 0), (-1, -1), 0.4, border),
        ("ALIGN", (2, 1), (-1, -1), "RIGHT"),
        ("PADDING", (0, 0), (-1, -1), 4),
    ]))
    elements.append(j_tbl)

    elements.append(Paragraph("3. Participant Approval Snapshot", section_style))
    a_data = [["Business ID", "Decision", "Actor Type", "Comment"]]
    for ap in execution.get("approval_snapshot", []):
        a_data.append([
            ap["business_id"],
            ap["decision"].upper(),
            ap.get("actor_type", "sandbox_participant"),
            Paragraph(ap.get("comment") or "—", cell_style),
        ])
    a_tbl = Table(a_data, colWidths=[30 * mm, 34 * mm, 42 * mm, 68 * mm])
    a_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), bg_soft),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("GRID", (0, 0), (-1, -1), 0.4, border),
        ("PADDING", (0, 0), (-1, -1), 4),
    ]))
    elements.append(a_tbl)

    elements.append(Paragraph("4. Post-Execution Invariant Verification", section_style))
    v_data = [["Invariant Check", "Status", "Detail"]]
    for chk in execution.get("verification", {}).get("checks", []):
        v_data.append([
            chk["check"],
            "PASS" if chk["passed"] else "FAIL",
            Paragraph(chk.get("detail", ""), cell_style),
        ])
    v_tbl = Table(v_data, colWidths=[58 * mm, 18 * mm, 98 * mm])
    v_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), bg_soft),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 7.5),
        ("GRID", (0, 0), (-1, -1), 0.4, border),
        ("TEXTCOLOR", (1, 1), (1, -1), emerald),
        ("PADDING", (0, 0), (-1, -1), 4),
    ]))
    elements.append(v_tbl)

    doc.build(elements)
    return buf.getvalue()
