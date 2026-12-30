"""Unit & API tests for Chunk 2: Structured NLP Entity Extraction."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import AiServiceSettings
from app.document_ai.extraction import extract_document_entities
from app.document_ai.extraction.parsers import (
    clean_doc_number,
    parse_date_iso,
    parse_money_minor,
    parse_payment_terms,
    parse_quantity_and_unit,
    parse_supplier_code,
)
from app.main import create_app
from app.schemas.document_ocr import (
    DocumentOcrResult,
    ExtractedTable,
    KeyValuePair,
    OcrPageResult,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
SAMPLE_DIR = REPO_ROOT / "datasets" / "sample_documents"


def _client(token: str = "test-secret") -> TestClient:
    settings = AiServiceSettings(
        env="test",
        service_token=token,
        require_service_token=True,
        warmup_on_startup=False,
    )
    return TestClient(create_app(settings))


def test_parsers_handle_ocr_merged_tokens() -> None:
    assert parse_money_minor("INR82,948.40") == (8294840, "INR")
    assert parse_money_minor("₹ 1,250.50") == (125050, "INR")
    assert parse_money_minor("USD 400.00") == (40000, "USD")
    assert parse_money_minor("JPY 5000") == (5000, "JPY")
    assert parse_payment_terms("Net15") == "Net 15"
    assert parse_date_iso("21/01/2024") == "2024-01-21"
    assert parse_date_iso("2024-01-21") == "2024-01-21"
    assert parse_date_iso("21 Jan 2024") == "2024-01-21"
    assert clean_doc_number("QTN-2024-S0007(continued)") == "QTN-2024-S0007"
    assert clean_doc_number("DR-2024-S0004 Delivery Date2024-01-12") == "DR-2024-S0004"
    assert parse_supplier_code("sup-bec") == "SUP-BEC"
    assert parse_quantity_and_unit("53 pack") == (53.0, "pack")
    assert parse_quantity_and_unit("12", "pcs") == (12.0, "pcs")
    assert parse_quantity_and_unit("10", "boxes") == (10.0, "box")


def test_extract_entities_from_merged_ocr_invoice() -> None:
    ocr = DocumentOcrResult(
        file_name="DOC-0005.png",
        mime_type="image/png",
        file_size_bytes=1234,
        file_sha256="a" * 64,
        page_count=1,
        engine_summary={"rapidocr_ppocrv4_onnx": 1},
        raw_text="TAXINVOICE InvoiceNo:INV-2024-S0005\nUnderwood LLCSystems(SUP-005)\nSUPPLIER BILLTO\n",
        avg_confidence=0.97,
        pages=[
            OcrPageResult(
                page=1,
                width=1000,
                height=1400,
                method="ocr",
                engine_used="rapidocr_ppocrv4_onnx",
                raw_text="TAXINVOICE",
                avg_confidence=0.97,
                processing_ms=100,
            )
        ],
        key_value_pairs=[
            KeyValuePair(key="TAXINVOICE InvoiceNo", value="INV-2024-S0005", page=1, confidence=0.96),
            KeyValuePair(key="Supplier Code", value="SUP-005", page=1, confidence=0.98),
            KeyValuePair(key="SupplierTaxID", value="27AAACB5760F1Z3", page=1, confidence=0.97),
            KeyValuePair(key="BuyerTaxID", value="27AABCM1029K1Z4", page=1, confidence=0.97),
            KeyValuePair(key="InvoiceDate", value="2024-01-21", page=1, confidence=0.98),
            KeyValuePair(key="Currency", value="INR", page=1, confidence=0.99),
            KeyValuePair(key="Payment Terms", value="Net15", page=1, confidence=0.95),
            KeyValuePair(key="PO Reference", value="PO-2024-1004", page=1, confidence=0.95),
            KeyValuePair(key="Subtotal", value="INR1,000.00", page=1, confidence=0.96),
            KeyValuePair(key="Tax", value="INR180.00", page=1, confidence=0.96),
            KeyValuePair(key="Grand Total", value="INR1,180.00", page=1, confidence=0.97),
        ],
        tables=[
            ExtractedTable(
                table_id="p1-t1",
                page=1,
                headers=["Line SKU", "Description", "Qty Unit", "Unit Price", "Tax%", "Amount"],
                rows=[
                    ["2 HYD-899-026", "Solenoid Valve 1/2 Brass", "10 unit", "INR100.00", "18%", "INR1,180.00"]
                ],
                confidence=0.95,
                extraction_method="geometry_column_clustering",
            )
        ],
        total_processing_ms=100,
    )

    entities = extract_document_entities(ocr, document_type="invoice")
    assert entities.document_number == "INV-2024-S0005"
    assert entities.supplier_code == "SUP-005"
    assert entities.supplier_tax_id == "27AAACB5760F1Z3"
    assert entities.document_date == "2024-01-21"
    assert entities.payment_terms == "Net 15"
    assert entities.currency == "INR"
    assert entities.po_reference == "PO-2024-1004"
    assert entities.total_amount_minor == 118000
    assert len(entities.line_items) == 1
    li = entities.line_items[0]
    assert li.sku == "HYD-899-026"
    assert li.quantity == 10.0
    assert li.unit == "unit"
    assert li.unit_price_minor == 10000
    assert li.tax_percent == 18.0
    assert not entities.validation_issues


def test_extract_endpoint_and_ocr_and_extract_digital_and_xlsx() -> None:
    pdf_path = SAMPLE_DIR / "DOC-0001_invoice_classic_grid_digital.pdf"
    xlsx_path = SAMPLE_DIR / "DOC-0009_invoice_compact_industrial.xlsx"
    assert pdf_path.exists() and xlsx_path.exists()

    with _client() as client:
        headers = {"X-Service-Token": "test-secret"}

        # 1. Combined OCR + Extract on digital PDF invoice
        resp = client.post(
            "/api/v1/document-ai/ocr-and-extract",
            headers=headers,
            files={"file": (pdf_path.name, pdf_path.read_bytes(), "application/pdf")},
            data={"document_type": "invoice"},
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["entities"]["document_number"] == "INV-2024-S0001"
        assert body["entities"]["supplier_code"] == "SUP-001"
        assert body["entities"]["supplier_name"]
        assert len(body["entities"]["line_items"]) >= 5

        # 2. Standalone /extract on stored OCR JSON (zero re-OCR)
        ext_resp = client.post(
            "/api/v1/document-ai/extract",
            headers=headers,
            json={"ocr": body["ocr"], "document_type": "invoice"},
        )
        assert ext_resp.status_code == 200
        assert ext_resp.json()["document_number"] == "INV-2024-S0001"

        # 3. Multi-sheet XLSX (LineItems + Summary sheets)
        x_resp = client.post(
            "/api/v1/document-ai/ocr-and-extract",
            headers=headers,
            files={
                "file": (
                    xlsx_path.name,
                    xlsx_path.read_bytes(),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
            data={"document_type": "invoice"},
        )
        assert x_resp.status_code == 200, x_resp.text
        x_ent = x_resp.json()["entities"]
        assert x_ent["document_number"] == "INV-2024-S0009"
        assert x_ent["supplier_name"] == "Arroyo Miller and Tucker Components"
        assert x_ent["supplier_tax_id"] == "07AAACB9380F1Z5"
        assert len(x_ent["line_items"]) == 5


def test_total_mismatch_raises_validation_issue() -> None:
    ocr = DocumentOcrResult(
        file_name="bad.pdf",
        mime_type="application/pdf",
        file_size_bytes=100,
        file_sha256="b" * 64,
        page_count=1,
        raw_text="Invoice INV-99",
        avg_confidence=0.80,
        pages=[
            OcrPageResult(
                page=1, width=600, height=800, method="ocr", engine_used="rapidocr",
                raw_text="", avg_confidence=0.80, processing_ms=5,
            )
        ],
        key_value_pairs=[
            KeyValuePair(key="Invoice No", value="INV-99", page=1, confidence=0.9),
            KeyValuePair(key="Invoice Date", value="2024-05-01", page=1, confidence=0.9),
            KeyValuePair(key="Grand Total", value="INR 50,000.00", page=1, confidence=0.9),
        ],
        tables=[
            ExtractedTable(
                table_id="t1", page=1, headers=["SKU", "Qty", "Unit Price", "Tax %"],
                rows=[["ABC-1", "1", "INR 100.00", "0%"]],
                confidence=0.9, extraction_method="pymupdf_table_finder",
            )
        ],
        total_processing_ms=5,
    )
    entities = extract_document_entities(ocr, document_type="invoice")
    codes = {i.code for i in entities.validation_issues}
    assert "total_mismatch" in codes
    assert entities.needs_review is True


def test_audit_regression_parsers_kv_layout_and_header_discount() -> None:
    from app.document_ai.extraction.parsers import extract_sku_from_cell, parse_currency
    from app.document_ai.layout.kv_extractor import extract_key_value_pairs
    from app.schemas.document_ocr import BoundingBox, OcrLine

    # 1. "RS" inside English words must NOT trigger INR
    assert parse_currency("BALL BEARINGS & SENSORS SUPPLIERS ORDERS", "USD") == "USD"
    assert parse_currency("Total Rs. 1,250.00", "USD") == "INR"
    assert parse_currency("Rs 900", "EUR") == "INR"
    assert parse_currency("₹500", "USD") == "INR"

    # 2. Hyphenated alpha-only description words must NOT become SKUs
    assert extract_sku_from_cell("", "Non-Return Heavy-Duty Valve") == ""
    assert extract_sku_from_cell("", "High-Pressure Valve VAL-102-A") == "VAL-102-A"

    # 3. Short payment "Terms: Net 30" extracted while legal boilerplate ignored
    bbox = BoundingBox(x0=0, y0=0, x1=100, y1=20, norm_x0=0, norm_y0=0, norm_x1=1, norm_y1=0.1)
    kvs = extract_key_value_pairs(
        [
            OcrLine(line_index=0, page=1, text="Terms: Net 30", bbox=bbox, confidence=0.95, region_type="header"),
            OcrLine(
                line_index=1,
                page=1,
                text="Terms: Goods once sold will not be taken back",
                bbox=bbox,
                confidence=0.95,
                region_type="notes_footer",
            ),
        ],
        page=1,
    )
    assert len(kvs) == 1
    assert kvs[0].key == "Terms"
    assert kvs[0].value == "Net 30"

    # 4. Supplier heading followed by "Supplier Code:" must NOT pick label as supplier_name
    sup_ocr = DocumentOcrResult(
        file_name="sup.pdf",
        mime_type="application/pdf",
        file_size_bytes=100,
        file_sha256="c" * 64,
        page_count=1,
        raw_text="SUPPLIER\nSupplier Code: SUP-BEC",
        avg_confidence=0.95,
        pages=[
            OcrPageResult(
                page=1,
                width=600,
                height=800,
                method="pymupdf_text",
                engine_used="pymupdf",
                raw_text="SUPPLIER\nSupplier Code: SUP-BEC",
                avg_confidence=0.95,
                lines=[
                    OcrLine(line_index=0, page=1, text="SUPPLIER", bbox=bbox, confidence=0.95, region_type="header"),
                    OcrLine(line_index=1, page=1, text="Supplier Code: SUP-BEC", bbox=bbox, confidence=0.95, region_type="header"),
                ],
                processing_ms=2,
            )
        ],
        total_processing_ms=2,
    )
    sup_ent = extract_document_entities(sup_ocr, document_type="invoice")
    assert sup_ent.supplier_name == ""

    # 5. Header-level discount_minor avoids false total_mismatch
    disc_ocr = DocumentOcrResult(
        file_name="disc.pdf",
        mime_type="application/pdf",
        file_size_bytes=100,
        file_sha256="d" * 64,
        page_count=1,
        raw_text="Invoice INV-D1 USD",
        avg_confidence=0.95,
        pages=[
            OcrPageResult(
                page=1, width=600, height=800, method="pymupdf_text", engine_used="pymupdf",
                raw_text="", avg_confidence=0.95, processing_ms=2,
            )
        ],
        key_value_pairs=[
            KeyValuePair(key="Invoice No", value="INV-D1", page=1, confidence=0.95),
            KeyValuePair(key="Invoice Date", value="2026-12-01", page=1, confidence=0.95),
            KeyValuePair(key="Currency", value="USD", page=1, confidence=0.95),
            KeyValuePair(key="Subtotal", value="USD 1,000.00", page=1, confidence=0.95),
            KeyValuePair(key="Discount", value="USD 100.00", page=1, confidence=0.95),
            KeyValuePair(key="Tax", value="USD 0.00", page=1, confidence=0.95),
            KeyValuePair(key="Grand Total", value="USD 900.00", page=1, confidence=0.95),
        ],
        tables=[
            ExtractedTable(
                table_id="t1", page=1, headers=["SKU", "Qty", "Unit Price", "Tax %"],
                rows=[["VAL-1", "10", "USD 100.00", "0%"]],
                confidence=0.95, extraction_method="pymupdf_table_finder",
            )
        ],
        total_processing_ms=2,
    )
    disc_ent = extract_document_entities(disc_ocr, document_type="invoice")
    assert disc_ent.currency == "USD"
    assert "total_mismatch" not in {i.code for i in disc_ent.validation_issues}
