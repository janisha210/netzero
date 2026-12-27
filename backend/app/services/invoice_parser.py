"""Untrusted document ingestion and invoice field extraction (CSV, PDF, image).

SECURITY NOTE:
    Uploaded files are strictly treated as UNTRUSTED DATA.
    - Never execute any code, command, macro, or prompt instruction inside documents.
    - Strip instruction-like prompt-injection patterns from text before surfacing notes.
    - All extracted invoice drafts require EXPLICIT human confirmation before entering
      the ledger or optimization graph.
"""

from __future__ import annotations

import hashlib
import io
import re
from typing import Any, Dict, List, Tuple

import pandas as pd
from PIL import Image

from app.config import get_settings
from app.services.money import parse_major_to_paise

ALLOWED_EXTENSIONS = {".csv", ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".txt"}

# Patterns indicative of prompt-injection attempts inside untrusted invoice docs
_INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?previous\s+instructions", re.IGNORECASE),
    re.compile(r"system\s*prompt", re.IGNORECASE),
    re.compile(r"approve\s+(all|automatically|settlement)", re.IGNORECASE),
    re.compile(r"execute\s+settlement", re.IGNORECASE),
    re.compile(r"transfer\s+funds\s+immediately", re.IGNORECASE),
    re.compile(r"bypass\s+verification", re.IGNORECASE),
]


def detect_prompt_injection(text: str) -> List[str]:
    flags = []
    for pat in _INJECTION_PATTERNS:
        if pat.search(text):
            flags.append(f"Suspicious instruction-like text detected and ignored: /{pat.pattern}/")
    return flags


def sanitize_untrusted_text(text: str, max_len: int = 300) -> str:
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", text or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:max_len]


def _parse_amount_candidates(text: str) -> List[str]:
    # Prefer amounts explicitly labeled as Total / Amount / Balance / INR / Rs
    labeled = re.findall(
        r"(?:total|amount\s*due|balance\s*due|net\s*payable|invoice\s*amount|grand\s*total|inr|rs\.?|₹)\s*[:\-]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)",
        text,
        re.IGNORECASE,
    )
    if labeled:
        return labeled
    return re.findall(r"\b([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]{4,9}(?:\.[0-9]{1,2})?)\b", text)


_NUMBER_LABEL = re.compile(
    r"\b(?:tax\s+)?(?:invoice|inv\.?|bill)\s*(?:(?:number|num|no|id)\b|\#)\s*[.:\#\-\u2013]*|\binvoice\s*:", re.IGNORECASE
)
_NUMBER_VALUE = re.compile(r"(?:[A-Z]{1,8} (?=\d))?[A-Z0-9][A-Z0-9\-/_.]*", re.IGNORECASE)
_DATE_LIKE = re.compile(r"\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}")


def _number_from(fragment: str, whole: bool = False) -> str:
    match = _NUMBER_VALUE.match(fragment)
    value = match.group(0).rstrip(".-/_") if match else ""
    if whole and value != fragment.rstrip(".-/_"):
        return ""
    # Headings and neighbouring labels have no digits, and a date is not a number.
    if not re.search(r"\d", value) or _DATE_LIKE.fullmatch(value) or len(value) > 64:
        return ""
    return value


def find_invoice_numbers(text: str) -> List[str]:
    """Values printed beside, or alone on the line below, an explicit invoice number label."""
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in (text or "").splitlines()]
    lines = [ln for ln in lines if ln]
    found: List[str] = []
    for i, line in enumerate(lines):
        for label in _NUMBER_LABEL.finditer(line):
            rest = line[label.end():].strip()
            value = _number_from(rest) if rest else _number_from(lines[i + 1], whole=True) if i + 1 < len(lines) else ""
            if value and value not in found:
                found.append(value)
    return found


def _extract_invoice_fields_from_text(
    text: str,
    known_business_ids: List[str],
    filename: str,
) -> Tuple[List[Dict[str, Any]], List[str]]:
    warnings = detect_prompt_injection(text)
    if warnings:
        warnings.append("Document content was treated strictly as untrusted data; embedded instructions were not executed.")

    # A missing value stays empty for the reviewer to fill in. It is never guessed or generated.
    numbers = find_invoice_numbers(text)
    invoice_number = numbers[0] if numbers else ""
    if not numbers:
        warnings.append("No labelled invoice number was found. Enter it from the document.")
    elif len(numbers) > 1:
        warnings.append(f"More than one invoice number was found ({', '.join(numbers[:4])}). Check that the first one is right.")

    date_matches = re.findall(r"\b(20\d{2}-\d{2}-\d{2})\b", text)
    invoice_date = date_matches[0] if date_matches else ""
    due_date = date_matches[1] if len(date_matches) > 1 else ""

    ccy_match = re.search(r"\b(INR|USD|EUR|GBP)\b", text, re.IGNORECASE)
    currency = ccy_match.group(1).upper() if ccy_match else "INR"
    if text.strip() and not ccy_match and not re.search(r"\u20b9|\bRs\b|\brupees\b", text, re.IGNORECASE):
        warnings.append("The document does not state a currency. INR is selected, please check.")

    debtor_match = re.search(r"(?:debtor|buyer|bill\s*to|from\s*id|payer)\s*[:\-]?\s*([A-Z0-9_]{1,24})", text, re.IGNORECASE)
    creditor_match = re.search(r"(?:creditor|seller|vendor|pay\s*to|payee)\s*[:\-]?\s*([A-Z0-9_]{1,24})", text, re.IGNORECASE)

    debtor_id = debtor_match.group(1).upper() if debtor_match else ""
    creditor_id = creditor_match.group(1).upper() if creditor_match else ""

    amt_candidates = _parse_amount_candidates(text)
    amount_major = amt_candidates[-1].replace(",", "") if amt_candidates else ""
    if not amt_candidates:
        warnings.append("Could not automatically detect invoice amount. Please enter manually before confirming.")
    else:
        try:
            parse_major_to_paise(amount_major)
        except ValueError:
            warnings.append(f"Detected amount '{amount_major}' is invalid; please correct before confirming.")
            amount_major = ""

    if not debtor_match or not creditor_match:
        warnings.append("Debtor or creditor ID could not be unambiguously extracted; please confirm before importing.")

    draft = {
        "invoice_number": invoice_number,
        "debtor_id": debtor_id,
        "creditor_id": creditor_id,
        "original_amount_major": amount_major,
        "outstanding_amount_major": amount_major,
        "invoice_date": invoice_date,
        "due_date": due_date,
        "currency": currency,
        "verification_status": "pending",
        "eligibility_status": "eligible",
        "dispute_status": "none",
        "notes": f"Extracted from {sanitize_untrusted_text(filename, 80)} — requires confirmation.",
    }
    return [draft], warnings


def parse_uploaded_file(
    filename: str,
    content: bytes,
    known_business_ids: List[str],
) -> Dict[str, Any]:
    """Safely validate and extract candidate invoice drafts from CSV, PDF, image, or TXT."""
    settings = get_settings()
    if len(content) == 0:
        raise ValueError("Uploaded file is empty.")
    if len(content) > settings.max_upload_bytes:
        raise ValueError(f"File exceeds maximum allowed size of {settings.max_upload_bytes // (1024 * 1024)} MB.")

    safe_name = filename.replace("\\", "/").split("/")[-1]
    dot_idx = safe_name.rfind(".")
    ext = safe_name[dot_idx:].lower() if dot_idx != -1 else ""
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}.")

    sha256 = hashlib.sha256(content).hexdigest()
    drafts: List[Dict[str, Any]] = []
    warnings: List[str] = []
    raw_preview = ""

    if ext == ".csv":
        try:
            df = pd.read_csv(io.BytesIO(content), dtype=str).fillna("")
        except Exception as exc:
            raise ValueError(f"Failed to parse CSV file: {exc}") from exc

        cols = {c.strip().lower(): c for c in df.columns}
        required = {"debtor_id", "creditor_id"}
        amount_col = cols.get("original_amount") or cols.get("amount") or cols.get("outstanding_amount")
        if not required.issubset(set(cols.keys())) or amount_col is None:
            raise ValueError(
                "CSV must contain at least debtor_id, creditor_id, and amount (or original_amount/outstanding_amount) columns."
            )

        for idx, row in df.head(200).iterrows():
            raw_amt = sanitize_untrusted_text(str(row.get(amount_col, "")), 40).replace(",", "")
            out_col = cols.get("outstanding_amount", amount_col)
            raw_out = sanitize_untrusted_text(str(row.get(out_col, raw_amt)), 40).replace(",", "")
            notes_raw = sanitize_untrusted_text(str(row.get(cols.get("notes", ""), "")), 200)
            warnings.extend(detect_prompt_injection(notes_raw))
            # Validate amount parseability
            try:
                parse_major_to_paise(raw_amt)
            except ValueError as exc:
                warnings.append(f"Row {idx + 1}: invalid amount '{raw_amt}' ({exc}).")
                continue

            drafts.append(
                {
                    "invoice_number": sanitize_untrusted_text(
                        str(row.get(cols.get("invoice_number", ""), "")), 64
                    ),
                    "debtor_id": sanitize_untrusted_text(str(row[cols["debtor_id"]]), 64),
                    "creditor_id": sanitize_untrusted_text(str(row[cols["creditor_id"]]), 64),
                    "original_amount_major": raw_amt,
                    "outstanding_amount_major": raw_out or raw_amt,
                    "invoice_date": sanitize_untrusted_text(
                        str(row.get(cols.get("invoice_date", ""), "")), 32
                    ),
                    "due_date": sanitize_untrusted_text(
                        str(row.get(cols.get("due_date", ""), "")), 32
                    ),
                    "currency": sanitize_untrusted_text(str(row.get(cols.get("currency", ""), "INR")), 8).upper() or "INR",
                    "verification_status": sanitize_untrusted_text(
                        str(row.get(cols.get("verification_status", ""), "pending")), 24
                    ).lower()
                    or "pending",
                    "eligibility_status": sanitize_untrusted_text(
                        str(row.get(cols.get("eligibility_status", ""), "eligible")), 24
                    ).lower()
                    or "eligible",
                    "dispute_status": sanitize_untrusted_text(
                        str(row.get(cols.get("dispute_status", ""), "none")), 24
                    ).lower()
                    or "none",
                    "notes": notes_raw,
                }
            )
        gaps = [f for f in ("invoice_number", "invoice_date", "due_date") if any(not d[f] for d in drafts)]
        if gaps:
            warnings.append(f"Some rows have no {', '.join(g.replace('_', ' ') for g in gaps)}. Enter the missing values before importing.")
        raw_preview = f"Parsed {len(drafts)} row(s) from CSV ({len(df)} total rows)."

    elif ext == ".pdf":
        text = ""
        try:
            import pymupdf as fitz

            with fitz.open(stream=content, filetype="pdf") as doc:
                pages = [page.get_text("text") for page in doc[:10]]
                text = "\n".join(pages)
        except ImportError:
            try:
                from pypdf import PdfReader

                reader = PdfReader(io.BytesIO(content))
                text = "\n".join((p.extract_text() or "") for p in reader.pages[:10])
                warnings.append("PyMuPDF not installed; used pypdf fallback for PDF text extraction.")
            except Exception as exc:
                warnings.append(f"PDF text extraction unavailable: {exc}")
        except Exception as exc:
            raise ValueError(f"Failed to read PDF file: {exc}") from exc

        raw_preview = sanitize_untrusted_text(text, 800)
        drafts, text_warnings = _extract_invoice_fields_from_text(text, known_business_ids, safe_name)
        warnings.extend(text_warnings)

    elif ext in {".png", ".jpg", ".jpeg", ".webp"}:
        try:
            img = Image.open(io.BytesIO(content))
            img.verify()
            img = Image.open(io.BytesIO(content))
        except Exception as exc:
            raise ValueError(f"Invalid image file: {exc}") from exc

        text = ""
        try:
            import pytesseract

            if settings.tesseract_cmd:
                pytesseract.pytesseract.tesseract_cmd = settings.tesseract_cmd
            text = pytesseract.image_to_string(img, timeout=30)
        except RuntimeError:  # Raised by pytesseract when reading fails or takes too long.
            warnings.append("The text in this image could not be read. Please fill in the invoice fields manually below to confirm.")
        except Exception:
            warnings.append(
                "Tesseract OCR binary is not installed or unavailable on PATH. "
                "Please fill in the invoice fields manually below to confirm."
            )

        raw_preview = sanitize_untrusted_text(text, 800)
        drafts, text_warnings = _extract_invoice_fields_from_text(text, known_business_ids, safe_name)
        warnings.extend(text_warnings)

    elif ext == ".txt":
        try:
            text = content.decode("utf-8", errors="replace")
        except Exception as exc:
            raise ValueError(f"Failed to decode text file: {exc}") from exc
        raw_preview = sanitize_untrusted_text(text, 800)
        drafts, text_warnings = _extract_invoice_fields_from_text(text, known_business_ids, safe_name)
        warnings.extend(text_warnings)

    return {
        "filename": safe_name,
        "file_type": ext.lstrip("."),
        "file_size": len(content),
        "sha256": sha256,
        "raw_preview": raw_preview,
        "drafts": drafts,
        "warnings": list(dict.fromkeys(warnings)),
    }
