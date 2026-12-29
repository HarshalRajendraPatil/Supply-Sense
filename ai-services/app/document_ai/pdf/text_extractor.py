"""PyMuPDF embedded text and word-level bounding-box extractor."""

from __future__ import annotations

import pymupdf

from app.schemas.document_ocr import BoundingBox, OcrToken


def extract_pdf_page_tokens(page: pymupdf.Page) -> list[OcrToken]:
    """Extract word tokens with exact point bounding boxes, font size, and bold flags."""
    width = max(float(page.rect.width), 1.0)
    height = max(float(page.rect.height), 1.0)

    # Collect span-level font metadata keyed by approximate center so words carry font hints.
    text_dict = page.get_text("dict")
    span_boxes: list[tuple[pymupdf.Rect, float, bool]] = []
    for block in text_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            for span in line.get("spans", []):
                bbox = span.get("bbox")
                if not bbox:
                    continue
                size = float(span.get("size", 0.0))
                flags = int(span.get("flags", 0))
                is_bold = bool(flags & 16) or "bold" in str(span.get("font", "")).lower()
                span_boxes.append((pymupdf.Rect(bbox), size, is_bold))

    words = page.get_text("words") or []
    tokens: list[OcrToken] = []
    for entry in words:
        x0, y0, x1, y1, text = entry[0], entry[1], entry[2], entry[3], str(entry[4]).strip()
        if not text:
            continue
        cx = (x0 + x1) * 0.5
        cy = (y0 + y1) * 0.5
        font_size: float | None = None
        is_bold: bool | None = None
        for s_rect, s_size, s_bold in span_boxes:
            if s_rect.contains(pymupdf.Point(cx, cy)):
                font_size = round(s_size, 2)
                is_bold = s_bold
                break

        tokens.append(
            OcrToken(
                text=text,
                bbox=BoundingBox.from_abs(x0, y0, x1, y1, width, height),
                confidence=0.99,  # Embedded vector text (near-lossless)
                source="pymupdf",
                font_size=font_size,
                is_bold=is_bold,
            )
        )
    return tokens
