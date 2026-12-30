"""Orchestrator turning ``DocumentOcrResult`` into typed ``DocumentEntityExtraction``.

Completely stateless and tenant-agnostic: never queries MongoDB or object storage.
"""

from __future__ import annotations

import re
import time
from typing import Any

from app.common.money import calculate_line_total_minor
from app.document_ai.extraction.parsers import (
    clean_doc_number,
    normalize_key_label,
    parse_currency,
    parse_date_iso,
    parse_lead_time_days,
    parse_money_minor,
    parse_payment_terms,
    parse_supplier_code,
    parse_tax_id,
)
from app.document_ai.extraction.table_parser import (
    extract_line_items_from_tables,
    is_summary_kv_table,
)
from app.schemas.document_extraction import (
    DocumentCategory,
    DocumentEntityExtraction,
    ExtractedFieldMeta,
    ExtractionValidationIssue,
)
from app.schemas.document_ocr import DocumentOcrResult

_DOC_TITLE_PREFIXES = (
    "tax invoice",
    "taxinvoice",
    "commercial invoice",
    "invoice",
    "purchase order",
    "purchaseorder",
    "supplier quotation",
    "supplierquotation",
    "quotation",
    "delivery receipt",
    "deliveryreceipt",
    "delivery challan",
    "packing slip",
)

_STOP_PARTY_LABELS = (
    "bill to",
    "billto",
    "ship to",
    "shipto",
    "buyer",
    "meridian",
    "warehouse:",
    "supplier code",
    "suppliercode",
    "suppliertaxid",
    "supplier tax id",
    "gstin",
    "page ",
    "invoice no",
    "invoiceno",
    "po number",
    "ponumber",
    "quotation no",
    "quotationno",
    "receipt no",
    "receiptno",
)

_KV_FIELD_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "document_number",
        (
            "invoiceno",
            "invoicenumber",
            "invno",
            "ponumber",
            "pono",
            "ordernumber",
            "orderno",
            "purchaseorderno",
            "quotationno",
            "quotationnumber",
            "quoteno",
            "quotenumber",
            "receiptno",
            "receiptnumber",
            "challanno",
            "challannumber",
            "referenceno",
        ),
    ),
    (
        "document_date",
        (
            "invoicedate",
            "orderdate",
            "podate",
            "quotationdate",
            "quotedate",
            "deliverydate",
            "actualdeliverydate",
            "receiptdate",
            "date",
        ),
    ),
    ("due_date", ("duedate", "paymentduedate")),
    ("promised_delivery_date", ("promiseddate", "promiseddeliverydate", "expecteddelivery", "deliveryby")),
    ("valid_until", ("validuntil", "validtill", "expirydate", "expireson", "validity")),
    ("lead_time_days", ("leadtime", "leadtimedays", "deliveryleadtime")),
    ("po_reference", ("poreference", "poref", "purchaseorderref", "purchaseorderreference", "linkedpo")),
    ("payment_terms", ("paymentterms", "terms", "termsofpayment")),
    ("currency", ("currency", "curr")),
    ("supplier_name", ("supplier", "suppliername", "vendor", "vendorname", "from")),
    ("supplier_code", ("suppliercode", "vendorcode", "supplierid")),
    ("supplier_tax_id", ("suppliertaxid", "vendortaxid", "suppliergst", "suppliergstin", "gstin", "taxid")),
    ("buyer_tax_id", ("buyertaxid", "buyergst", "buyergstin", "customertaxid")),
    ("warehouse_name", ("warehouse", "shiptowarehouse", "deliverywarehouse", "depot")),
    ("subtotal_minor", ("subtotal", "taxableamount", "netamount")),
    ("discount_minor", ("discount", "totaldiscount")),
    ("tax_minor", ("tax", "totaltax", "gst", "vat")),
    ("total_amount_minor", ("grandtotal", "totalamount", "invoicetotal", "amountdue", "total")),
)

_GSTIN_SCAN_RE = re.compile(r"\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b", re.IGNORECASE)
_SUP_CODE_SCAN_RE = re.compile(r"\b(SUP-[A-Z0-9]{2,12})\b", re.IGNORECASE)
_PO_REF_SCAN_RE = re.compile(r"\b(PO-\d{4}-[A-Z0-9]{2,12})\b", re.IGNORECASE)


def _match_kv_target(raw_key: str) -> str | None:
    norm = normalize_key_label(raw_key)
    if not norm:
        return None
    for target, aliases in _KV_FIELD_RULES:
        if norm in aliases:
            return target
    # Handle merged OCR headers like "TAXINVOICE InvoiceNo"
    for target, aliases in _KV_FIELD_RULES:
        if any(norm.endswith(alias) for alias in aliases if len(alias) >= 6):
            return target
    return None


def _collect_kv_candidates(ocr: DocumentOcrResult) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    for kv in ocr.key_value_pairs:
        candidates.append(
            {
                "key": kv.key,
                "value": kv.value,
                "page": kv.page,
                "confidence": float(kv.confidence),
                "source": "kv_pair",
            }
        )
    # Also harvest 2-column Summary sheets (e.g. XLSX `Summary` tab)
    for tbl in ocr.tables:
        if not is_summary_kv_table(tbl):
            continue
        for row in tbl.rows:
            if len(row) >= 2 and str(row[0]).strip() and str(row[1]).strip():
                candidates.append(
                    {
                        "key": str(row[0]).strip(),
                        "value": str(row[1]).strip(),
                        "page": tbl.page,
                        "confidence": float(tbl.confidence),
                        "source": "table_summary",
                    }
                )
    return candidates


def _clean_party_candidate(text: str) -> str:
    cleaned = re.sub(r"\s*\([^)]*\)\s*", " ", text)
    cleaned = re.sub(r"\s*Page\s*\d+.*$", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" :|-")
    # Strip trailing bill-to column text if a 2-column line merged on the same row
    for stop in ("Meridian Industrial", "BILL TO", "SHIP TO", "BILLTO", "SHIPTO"):
        idx = cleaned.lower().find(stop.lower())
        if idx > 3:
            cleaned = cleaned[:idx].strip(" :|-")
    return cleaned[:160]


def _left_column_text(line: Any) -> str:
    """For 2-column party lines (`SUPPLIER ... BILL TO ...`), keep only left-column tokens."""
    tokens = getattr(line, "tokens", None) or []
    if len(tokens) >= 2:
        # Check for a wide horizontal gap indicating two columns merged onto one line
        sorted_tokens = sorted(tokens, key=lambda t: t.bbox.norm_x0)
        for i in range(len(sorted_tokens) - 1):
            gap = sorted_tokens[i + 1].bbox.norm_x0 - sorted_tokens[i].bbox.norm_x1
            if gap >= 0.08 and sorted_tokens[i].bbox.norm_x1 <= 0.55:
                return " ".join(t.text for t in sorted_tokens[: i + 1]).strip()
        left_only = [t.text for t in sorted_tokens if t.bbox.norm_x0 < 0.48]
        if left_only and len(left_only) < len(sorted_tokens):
            return " ".join(left_only).strip()
    return line.text


def _infer_supplier_name_from_layout(ocr: DocumentOcrResult) -> tuple[str, int | None, float]:
    """Fallback heuristic pulling supplier name from header/parties region when KV omits it."""
    if not ocr.pages:
        return "", None, 0.0

    page1 = ocr.pages[0]
    lines = page1.lines

    # 1. Line directly below a standalone "SUPPLIER" section label (prefer left half if wide)
    for i, line in enumerate(lines):
        norm = normalize_key_label(line.text)
        if (
            norm.startswith("supplier")
            and "code" not in norm
            and "tax" not in norm
            and "quotation" not in norm
            and i + 1 < len(lines)
        ):
            cand = _clean_party_candidate(_left_column_text(lines[i + 1]))
            cand_low = cand.lower()
            if len(cand) >= 3 and not any(
                tok in cand_low for tok in ("address", "plot ", "gstin", *_STOP_PARTY_LABELS)
            ):
                return cand, page1.page, round(min(float(lines[i + 1].confidence), 0.85), 4)

    # 2. First line right after title ("TAX INVOICE <Supplier Name>" or next line)
    for i, line in enumerate(lines[:6]):
        low = line.text.strip().lower()
        for prefix in _DOC_TITLE_PREFIXES:
            if low.startswith(prefix):
                tail = line.text.strip()[len(prefix):].strip(" :-|")
                if tail and "invoiceno" not in normalize_key_label(tail) and "quotationno" not in normalize_key_label(tail) and "ponumber" not in normalize_key_label(tail) and "receiptno" not in normalize_key_label(tail):
                    cand = _clean_party_candidate(tail)
                    if len(cand) >= 3:
                        return cand, page1.page, round(min(float(line.confidence), 0.82), 4)
                if i + 1 < len(lines):
                    nxt = _left_column_text(lines[i + 1]).strip()
                    if not any(s in nxt.lower() for s in _STOP_PARTY_LABELS):
                        cand = _clean_party_candidate(nxt)
                        if len(cand) >= 3:
                            return cand, page1.page, round(min(float(lines[i + 1].confidence), 0.80), 4)
    return "", None, 0.0


def _compute_validation_issues(result: DocumentEntityExtraction) -> list[ExtractionValidationIssue]:
    issues: list[ExtractionValidationIssue] = []

    if not result.document_number:
        issues.append(
            ExtractionValidationIssue(
                code="missing_document_number",
                severity="warning",
                field="invoiceNumber",
                message="Document number could not be detected automatically; please enter it.",
            )
        )
    if not result.document_date:
        issues.append(
            ExtractionValidationIssue(
                code="missing_document_date",
                severity="warning",
                field="invoiceDate",
                message="Document date could not be detected automatically; verify before approving.",
            )
        )
    if not result.line_items:
        issues.append(
            ExtractionValidationIssue(
                code="missing_line_items",
                severity="warning",
                field="lineItems",
                message="No structured line-item rows were detected; add line items manually.",
            )
        )

    # Arithmetic cross-check for priced documents
    if result.document_type != "delivery_receipt" and result.line_items:
        calc_subtotal = 0
        calc_tax = 0
        calc_total = 0
        for item in result.line_items:
            bd = calculate_line_total_minor(
                quantity=item.quantity,
                unit_price_minor=item.unit_price_minor,
                discount_percent=item.discount_percent,
                tax_percent=item.tax_percent,
            )
            calc_subtotal += bd.taxable_minor
            calc_tax += bd.tax_minor
            calc_total += bd.line_total_minor

        if result.total_amount_minor is not None and result.total_amount_minor > 0:
            tol = max(100, round(result.total_amount_minor * 0.015))
            header_discount = result.discount_minor or 0
            diff = abs(calc_total - result.total_amount_minor)
            diff_after_header_discount = (
                abs((calc_total - header_discount) - result.total_amount_minor)
                if header_discount > 0
                else diff
            )
            if diff > tol and diff_after_header_discount > tol:
                # Also accept grand total matching subtotal (+ tax - optional header discount)
                doc_sub_tax = (result.subtotal_minor or 0) + (result.tax_minor or 0)
                doc_sub_disc_tax = doc_sub_tax - header_discount
                matches_header = bool(
                    result.subtotal_minor
                    and (
                        abs(doc_sub_tax - result.total_amount_minor) <= tol
                        or (header_discount > 0 and abs(doc_sub_disc_tax - result.total_amount_minor) <= tol)
                    )
                )
                if not matches_header:
                    issues.append(
                        ExtractionValidationIssue(
                            code="total_mismatch",
                            severity="warning",
                            field="lineItems",
                            message=(
                                "Calculated line items total differs from extracted grand total. "
                                "Double-check quantities, unit prices, discounts, and tax %."
                            ),
                        )
                    )
                else:
                    issues.append(
                        ExtractionValidationIssue(
                            code="line_sum_mismatch",
                            severity="warning",
                            field="lineItems",
                            message=(
                                "Sum of extracted line items does not match the document grand total. "
                                "Check for missed rows, discounts, or OCR digit errors."
                            ),
                        )
                    )
        elif result.subtotal_minor is not None and result.subtotal_minor > 0:
            tol = max(100, round(result.subtotal_minor * 0.015))
            if abs(calc_subtotal - result.subtotal_minor) > tol:
                issues.append(
                    ExtractionValidationIssue(
                        code="subtotal_mismatch",
                        severity="warning",
                        field="lineItems",
                        message="Sum of extracted line subtotals differs from the document subtotal.",
                    )
                )

    return issues


def extract_document_entities(
    ocr: DocumentOcrResult,
    document_type: DocumentCategory = "invoice",
) -> DocumentEntityExtraction:
    """Extract typed procurement fields, line items, and confidence metadata from OCR output."""
    t0 = time.perf_counter()

    fields: dict[str, Any] = {
        "supplier_name": "",
        "supplier_code": "",
        "supplier_tax_id": "",
        "buyer_tax_id": "",
        "warehouse_name": "",
        "document_number": "",
        "document_date": "",
        "due_date": "",
        "promised_delivery_date": "",
        "valid_until": "",
        "lead_time_days": None,
        "po_reference": "",
        "payment_terms": "",
        "currency": "",
        "subtotal_minor": None,
        "discount_minor": None,
        "tax_minor": None,
        "total_amount_minor": None,
    }
    field_meta: dict[str, ExtractedFieldMeta] = {}

    kv_candidates = _collect_kv_candidates(ocr)

    # First pass: capture explicit currency before parsing monetary values
    for cand in kv_candidates:
        if _match_kv_target(cand["key"]) == "currency":
            cur = parse_currency(cand["value"])
            if cur:
                fields["currency"] = cur
                field_meta["currency"] = ExtractedFieldMeta(
                    confidence=round(cand["confidence"], 4),
                    page=cand["page"],
                    validation_status="valid" if cand["confidence"] >= 0.75 else "needs_review",
                    source=cand["source"],
                    evidence=f"{cand['key']}: {cand['value']}"[:120],
                )
                break

    detected_currency = fields["currency"] or parse_currency(ocr.raw_text, "INR")

    # Second pass: map all KV candidates (first confident hit wins)
    for cand in kv_candidates:
        target = _match_kv_target(cand["key"])
        if not target or target == "currency":
            continue
        if fields[target] not in ("", None):
            continue

        raw_val = cand["value"]
        conf = round(max(0.0, min(cand["confidence"], 1.0)), 4)
        parsed: Any = None

        if target == "document_number":
            parsed = clean_doc_number(raw_val)
        elif target in ("document_date", "due_date", "promised_delivery_date", "valid_until"):
            parsed = parse_date_iso(raw_val)
        elif target == "lead_time_days":
            parsed = parse_lead_time_days(raw_val)
        elif target == "payment_terms":
            parsed = parse_payment_terms(raw_val)
        elif target == "supplier_code":
            parsed = parse_supplier_code(raw_val)
        elif target in ("supplier_tax_id", "buyer_tax_id"):
            parsed = parse_tax_id(raw_val)
        elif target in ("subtotal_minor", "discount_minor", "tax_minor", "total_amount_minor"):
            money_minor, cur = parse_money_minor(raw_val, detected_currency)
            parsed = money_minor
            if cur and not fields["currency"]:
                detected_currency = cur
        elif target == "po_reference":
            parsed = clean_doc_number(raw_val)
        else:
            parsed = re.sub(r"\s+", " ", raw_val).strip()[:180]

        if parsed in ("", None):
            continue

        fields[target] = parsed
        field_meta[target] = ExtractedFieldMeta(
            confidence=conf,
            page=cand["page"],
            validation_status="valid" if conf >= 0.75 else "needs_review",
            source=cand["source"],
            evidence=f"{cand['key']}: {raw_val}"[:120],
        )

    # Third pass: raw-text fallbacks for supplier code, tax ID, PO reference
    if not fields["supplier_code"]:
        m = _SUP_CODE_SCAN_RE.search(ocr.raw_text)
        if m:
            fields["supplier_code"] = m.group(1).upper()
            field_meta["supplier_code"] = ExtractedFieldMeta(
                confidence=0.78,
                page=1,
                validation_status="valid",
                source="raw_text",
                evidence=m.group(0),
            )
    if not fields["supplier_tax_id"]:
        for m in _GSTIN_SCAN_RE.finditer(ocr.raw_text):
            val = m.group(1).upper()
            if val != fields["buyer_tax_id"]:
                fields["supplier_tax_id"] = val
                field_meta["supplier_tax_id"] = ExtractedFieldMeta(
                    confidence=0.76,
                    page=1,
                    validation_status="needs_review",
                    source="raw_text",
                    evidence=val,
                )
                break
    if not fields["po_reference"] and document_type in ("invoice", "delivery_receipt"):
        m = _PO_REF_SCAN_RE.search(ocr.raw_text)
        if m and m.group(1).upper() != fields["document_number"].upper():
            fields["po_reference"] = m.group(1).upper()
            field_meta["po_reference"] = ExtractedFieldMeta(
                confidence=0.75,
                page=1,
                validation_status="needs_review",
                source="raw_text",
                evidence=m.group(0),
            )

    # Fourth pass: layout heuristic for supplier name
    if not fields["supplier_name"]:
        sup_name, sup_page, sup_conf = _infer_supplier_name_from_layout(ocr)
        if sup_name:
            fields["supplier_name"] = sup_name
            field_meta["supplier_name"] = ExtractedFieldMeta(
                confidence=sup_conf,
                page=sup_page,
                validation_status="valid" if sup_conf >= 0.75 else "needs_review",
                source="header_text",
                evidence=sup_name[:120],
            )

    # Line items from reconstructed OCR / native tables
    line_items, table_currency = extract_line_items_from_tables(
        ocr.tables,
        default_currency=detected_currency,
    )
    if not fields["currency"] and table_currency:
        fields["currency"] = table_currency
        field_meta["currency"] = ExtractedFieldMeta(
            confidence=0.80,
            page=1,
            validation_status="valid",
            source="derived",
            evidence=f"Inferred from document amounts: {table_currency}",
        )

    # Overall confidence across populated header metadata + line items
    scores = [m.confidence for m in field_meta.values()] + [li.confidence for li in line_items]
    avg_conf = round(sum(scores) / len(scores), 4) if scores else round(float(ocr.avg_confidence), 4)

    extraction = DocumentEntityExtraction(
        document_type=document_type,
        supplier_name=fields["supplier_name"],
        supplier_code=fields["supplier_code"],
        supplier_tax_id=fields["supplier_tax_id"],
        buyer_tax_id=fields["buyer_tax_id"],
        warehouse_name=fields["warehouse_name"],
        document_number=fields["document_number"],
        document_date=fields["document_date"],
        due_date=fields["due_date"],
        promised_delivery_date=fields["promised_delivery_date"],
        valid_until=fields["valid_until"],
        lead_time_days=fields["lead_time_days"],
        po_reference=fields["po_reference"],
        payment_terms=fields["payment_terms"],
        currency=fields["currency"],
        subtotal_minor=fields["subtotal_minor"],
        discount_minor=fields["discount_minor"],
        tax_minor=fields["tax_minor"],
        total_amount_minor=fields["total_amount_minor"],
        line_items=line_items,
        field_meta=field_meta,
        validation_issues=[],
        avg_confidence=avg_conf,
        needs_review=False,
        untrusted_content=ocr.untrusted_content,
        processing_ms=round((time.perf_counter() - t0) * 1000, 2),
    )

    issues = _compute_validation_issues(extraction)
    needs_review = bool(
        ocr.needs_review
        or issues
        or avg_conf < 0.78
        or any(f.severity == "warning" for f in ocr.security_flags)
    )
    return extraction.model_copy(
        update={
            "validation_issues": issues,
            "needs_review": needs_review,
        }
    )
