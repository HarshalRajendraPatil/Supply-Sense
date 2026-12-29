"""Semantic table mapper converting reconstructed OCR/tabular grids into line items.

Handles:
- Standard separate columns (`Line`, `SKU`, `Description`, `Qty`, `Unit`, `Unit Price`, `Discount %`, `Tax %`, `Amount`)
- OCR-merged headers (`Line SKU`, `Qty Unit`, `Tax%`)
- Multi-sheet XLSX workbooks where a `Summary` sheet (`Field | Value`) holds header metadata
"""

from __future__ import annotations

import re

from app.document_ai.extraction.parsers import (
    extract_sku_from_cell,
    normalize_key_label,
    parse_money_minor,
    parse_percent,
    parse_quantity_and_unit,
    strip_leading_line_number_from_desc,
)
from app.schemas.document_extraction import ExtractedLineItem
from app.schemas.document_ocr import ExtractedTable

_LINE_NO_ONLY_RE = re.compile(r"^\d{1,4}$")


def is_summary_kv_table(table: ExtractedTable) -> bool:
    """Return True when a table is a 2-column ``Field | Value`` summary sheet."""
    norm_headers = [normalize_key_label(h) for h in table.headers if str(h).strip()]
    if len(norm_headers) == 2 and norm_headers[0] in {"field", "key", "label", "attribute", "metric"}:
        return True
    return bool(table.sheet_name and "summary" in table.sheet_name.lower() and len(norm_headers) <= 2)


def _classify_column(header: str) -> str | None:
    norm = normalize_key_label(header)
    if not norm:
        return None
    if norm in {"linesku", "srnosku", "itemsku", "nosku"}:
        return "line_sku"
    if norm in {"qtyunit", "quantityunit", "qtyuom"}:
        return "qty_unit"
    if "sku" in norm or norm in {"itemcode", "productcode", "partno", "partnumber", "code"}:
        return "sku"
    if (
        any(tok in norm for tok in ("desc", "itemname", "productname", "particular", "product", "item"))
        and "code" not in norm
        and "no" not in norm
    ):
        return "description"
    if norm in {"qty", "quantity", "qtyordered", "qtydelivered", "deliveredqty", "orderedqty"} or norm.startswith("qty"):
        return "quantity"
    if norm in {"unit", "uom", "measure"}:
        return "unit"
    if any(tok in norm for tok in ("unitprice", "rate", "price", "unitcost", "cost")):
        return "unit_price"
    if "disc" in norm:
        return "discount"
    if "tax" in norm or "gst" in norm or "vat" in norm:
        return "tax"
    if any(tok in norm for tok in ("amount", "linetotal", "total", "value")):
        return "amount"
    if norm in {"line", "sr", "srno", "sno", "lineno"}:
        return "line_no"
    return None


def _build_column_map(headers: list[str]) -> dict[str, int]:
    mapping: dict[str, int] = {}
    for idx, header in enumerate(headers):
        role = _classify_column(header)
        if role and role not in mapping:
            mapping[role] = idx
    return mapping


def _cell(row: list[str], idx: int | None) -> str:
    if idx is None or idx < 0 or idx >= len(row):
        return ""
    return str(row[idx] or "").strip()


def _is_totals_or_noise_row(row: list[str], desc: str, sku: str) -> bool:
    joined = " ".join(str(c or "") for c in row).strip().lower()
    if not joined:
        return True
    if not sku and any(
        joined.startswith(prefix)
        for prefix in ("subtotal", "sub total", "sub-total", "grand total", "total:", "tax:", "discount:", "notes")
    ):
        return True
    # Ignore pure header repeat rows inside multi-page merged tables
    return desc.lower() in {"description", "item description", "particulars"}


def extract_line_items_from_tables(
    tables: list[ExtractedTable],
    *,
    default_currency: str = "INR",
) -> tuple[list[ExtractedLineItem], str]:
    """Convert all item-grid tables into normalized ``ExtractedLineItem`` objects.

    Returns ``(items, detected_currency)``.
    """
    items: list[ExtractedLineItem] = []
    detected_currency = default_currency

    for table in tables:
        if is_summary_kv_table(table) or not table.headers:
            continue
        col_map = _build_column_map(table.headers)
        # Require at least description/sku AND quantity/qty_unit to be considered a line-item table
        has_identity = any(k in col_map for k in ("description", "sku", "line_sku"))
        has_qty = any(k in col_map for k in ("quantity", "qty_unit"))
        if not (has_identity and has_qty):
            continue

        for row in table.rows:
            if not row:
                continue

            raw_sku = _cell(row, col_map.get("sku")) or _cell(row, col_map.get("line_sku"))
            raw_desc = _cell(row, col_map.get("description"))
            raw_qty = _cell(row, col_map.get("qty_unit")) or _cell(row, col_map.get("quantity"))
            raw_unit = _cell(row, col_map.get("unit"))
            raw_price = _cell(row, col_map.get("unit_price"))
            raw_disc = _cell(row, col_map.get("discount"))
            raw_tax = _cell(row, col_map.get("tax"))
            raw_amt = _cell(row, col_map.get("amount"))

            # Guard against OCR placing a row number into SKU column or dropping description
            sku = extract_sku_from_cell(raw_sku, raw_desc)
            desc = strip_leading_line_number_from_desc(raw_desc)
            if _is_totals_or_noise_row(row, desc, sku):
                continue

            qty, unit = parse_quantity_and_unit(raw_qty, raw_unit)
            if qty is None or qty <= 0:
                continue

            # If OCR left unit_price empty on a priced line, leave as 0 (caller flags for review)
            unit_price_minor = 0
            if raw_price:
                parsed_price, cur = parse_money_minor(raw_price, detected_currency)
                if parsed_price is not None:
                    unit_price_minor = parsed_price
                    detected_currency = cur

            line_total_minor: int | None = None
            if raw_amt:
                parsed_amt, cur = parse_money_minor(raw_amt, detected_currency)
                if parsed_amt is not None:
                    line_total_minor = parsed_amt
                    detected_currency = cur

            disc_pct = parse_percent(raw_disc) if raw_disc else 0.0
            tax_pct = parse_percent(raw_tax) if raw_tax else 0.0

            if not desc and sku:
                desc = sku
            elif not desc:
                continue

            # Slightly lower confidence when OCR left unit_price missing on a non-delivery table
            row_conf = float(table.confidence)
            if "unit_price" in col_map and not raw_price:
                row_conf = min(row_conf, 0.55)
            if not sku and len(desc) < 4:
                row_conf = min(row_conf, 0.6)

            items.append(
                ExtractedLineItem(
                    sku=sku,
                    description=desc,
                    quantity=qty,
                    unit=unit,
                    unit_price_minor=unit_price_minor,
                    discount_percent=disc_pct if disc_pct is not None else 0.0,
                    tax_percent=tax_pct if tax_pct is not None else 0.0,
                    line_total_minor=line_total_minor,
                    confidence=round(max(0.0, min(row_conf, 1.0)), 4),
                    page=table.page,
                    raw_row=" | ".join(str(c) for c in row)[:240],
                )
            )

    return items, detected_currency
