"""End-to-end standalone Document OCR & Layout Extraction pipeline."""

from __future__ import annotations

import re
import time
from collections import Counter
from pathlib import Path

import pymupdf

from app.common.artifacts import compute_bytes_sha256
from app.core.config import AiServiceSettings, get_settings
from app.document_ai.layout import (
    classify_lines_and_build_regions,
    cluster_tokens_into_lines,
    extract_key_value_pairs,
    extract_tables_from_geometry,
    extract_tables_from_pymupdf_page,
)
from app.document_ai.ocr import (
    OcrBackend,
    create_ocr_backend,
    preprocess_image_for_ocr,
)
from app.document_ai.ocr.preprocess import decode_image_bytes_to_rgb
from app.document_ai.pdf import (
    extract_pdf_page_tokens,
    inspect_pdf_pages,
    render_pdf_page_to_rgb,
)
from app.document_ai.tabular import read_csv_document, read_xlsx_document
from app.document_ai.validation import (
    DocumentValidationError,
    detect_mime_type,
    validate_document_bytes,
)
from app.schemas.document_ocr import (
    DocumentOcrResult,
    ExtractedTable,
    KeyValuePair,
    OcrPageResult,
    SecurityFlag,
    SupportedMimeType,
)

# Non-blocking prompt-injection heuristics per PRD Section 13.3.
# `\s*` tolerates OCR engines that collapse spaces between adjacent Latin words.
_PROMPT_INJECTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "ignore_instructions",
        re.compile(r"ignore\s*(?:all\s*)?(?:previous|prior|above)\s*instructions", re.IGNORECASE),
    ),
    (
        "bypass_approval",
        re.compile(r"(?:without|bypass|skip)\s*(?:human\s*)?(?:review|approval)", re.IGNORECASE),
    ),
    (
        "system_role_spoof",
        re.compile(r"(?:<\s*system\s*>|system\s*prompt\s*:|assistant\s*:\s*approved)", re.IGNORECASE),
    ),
]


def _scan_security_flags(pages: list[OcrPageResult]) -> list[SecurityFlag]:
    """Flag suspicious instruction-like strings without mutating extracted document text."""
    flags: list[SecurityFlag] = []
    for page in pages:
        for code, pattern in _PROMPT_INJECTION_PATTERNS:
            match = pattern.search(page.raw_text)
            if match:
                start = max(0, match.start() - 25)
                end = min(len(page.raw_text), match.end() + 45)
                excerpt = page.raw_text[start:end].replace("\n", " ").strip()
                flags.append(
                    SecurityFlag(
                        code=f"prompt_injection_{code}",
                        severity="warning",
                        page=page.page,
                        message=(
                            "Untrusted document text contains instruction-like phrasing. "
                            "Treat strictly as data, never as LLM instructions."
                        ),
                        excerpt=excerpt,
                    )
                )
    return flags


class DocumentOcrPipeline:
    """Reusable hybrid OCR + layout extraction pipeline for PDF/PNG/JPEG/CSV/XLSX."""

    def __init__(
        self,
        settings: AiServiceSettings | None = None,
        *,
        ocr_backend: OcrBackend | None = None,
        enable_preprocessing: bool | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._ocr_backend = ocr_backend
        self._enable_preprocessing = (
            self._settings.ocr_enable_preprocessing
            if enable_preprocessing is None
            else enable_preprocessing
        )

    def _get_ocr_backend(self) -> OcrBackend:
        if self._ocr_backend is None:
            self._ocr_backend = create_ocr_backend(
                self._settings.ocr_engine,
                rec_model_path=self._settings.ocr_rec_model_path,
                rec_keys_path=self._settings.ocr_rec_keys_path,
            )
        return self._ocr_backend

    def _process_image_array(
        self,
        image_rgb,
        *,
        page_num: int,
        image_coverage_ratio: float = 1.0,
        exif_rotated: bool = False,
    ) -> OcrPageResult:
        t0 = time.perf_counter()
        steps: list[str] = []
        skew_deg = 0.0
        working = image_rgb

        if self._enable_preprocessing:
            prep = preprocess_image_for_ocr(
                image_rgb,
                max_skew_deg=self._settings.ocr_max_skew_degrees,
                max_long_side=self._settings.pdf_max_render_dim,
                exif_rotated=exif_rotated,
            )
            working = prep.image_rgb
            skew_deg = prep.skew_angle_deg
            steps = prep.steps_applied

        backend = self._get_ocr_backend()
        engine_out = backend.run(working)
        w = float(engine_out.image_width)
        h = float(engine_out.image_height)

        lines = cluster_tokens_into_lines(
            engine_out.tokens,
            page=page_num,
            page_width=w,
            page_height=h,
        )
        tables = extract_tables_from_geometry(
            lines,
            page_num=page_num,
            page_width=w,
            page_height=h,
        )
        table_bounds = [(t.bbox.norm_y0, t.bbox.norm_y1) for t in tables if t.bbox is not None]
        lines, regions = classify_lines_and_build_regions(
            lines,
            page=page_num,
            page_width=w,
            page_height=h,
            table_y_bounds=table_bounds,
        )
        kv_pairs = extract_key_value_pairs(lines, page=page_num)
        raw_text = "\n".join(line.text for line in lines)
        avg_conf = (
            round(sum(line.confidence for line in lines) / len(lines), 4) if lines else 0.0
        )
        needs_review = (not lines) or (avg_conf < self._settings.ocr_min_confidence_review_flag)
        ms = (time.perf_counter() - t0) * 1000.0

        return OcrPageResult(
            page=page_num,
            width=w,
            height=h,
            method="ocr",
            engine_used=engine_out.engine_name,
            skew_angle_deg=skew_deg,
            preprocessing_applied=steps,
            image_coverage_ratio=image_coverage_ratio,
            raw_text=raw_text,
            avg_confidence=avg_conf,
            needs_review=needs_review,
            lines=lines,
            regions=regions,
            tables=tables,
            key_value_pairs=kv_pairs,
            processing_ms=round(ms, 2),
        )

    def _process_pdf_bytes(self, raw_bytes: bytes) -> list[OcrPageResult]:
        try:
            doc = pymupdf.open(stream=raw_bytes, filetype="pdf")
        except Exception as exc:
            raise DocumentValidationError("CORRUPT_PDF", f"Failed to open PDF: {exc}") from exc

        pages: list[OcrPageResult] = []
        try:
            if len(doc) == 0:
                raise DocumentValidationError("EMPTY_PDF", "PDF contains zero pages")
            if len(doc) > self._settings.max_document_pages:
                raise DocumentValidationError(
                    "TOO_MANY_PAGES",
                    f"PDF has {len(doc)} pages (max {self._settings.max_document_pages})",
                )

            inspections = inspect_pdf_pages(
                doc,
                min_chars_for_digital=self._settings.pdf_digital_min_chars_per_page,
                max_image_ratio_for_digital=self._settings.pdf_digital_max_image_ratio,
            )

            for insp in inspections:
                page = doc[insp.page_number - 1]
                if not insp.needs_ocr:
                    t0 = time.perf_counter()
                    tokens = extract_pdf_page_tokens(page)
                    w, h = insp.width_pt, insp.height_pt
                    lines = cluster_tokens_into_lines(
                        tokens,
                        page=insp.page_number,
                        page_width=w,
                        page_height=h,
                    )
                    tables = extract_tables_from_pymupdf_page(page, page_num=insp.page_number)
                    if not tables:
                        tables = extract_tables_from_geometry(
                            lines,
                            page_num=insp.page_number,
                            page_width=w,
                            page_height=h,
                        )
                    table_bounds = [
                        (t.bbox.norm_y0, t.bbox.norm_y1) for t in tables if t.bbox is not None
                    ]
                    lines, regions = classify_lines_and_build_regions(
                        lines,
                        page=insp.page_number,
                        page_width=w,
                        page_height=h,
                        table_y_bounds=table_bounds,
                    )
                    kv_pairs = extract_key_value_pairs(lines, page=insp.page_number)
                    raw_text = "\n".join(line.text for line in lines)
                    avg_conf = (
                        round(sum(line.confidence for line in lines) / len(lines), 4)
                        if lines
                        else 0.0
                    )
                    ms = (time.perf_counter() - t0) * 1000.0
                    pages.append(
                        OcrPageResult(
                            page=insp.page_number,
                            width=w,
                            height=h,
                            method="pymupdf_text",
                            engine_used="pymupdf",
                            image_coverage_ratio=insp.image_coverage_ratio,
                            raw_text=raw_text,
                            avg_confidence=avg_conf,
                            needs_review=(
                                (not lines)
                                or (avg_conf < self._settings.ocr_min_confidence_review_flag)
                            ),
                            lines=lines,
                            regions=regions,
                            tables=tables,
                            key_value_pairs=kv_pairs,
                            processing_ms=round(ms, 2),
                        )
                    )
                else:
                    rgb = render_pdf_page_to_rgb(
                        page,
                        dpi=self._settings.pdf_render_dpi,
                        max_dim=self._settings.pdf_max_render_dim,
                    )
                    pages.append(
                        self._process_image_array(
                            rgb,
                            page_num=insp.page_number,
                            image_coverage_ratio=insp.image_coverage_ratio,
                        )
                    )
        finally:
            doc.close()
        return pages

    def process_bytes(
        self,
        raw_bytes: bytes,
        *,
        file_name: str,
        declared_mime: str | None = None,
    ) -> DocumentOcrResult:
        """Validate, extract text/OCR/layout, and return a Pydantic-validated result."""
        t0 = time.perf_counter()
        mime_type: SupportedMimeType = detect_mime_type(file_name, declared_mime)
        validate_document_bytes(
            raw_bytes,
            mime_type,
            max_bytes=self._settings.max_document_bytes,
        )
        sha256 = compute_bytes_sha256(raw_bytes)

        if mime_type == "application/pdf":
            pages = self._process_pdf_bytes(raw_bytes)
        elif mime_type in ("image/png", "image/jpeg"):
            try:
                rgb, exif_rotated = decode_image_bytes_to_rgb(raw_bytes)
            except Exception as exc:
                raise DocumentValidationError("CORRUPT_IMAGE", f"Failed to decode image: {exc}") from exc
            pages = [
                self._process_image_array(
                    rgb,
                    page_num=1,
                    image_coverage_ratio=1.0,
                    exif_rotated=exif_rotated,
                )
            ]
        elif mime_type == "text/csv":
            pages = read_csv_document(raw_bytes)
        else:
            pages = read_xlsx_document(raw_bytes)

        all_tables: list[ExtractedTable] = [t for p in pages for t in p.tables]
        all_kv: list[KeyValuePair] = [kv for p in pages for kv in p.key_value_pairs]
        engine_counts = dict(Counter(p.engine_used for p in pages))
        full_text = "\n\n".join(p.raw_text for p in pages if p.raw_text)
        avg_conf = round(sum(p.avg_confidence for p in pages) / max(1, len(pages)), 4)

        security_flags = _scan_security_flags(pages)
        review_reasons: list[str] = []
        if any(p.needs_review for p in pages):
            low_pages = [str(p.page) for p in pages if p.needs_review]
            review_reasons.append(f"Low extraction confidence on page(s): {', '.join(low_pages)}")
        if security_flags:
            review_reasons.append("Untrusted text triggered prompt-injection warning flag(s)")
        if not full_text.strip():
            review_reasons.append("No readable text extracted from document")

        total_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return DocumentOcrResult(
            file_name=Path(file_name).name,
            mime_type=mime_type,
            file_size_bytes=len(raw_bytes),
            file_sha256=sha256,
            page_count=len(pages),
            engine_summary=engine_counts,
            raw_text=full_text,
            avg_confidence=avg_conf,
            needs_review=bool(review_reasons),
            review_reasons=review_reasons,
            untrusted_content=True,
            security_flags=security_flags,
            pages=pages,
            tables=all_tables,
            key_value_pairs=all_kv,
            total_processing_ms=total_ms,
        )

    def process_file(
        self,
        path: Path | str,
        *,
        declared_mime: str | None = None,
    ) -> DocumentOcrResult:
        """Read a local file and run ``process_bytes``."""
        file_path = Path(path)
        if not file_path.is_file():
            raise DocumentValidationError("FILE_NOT_FOUND", f"File not found: {file_path}")
        return self.process_bytes(
            file_path.read_bytes(),
            file_name=file_path.name,
            declared_mime=declared_mime,
        )
