"""OCR-resilient field parsers converting noisy strings into typed canonical values.

Designed to tolerate common PP-OCRv4 Latin space-merging artifacts such as
``"INR82,948.40"``, ``"Net15"``, ``"QTN-2024-S0007(continued)"``, and ``"18%"``.
All monetary conversions use ``Decimal`` with ``ROUND_HALF_UP``.
"""

from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal, InvalidOperation

from app.common.money import to_minor_units

SUPPORTED_CURRENCIES = frozenset({"INR", "AED", "USD", "EUR", "GBP", "SAR", "SGD", "JPY"})
SUPPORTED_UNITS = frozenset(
    {"unit", "pcs", "box", "pack", "kg", "g", "litre", "ml", "meter", "roll", "pallet", "set"}
)

_UNIT_ALIASES: dict[str, str] = {
    "u": "unit",
    "unit": "unit",
    "units": "unit",
    "nos": "pcs",
    "no": "pcs",
    "ea": "unit",
    "each": "unit",
    "pc": "pcs",
    "pcs": "pcs",
    "piece": "pcs",
    "pieces": "pcs",
    "box": "box",
    "boxes": "box",
    "bx": "box",
    "pack": "pack",
    "packs": "pack",
    "pkt": "pack",
    "pk": "pack",
    "kg": "kg",
    "kgs": "kg",
    "kilogram": "kg",
    "kilograms": "kg",
    "g": "g",
    "gm": "g",
    "gms": "g",
    "gram": "g",
    "grams": "g",
    "l": "litre",
    "ltr": "litre",
    "ltrs": "litre",
    "liter": "litre",
    "liters": "litre",
    "litre": "litre",
    "litres": "litre",
    "ml": "ml",
    "m": "meter",
    "mtr": "meter",
    "mtrs": "meter",
    "meter": "meter",
    "meters": "meter",
    "metre": "meter",
    "metres": "meter",
    "roll": "roll",
    "rolls": "roll",
    "pallet": "pallet",
    "pallets": "pallet",
    "plt": "pallet",
    "set": "set",
    "sets": "set",
}

_CURRENCY_SYMBOL_MAP: tuple[tuple[str, str], ...] = (
    ("₹", "INR"),
    ("S$", "SGD"),
    ("$", "USD"),
    ("€", "EUR"),
    ("£", "GBP"),
    ("¥", "JPY"),
)
# Word-boundary matcher so English words like "BEARINGS", "SUPPLIERS", or "ORDERS"
# never falsely trigger INR currency detection via the substring "RS".
_RS_CURRENCY_RE = re.compile(r"(?:^|[\s:(])RS\.?(?=\s*\d|\s|$)", re.IGNORECASE)

_CURRENCY_CODE_RE = re.compile(r"\b(INR|AED|USD|EUR|GBP|SAR|SGD|JPY)\b", re.IGNORECASE)
_CURRENCY_PREFIX_RE = re.compile(r"^\s*(INR|AED|USD|EUR|GBP|SAR|SGD|JPY)\s*", re.IGNORECASE)
_AMOUNT_NUM_RE = re.compile(r"-?\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?|-?\d+(?:\.\d{1,4})?")
_CONTINUED_SUFFIX_RE = re.compile(r"\s*\(?\s*continued\s*\)?\s*$", re.IGNORECASE)
_INT_DAYS_RE = re.compile(r"(\d{1,3})\s*(?:day|days|d)?", re.IGNORECASE)
_NET_TERMS_RE = re.compile(r"\bnet\s*-?\s*(\d{1,3})\b", re.IGNORECASE)
_SKU_TOKEN_RE = re.compile(r"\b([A-Z]{2,6}-[A-Z0-9]{1,6}(?:-[A-Z0-9]{1,6})*)\b")
_QTY_UNIT_SPLIT_RE = re.compile(
    r"^\s*(\d+(?:[.,]\d+)?)\s*([A-Za-z]+)?\s*$"
)
_GSTIN_RE = re.compile(r"\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b", re.IGNORECASE)
_SUPPLIER_CODE_RE = re.compile(r"\b(SUP[-_]?[A-Z0-9]{2,12})\b", re.IGNORECASE)

_DATE_FORMATS = (
    "%Y-%m-%d",
    "%Y/%m/%d",
    "%d-%m-%Y",
    "%d/%m/%Y",
    "%d.%m.%Y",
    "%d %b %Y",
    "%d %B %Y",
    "%b %d, %Y",
    "%B %d, %Y",
    "%m/%d/%Y",
    "%d-%b-%Y",
)

_DATE_EXTRACT_PATTERNS = (
    re.compile(r"\b(\d{4}[-/]\d{1,2}[-/]\d{1,2})\b"),
    re.compile(r"\b(\d{1,2}[-/.]\d{1,2}[-/.]\d{4})\b"),
    re.compile(r"\b(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})\b"),
    re.compile(r"\b([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})\b"),
    re.compile(r"\b(\d{1,2}-[A-Za-z]{3}-\d{4})\b"),
)


def normalize_key_label(raw_key: str) -> str:
    """Normalize OCR label keys by lowercasing and stripping non-alphanumerics."""
    return re.sub(r"[^a-z0-9]", "", str(raw_key or "").lower())


_TRAILING_LABEL_RE = re.compile(
    r"\s+(?:Delivery|Invoice|Order|Quotation|Quote|Receipt|Challan|PO\s+Ref|Payment|Currency|Due|Valid|Lead|Date|Terms|Tax|Buyer|Supplier|Warehouse|Page)\b.*$",
    re.IGNORECASE,
)


def clean_doc_number(raw: str) -> str:
    """Clean OCR-extracted document numbers (remove trailing `(continued)` or merged labels)."""
    val = _CONTINUED_SUFFIX_RE.sub("", str(raw or "").strip())
    val = _TRAILING_LABEL_RE.sub("", val).strip()
    val = val.strip(":;|, ")
    # Collapse internal whitespace around dashes caused by OCR
    val = re.sub(r"\s*-\s*", "-", val)
    return val[:80]


def parse_currency(raw: str, fallback: str = "") -> str:
    """Detect a supported ISO 4217 currency code from text or symbols."""
    text = str(raw or "").strip()
    if not text:
        return fallback
    match = _CURRENCY_CODE_RE.search(text)
    if match:
        return match.group(1).upper()
    prefix = _CURRENCY_PREFIX_RE.match(text)
    if prefix:
        return prefix.group(1).upper()
    upper = text.upper()
    for symbol, code in _CURRENCY_SYMBOL_MAP:
        if symbol in upper:
            return code
    if _RS_CURRENCY_RE.search(text):
        return "INR"
    return fallback


def parse_date_iso(raw: str) -> str:
    """Parse common commercial invoice dates into canonical ``YYYY-MM-DD`` format."""
    text = str(raw or "").strip()
    if not text:
        return ""
    candidates = [text]
    for rx in _DATE_EXTRACT_PATTERNS:
        m = rx.search(text)
        if m:
            candidates.append(m.group(1))
    for cand in candidates:
        cleaned = re.sub(r"\s+", " ", cand.strip())
        for fmt in _DATE_FORMATS:
            try:
                return datetime.strptime(cleaned, fmt).strftime("%Y-%m-%d")
            except ValueError:
                continue
    return ""


def parse_money_minor(raw: str, currency: str = "INR") -> tuple[int | None, str]:
    """Parse a currency string (e.g. ``'INR82,948.40'``) into integer minor units."""
    text = str(raw or "").strip()
    if not text:
        return None, currency
    detected = parse_currency(text, currency) or currency or "INR"
    # Strip known currency prefix so digits aren't tangled with code
    stripped = _CURRENCY_PREFIX_RE.sub("", text).strip()
    stripped = stripped.replace("₹", "").replace("$", "").replace("€", "").replace("£", "").replace("¥", "")
    match = _AMOUNT_NUM_RE.search(stripped)
    if not match:
        return None, detected
    num_str = match.group(0).replace(",", "")
    try:
        dec = Decimal(num_str)
    except InvalidOperation:
        return None, detected
    if dec < 0:
        return None, detected
    return to_minor_units(dec, detected), detected


def parse_percent(raw: str) -> float | None:
    """Parse percentage strings like ``'18%'``, ``'5.5 %'``, or ``'18'``."""
    text = str(raw or "").strip()
    if not text:
        return None
    match = _AMOUNT_NUM_RE.search(text.replace(",", ""))
    if not match:
        return None
    try:
        val = float(match.group(0))
    except ValueError:
        return None
    if val < 0 or val > 100:
        return None
    return round(val, 2)


def normalize_unit(raw_unit: str) -> str:
    """Map free-text units (e.g. 'pcs', 'boxes', 'ltr') to canonical SupplySense units."""
    cleaned = re.sub(r"[^a-z]", "", str(raw_unit or "").strip().lower())
    if not cleaned:
        return "unit"
    return _UNIT_ALIASES.get(cleaned, "unit")


def parse_quantity_and_unit(raw_qty: str, raw_unit: str = "") -> tuple[float | None, str]:
    """Parse separate or combined ``'53 pack'`` quantity + unit cells."""
    text = str(raw_qty or "").strip()
    unit_hint = str(raw_unit or "").strip()
    if not text:
        return None, normalize_unit(unit_hint)

    m = _QTY_UNIT_SPLIT_RE.match(text)
    if m:
        num_str = m.group(1).replace(",", "")
        embedded_unit = m.group(2) or ""
        try:
            qty = float(num_str)
        except ValueError:
            return None, normalize_unit(unit_hint or embedded_unit)
        if qty <= 0:
            return None, normalize_unit(unit_hint or embedded_unit)
        return qty, normalize_unit(unit_hint or embedded_unit)

    # Fallback: pick first positive numeric token
    num_match = re.search(r"(\d+(?:\.\d+)?)", text.replace(",", ""))
    if not num_match:
        return None, normalize_unit(unit_hint)
    qty = float(num_match.group(1))
    remainder = text[num_match.end():].strip()
    return (qty if qty > 0 else None), normalize_unit(unit_hint or remainder)


def parse_payment_terms(raw: str) -> str:
    """Normalize OCR-merged payment terms such as ``'Net15'`` → ``'Net 15'``."""
    text = re.sub(r"\s+", " ", str(raw or "").strip())
    if not text:
        return ""
    m = _NET_TERMS_RE.search(text)
    if m:
        return f"Net {int(m.group(1))}"
    return text[:80]


def parse_lead_time_days(raw: str) -> int | None:
    """Extract non-negative lead time integer days from strings like ``'11 days'``."""
    m = _INT_DAYS_RE.search(str(raw or ""))
    if not m:
        return None
    val = int(m.group(1))
    return val if 0 <= val <= 365 else None


def parse_tax_id(raw: str) -> str:
    """Normalize tax ID / GSTIN values."""
    text = re.sub(r"\s+", "", str(raw or "").strip().upper())
    m = _GSTIN_RE.search(text)
    if m:
        return m.group(1).upper()
    return text[:60]


def parse_supplier_code(raw: str) -> str:
    """Extract and uppercase a supplier code (e.g. ``SUP-BEC`` or ``SUP-005``)."""
    text = re.sub(r"\s+", "", str(raw or "").strip().upper())
    m = _SUPPLIER_CODE_RE.search(text)
    if m:
        code = m.group(1).upper()
        if not code.startswith("SUP-"):
            code = f"SUP-{code[3:].lstrip('-_')}"
        return code[:40]
    return text[:40]


def extract_sku_from_cell(raw_sku: str, description: str = "") -> str:
    """Extract clean SKU token even when merged with a row index (e.g. ``'2 HYD-899-026'``)."""
    sku_text = str(raw_sku or "").strip().upper()
    if sku_text:
        # Remove leading row index like "1 ", "15 "
        without_idx = re.sub(r"^\d{1,3}\s+", "", sku_text).strip()
        m = _SKU_TOKEN_RE.search(without_idx)
        if m:
            return m.group(1).upper()
        # Keep simple alphanumeric SKU codes like SKU1001 if clean
        cleaned = re.sub(r"[^A-Z0-9-]", "", without_idx)
        if 3 <= len(cleaned) <= 40 and any(ch.isalpha() for ch in cleaned):
            return cleaned

    if description:
        # Require at least one digit so hyphenated English words ("NON-RETURN",
        # "HEAVY-DUTY", "HIGH-PRESSURE") are not misclassified as SKUs.
        for m in _SKU_TOKEN_RE.finditer(description.upper()):
            cand = m.group(1).upper()
            if any(ch.isdigit() for ch in cand):
                return cand
    return ""


def strip_leading_line_number_from_desc(description: str) -> str:
    """Clean whitespace in OCR line-item descriptions."""
    text = re.sub(r"\s+", " ", str(description or "").strip())
    return text[:300]
