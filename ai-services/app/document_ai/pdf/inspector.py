"""Per-page PDF inspection to route digital vs scanned pages accurately."""

from __future__ import annotations

from dataclasses import dataclass

import pymupdf


@dataclass(frozen=True, slots=True)
class PdfPageInspection:
    """Diagnostic summary deciding whether a PDF page needs OCR."""

    page_number: int  # 1-based
    width_pt: float
    height_pt: float
    embedded_char_count: int
    image_coverage_ratio: float
    has_sufficient_text: bool
    needs_ocr: bool


def _compute_image_coverage_ratio(page: pymupdf.Page) -> float:
    page_area = max(float(page.rect.width * page.rect.height), 1.0)
    covered_area = 0.0
    for img_info in page.get_image_info(xrefs=False):
        bbox = img_info.get("bbox")
        if not bbox or len(bbox) != 4:
            continue
        x0, y0, x1, y1 = bbox
        inter = pymupdf.Rect(x0, y0, x1, y1) & page.rect
        if not inter.is_empty:
            covered_area += float(inter.width * inter.height)
    return min(1.0, max(0.0, covered_area / page_area))


def inspect_pdf_pages(
    doc: pymupdf.Document,
    *,
    min_chars_for_digital: int = 40,
    max_image_ratio_for_digital: float = 0.85,
) -> list[PdfPageInspection]:
    """Inspect every page to distinguish digital vector text from raster scans."""
    inspections: list[PdfPageInspection] = []
    for idx, page in enumerate(doc, start=1):
        text = (page.get_text("text") or "").strip()
        non_ws_chars = sum(1 for ch in text if not ch.isspace())
        img_ratio = _compute_image_coverage_ratio(page)
        has_text = non_ws_chars >= min_chars_for_digital
        # A scanned page with an invisible/poor OCR layer may still cover ~100% with an image.
        is_scan_overlay = img_ratio >= max_image_ratio_for_digital and non_ws_chars < 150
        needs_ocr = (not has_text) or is_scan_overlay
        inspections.append(
            PdfPageInspection(
                page_number=idx,
                width_pt=float(page.rect.width),
                height_pt=float(page.rect.height),
                embedded_char_count=non_ws_chars,
                image_coverage_ratio=round(img_ratio, 4),
                has_sufficient_text=has_text,
                needs_ocr=needs_ocr,
            )
        )
    return inspections
