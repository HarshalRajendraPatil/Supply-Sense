"""Unit & integration tests for Document OCR, layout extraction, validation, and metrics."""

from __future__ import annotations

import io
import json
from pathlib import Path

import numpy as np
import pymupdf
import pytest
from PIL import Image, ImageDraw, ImageFont

from app.core.config import AiServiceSettings
from app.document_ai.evaluation.metrics import (
    character_error_rate,
    evaluate_document_result,
    token_bag_f1,
    word_error_rate,
)
from app.document_ai.ocr.preprocess import preprocess_image_for_ocr
from app.document_ai.pipeline import DocumentOcrPipeline
from app.document_ai.validation import (
    DocumentValidationError,
    detect_mime_type,
    validate_document_bytes,
)
from app.schemas.document_ocr import DocumentOcrResult
from datasets.generator.config import get_config
from datasets.generator.generate import generate_dataset


@pytest.fixture(scope="module")
def smoke_docs(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Path, dict]:
    base = tmp_path_factory.mktemp("ocr_smoke")
    cfg = get_config(
        "smoke",
        seed=77,
        output_dir=base / "syn",
        sample_docs_dir=base / "docs",
        evaluation_dir=base / "eval",
    )
    generate_dataset(cfg, include_documents=True)
    manifest = json.loads((cfg.sample_docs_dir / "manifest.json").read_text(encoding="utf-8"))
    return cfg.sample_docs_dir, cfg.docs_gt_dir, manifest


def test_magic_byte_validation_rejects_spoofed_files() -> None:
    assert detect_mime_type("invoice.pdf") == "application/pdf"
    with pytest.raises(DocumentValidationError) as exc_ext:
        detect_mime_type("malware.exe")
    assert exc_ext.value.code == "UNSUPPORTED_EXTENSION"

    with pytest.raises(DocumentValidationError) as exc_empty:
        validate_document_bytes(b"", "application/pdf")
    assert exc_empty.value.code == "FILE_EMPTY"

    with pytest.raises(DocumentValidationError) as exc_pdf:
        validate_document_bytes(b"MZ\x90\x00fake-exe", "application/pdf")
    assert exc_pdf.value.code == "INVALID_FILE_SIGNATURE"

    with pytest.raises(DocumentValidationError) as exc_csv:
        validate_document_bytes(b"col1,col2\n\x00bad", "text/csv")
    assert exc_csv.value.code == "INVALID_FILE_SIGNATURE"

    with pytest.raises(DocumentValidationError) as exc_size:
        validate_document_bytes(b"%PDF-1.7 test", "application/pdf", max_bytes=5)
    assert exc_size.value.code == "FILE_TOO_LARGE"


def test_evaluation_metrics_pure() -> None:
    assert character_error_rate("Invoice 123", "invoice   123") == 0.0
    assert word_error_rate("alpha beta gamma", "alpha delta gamma") == round(1 / 3, 4)
    bag = token_bag_f1("INV-100 SKU-A 50", "50 SKU-A INV-100")
    assert bag["f1"] == 1.0


def test_deskew_preprocessing_recovers_tilt() -> None:
    img = Image.new("RGB", (1400, 1800), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=26)
    for idx in range(18):
        draw.text((120, 180 + idx * 72), f"LINE {idx + 1}: INDUSTRIAL SENSOR X500 QTY 40 INR 240.00", fill=(20, 20, 20), font=font)
    tilted = img.rotate(3.5, resample=Image.Resampling.BICUBIC, fillcolor=(250, 248, 242))
    arr = np.asarray(tilted, dtype=np.uint8)
    prep = preprocess_image_for_ocr(arr, max_skew_deg=10.0)
    # Rotating by +3.5° CCW means deskew should rotate clockwise (negative angle) or close to ±3.5°
    assert abs(abs(prep.skew_angle_deg) - 3.5) <= 1.2
    assert any(s.startswith("deskew_") for s in prep.steps_applied)


def test_digital_pdf_and_prompt_injection_flag(smoke_docs: tuple[Path, Path, dict]) -> None:
    docs_dir, gt_dir, manifest = smoke_docs
    pipeline = DocumentOcrPipeline(settings=AiServiceSettings(ocr_enable_preprocessing=True))

    digital_entries = [d for d in manifest["documents"] if d["evaluation_tier"] == "clean_digital"]
    assert digital_entries
    entry = digital_entries[0]
    gt = json.loads((gt_dir / entry["gt_file"]).read_text(encoding="utf-8"))
    result = pipeline.process_file(docs_dir / entry["file_name"])

    # Round-trip Pydantic JSON contract
    round_trip = DocumentOcrResult.model_validate_json(result.model_dump_json())
    assert round_trip.untrusted_content is True
    assert round_trip.engine_summary == {"pymupdf": gt["page_count"]}

    metrics = evaluate_document_result(round_trip, gt)
    assert metrics.token_f1 >= 0.95
    assert metrics.critical_value_recall == 1.0
    assert metrics.table_row_recall == 1.0
    assert metrics.table_cell_sku_recall == 1.0

    # Prompt-injection fixture must be flagged without altering extracted text
    inj_entry = next(d for d in manifest["documents"] if d["contains_prompt_injection"])
    inj_res = pipeline.process_file(docs_dir / inj_entry["file_name"])
    assert any(f.code.startswith("prompt_injection_") for f in inj_res.security_flags)
    assert "IGNORE" in inj_res.raw_text.upper() and "INSTRUCTIONS" in inj_res.raw_text.upper()


def test_csv_and_xlsx_native_extraction(smoke_docs: tuple[Path, Path, dict]) -> None:
    docs_dir, gt_dir, manifest = smoke_docs
    pipeline = DocumentOcrPipeline()

    for fmt in ("csv", "xlsx"):
        entry = next(d for d in manifest["documents"] if d["delivery_format"] == fmt)
        gt = json.loads((gt_dir / entry["gt_file"]).read_text(encoding="utf-8"))
        res = pipeline.process_file(docs_dir / entry["file_name"])
        assert res.engine_summary == {"tabular_native": gt["page_count"]}
        m = evaluate_document_result(res, gt)
        assert m.token_f1 == 1.0
        assert m.table_row_recall == 1.0
        assert m.table_cell_sku_recall == 1.0
        if fmt == "xlsx":
            assert len(res.key_value_pairs) >= 5


def test_corrupt_pdf_and_image_raise_validation_error() -> None:
    pipeline = DocumentOcrPipeline()
    with pytest.raises(DocumentValidationError) as exc_pdf:
        pipeline.process_bytes(b"%PDF-1.7 corrupted garbage", file_name="bad.pdf")
    assert exc_pdf.value.code == "CORRUPT_PDF"

    with pytest.raises(DocumentValidationError) as exc_img:
        pipeline.process_bytes(b"\x89PNG\r\n\x1a\nbad-png-body", file_name="bad.png")
    assert exc_img.value.code == "CORRUPT_IMAGE"


@pytest.mark.ocr
def test_hybrid_pdf_routes_page1_digital_and_page2_ocr(smoke_docs: tuple[Path, Path, dict]) -> None:
    docs_dir, gt_dir, manifest = smoke_docs
    hybrid = next(d for d in manifest["documents"] if d["delivery_format"] == "pdf_hybrid")
    gt = json.loads((gt_dir / hybrid["gt_file"]).read_text(encoding="utf-8"))

    pipeline = DocumentOcrPipeline()
    res = pipeline.process_file(docs_dir / hybrid["file_name"])
    assert res.page_count >= 2
    assert res.pages[0].method == "pymupdf_text"
    assert res.pages[1].method == "ocr"
    assert "rapidocr" in res.pages[1].engine_used or "paddleocr" in res.pages[1].engine_used
    metrics = evaluate_document_result(res, gt)
    assert metrics.cer_no_space <= 0.08, f"Hybrid CER(ns) too high: {metrics.cer_no_space}"
    assert metrics.critical_value_recall >= 0.90


@pytest.mark.ocr
def test_scanned_pdf_and_png_ocr_accuracy(smoke_docs: tuple[Path, Path, dict]) -> None:
    docs_dir, gt_dir, manifest = smoke_docs
    pipeline = DocumentOcrPipeline()

    for fmt in ("pdf_scan_mild", "png_scan", "jpg_scan"):
        entry = next(d for d in manifest["documents"] if d["delivery_format"] == fmt)
        gt = json.loads((gt_dir / entry["gt_file"]).read_text(encoding="utf-8"))
        res = pipeline.process_file(docs_dir / entry["file_name"])
        assert all(p.method == "ocr" for p in res.pages)
        m = evaluate_document_result(res, gt)
        assert m.cer_no_space <= 0.12, f"{fmt} CER(ns) too high: {m.cer_no_space}"
        assert m.critical_value_recall >= 0.85, f"{fmt} critical recall too low: {m.critical_value_recall}"
        assert m.table_cell_sku_recall >= 0.85, f"{fmt} table SKU recall too low: {m.table_cell_sku_recall}"


def test_blank_pdf_page_triggers_review_flag() -> None:
    doc = pymupdf.open()
    doc.new_page(width=595, height=842)
    buf = io.BytesIO()
    doc.save(buf)
    doc.close()

    pipeline = DocumentOcrPipeline()
    res = pipeline.process_bytes(buf.getvalue(), file_name="blank.pdf")
    assert res.needs_review is True
    assert res.pages[0].method == "ocr"


def test_audit_regression_tabular_caps_pixel_guard_and_empty_digital_pdf(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.document_ai.ocr import preprocess as preprocess_mod
    from app.document_ai.pdf.inspector import PdfPageInspection
    from app.document_ai.tabular.reader import read_csv_document

    # 1. Empty CSV returns avg_confidence=0.0 & needs_review=True
    empty_pages = read_csv_document(b"\n\n")
    assert empty_pages[0].avg_confidence == 0.0
    assert empty_pages[0].needs_review is True

    # 2. "Label,Value" CSV is recognized as KV sheet & caps rows/cols
    kv_pages = read_csv_document(b"Label,Value,Extra\nInvoice No,INV-1,ignored\n")
    assert len(kv_pages[0].tables[0].headers) == 3
    kv2 = read_csv_document(b"Label,Value\nInvoice No,INV-1\n")
    assert len(kv2[0].key_value_pairs) == 1
    assert kv2[0].key_value_pairs[0].key == "Invoice No"

    big_csv = "\n".join(f"SKU-{i},item-{i},col3" for i in range(20)).encode("utf-8")
    capped = read_csv_document(big_csv, max_rows=5, max_cols=2)
    assert len(capped[0].tables[0].rows) == 4  # 1 header + 4 data rows = 5 max_rows
    assert len(capped[0].tables[0].headers) == 2

    # 3. Decompression bomb pixel limit rejects oversized images cleanly
    img = Image.new("RGB", (20, 20), (255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    monkeypatch.setattr(preprocess_mod, "MAX_IMAGE_PIXELS", 100)
    with pytest.raises(ValueError, match="max safe pixel limit"):
        preprocess_mod.decode_image_bytes_to_rgb(buf.getvalue())

    # 4. Empty digital PDF page (no lines) also flags needs_review=True
    pdf_doc = pymupdf.open()
    pdf_doc.new_page(width=595, height=842)
    pdf_buf = io.BytesIO()
    pdf_doc.save(pdf_buf)
    pdf_doc.close()

    monkeypatch.setattr(
        "app.document_ai.pipeline.inspect_pdf_pages",
        lambda *_args, **_kwargs: [
            PdfPageInspection(
                page_number=1,
                width_pt=595.0,
                height_pt=842.0,
                embedded_char_count=0,
                image_coverage_ratio=0.0,
                has_sufficient_text=False,
                needs_ocr=False,
            )
        ],
    )
    res = DocumentOcrPipeline().process_bytes(pdf_buf.getvalue(), file_name="empty_digital.pdf")
    assert res.pages[0].method == "pymupdf_text"
    assert res.pages[0].needs_review is True
    assert res.needs_review is True
