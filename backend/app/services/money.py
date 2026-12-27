"""Integer minor-unit (paise) monetary helpers.

All financial ledger calculations, balances, capacities, and offsets MUST use
exact Python integers in minor units (e.g., 1 INR = 100 paise). Floating-point
arithmetic is never used for financial calculations.
"""

from __future__ import annotations

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Union

SUPPORTED_CURRENCIES = frozenset({"INR", "USD", "EUR", "GBP"})


def parse_major_to_paise(value: Union[str, int, Decimal]) -> int:
    """Parse a major-unit string/int/Decimal (e.g. '80000' or '1234.56') into integer paise.

    Rejects floats, NaN, infinities, negative values, and sub-paisa precision (>2 decimals).
    """
    if isinstance(value, bool):
        raise ValueError("Boolean is not a valid monetary amount.")
    if isinstance(value, float):
        raise ValueError("Floating-point values are forbidden for monetary amounts; pass string, int, or Decimal.")
    if isinstance(value, int):
        if value < 0:
            raise ValueError("Monetary amount cannot be negative.")
        return value * 100

    text = str(value).strip()
    if not text:
        raise ValueError("Monetary amount cannot be empty.")

    # Strip common currency symbols and grouping commas
    cleaned = (
        text.replace(",", "")
        .replace("₹", "")
        .replace("INR", "")
        .replace("$", "")
        .replace("USD", "")
        .replace("€", "")
        .replace("EUR", "")
        .replace("£", "")
        .replace("GBP", "")
        .replace("Rs.", "")
        .replace("Rs", "")
        .strip()
    )
    try:
        dec = Decimal(cleaned)
    except InvalidOperation as exc:
        raise ValueError(f"Invalid monetary amount: {value!r}") from exc

    if not dec.is_finite():
        raise ValueError("Monetary amount must be finite.")
    if dec < 0:
        raise ValueError("Monetary amount cannot be negative.")

    # Ensure no more than 2 decimal places
    scaled = dec * Decimal(100)
    if scaled != scaled.to_integral_value(rounding=ROUND_HALF_UP):
        raise ValueError(f"Amount has more than 2 decimal places: {value!r}")

    return int(scaled)


def require_non_negative_paise(value: object, field_name: str = "amount") -> int:
    """Validate that an already-minor-unit value is an exact non-negative integer."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{field_name} must be an integer number of paise, got {type(value).__name__}.")
    if value < 0:
        raise ValueError(f"{field_name} cannot be negative.")
    return value


def compute_reduction_pct_str(total_offset: int, denominator: int, places: int = 5) -> str:
    """Compute reduction percentage as an exact Decimal-formatted string (never float)."""
    if denominator <= 0 or total_offset <= 0:
        return f"0.{'0' * places}"
    pct = (Decimal(total_offset) * Decimal(100)) / Decimal(denominator)
    quant = Decimal(10) ** (-places)
    return str(pct.quantize(quant, rounding=ROUND_HALF_UP))


def format_paise(amount_paise: int, currency: str = "INR") -> str:
    """Format integer paise into a human-readable string using Indian grouping for INR."""
    sign = "-" if amount_paise < 0 else ""
    abs_val = abs(int(amount_paise))
    rupees, paise = divmod(abs_val, 100)

    if currency.upper() == "INR":
        s = str(rupees)
        if len(s) > 3:
            last3 = s[-3:]
            rest = s[:-3]
            groups = []
            while len(rest) > 2:
                groups.append(rest[-2:])
                rest = rest[:-2]
            if rest:
                groups.append(rest)
            groups.reverse()
            formatted_int = ",".join(groups) + "," + last3
        else:
            formatted_int = s
        symbol = "₹"
    else:
        formatted_int = f"{rupees:,}"
        symbol = {"USD": "$", "EUR": "€", "GBP": "£"}.get(currency.upper(), f"{currency.upper()} ")

    if paise:
        return f"{sign}{symbol}{formatted_int}.{paise:02d}"
    return f"{sign}{symbol}{formatted_int}"
