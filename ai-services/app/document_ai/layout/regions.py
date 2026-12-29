"""Semantic layout-region classification (header, parties, metadata, table, totals, notes/footer)."""

from __future__ import annotations

import re

from app.schemas.document_ocr import BoundingBox, LayoutRegion, LayoutRegionType, OcrLine

_HEADER_TITLE_RE = re.compile(
    r"\b(tax\s+invoice|invoice|purchase\s+order|supplier\s+quotation|quotation|delivery\s+receipt|packing\s+slip)\b",
    re.IGNORECASE,
)
_PARTIES_RE = re.compile(
    r"\b(supplier|vendor|bill\s+to|ship\s+to|buyer|deliver\s+to|consignee|tax\s+id|gstin|trn|ein)\b",
    re.IGNORECASE,
)
_METADATA_RE = re.compile(
    r"\b(invoice\s+no|po\s+number|quotation\s+no|receipt\s+no|order\s+date|invoice\s+date|quotation\s+date|"
    r"delivery\s+date|due\s+date|promised\s+date|valid\s+until|payment\s+terms|currency|po\s+reference|lead\s+time)\b",
    re.IGNORECASE,
)
_TABLE_HEADER_RE = re.compile(
    r"(?=.*\b(sku|item|code|line)\b)(?=.*\b(desc|description|qty|quantity|unit|price|amount|status)\b)",
    re.IGNORECASE,
)
_TOTALS_RE = re.compile(
    r"\b(?:sub\s*-?\s*total|grand\s+total|total\s+amount|discount|sales\s+tax|vat|gst)\b|\btax\s*:",
    re.IGNORECASE,
)
_NOTES_RE = re.compile(
    r"\b(notes\s*&?\s*terms|terms\s*&?\s*conditions|remarks|generated\s+synthetically|continued\s+on\s+page|page\s+\d+\s+of\s+\d+)\b",
    re.IGNORECASE,
)


def _classify_single_line(
    line: OcrLine,
    *,
    max_font: float | None,
    inside_table_band: bool,
    saw_parties: bool,
    past_totals: bool,
    saw_notes: bool,
) -> LayoutRegionType:
    text = line.text.strip()
    ny0 = line.bbox.norm_y0

    if _NOTES_RE.search(text) and ny0 > 0.35:
        return "notes_footer"
    if ny0 >= 0.90 or saw_notes:
        return "notes_footer"
    if _TABLE_HEADER_RE.search(text):
        return "table"
    if _TOTALS_RE.search(text) and ny0 > 0.25 and not _HEADER_TITLE_RE.search(text):
        return "totals"
    if past_totals:
        return "notes_footer"
    if inside_table_band:
        return "table"
    if (
        not saw_parties
        and ny0 <= 0.14
        and (
            _HEADER_TITLE_RE.search(text)
            or (max_font and line.avg_font_size and line.avg_font_size >= max_font * 0.85)
        )
    ):
        return "header"
    if _METADATA_RE.search(text) and ":" in text:
        return "metadata"
    if _PARTIES_RE.search(text) and ny0 < 0.45:
        return "parties"
    if not saw_parties and ny0 < 0.15:
        return "header"
    if ny0 < 0.32 and ":" in text:
        return "metadata"
    if ny0 < 0.30:
        return "parties"
    return "unknown"


def _bbox_for_lines(lines: list[OcrLine], page_width: float, page_height: float) -> BoundingBox:
    return BoundingBox.from_abs(
        min(line.bbox.x0 for line in lines),
        min(line.bbox.y0 for line in lines),
        max(line.bbox.x1 for line in lines),
        max(line.bbox.y1 for line in lines),
        page_width,
        page_height,
    )


def classify_lines_and_build_regions(
    lines: list[OcrLine],
    *,
    page: int,
    page_width: float,
    page_height: float,
    table_y_bounds: list[tuple[float, float]] | None = None,
) -> tuple[list[OcrLine], list[LayoutRegion]]:
    """Annotate every ``OcrLine`` with its ``region_type`` and group contiguous regions."""
    if not lines:
        return lines, []

    fonts = [line.avg_font_size for line in lines if line.avg_font_size is not None]
    max_font = max(fonts) if fonts else None
    bounds = table_y_bounds or []

    saw_parties = False
    saw_table = False
    past_totals = False
    saw_notes = False
    updated_lines: list[OcrLine] = []

    for line in lines:
        cy = (line.bbox.norm_y0 + line.bbox.norm_y1) * 0.5
        in_explicit_table = any(y0 - 0.008 <= cy <= y1 + 0.008 for y0, y1 in bounds)
        if _TABLE_HEADER_RE.search(line.text):
            saw_table = True

        in_table_band = (
            not past_totals
            and not saw_notes
            and (
                in_explicit_table
                or (saw_table and not _TOTALS_RE.search(line.text) and not _NOTES_RE.search(line.text))
            )
        )
        label = _classify_single_line(
            line,
            max_font=max_font,
            inside_table_band=in_table_band,
            saw_parties=saw_parties,
            past_totals=past_totals,
            saw_notes=saw_notes,
        )
        if label == "parties":
            saw_parties = True
        if label == "totals":
            past_totals = True
        if saw_table and label == "notes_footer" and line.bbox.norm_y0 > 0.25:
            saw_notes = True
        updated_lines.append(line.model_copy(update={"region_type": label}))

    # Collapse consecutive lines sharing the same region_type into LayoutRegion objects.
    regions: list[LayoutRegion] = []
    bucket: list[OcrLine] = [updated_lines[0]]
    current_type = updated_lines[0].region_type

    def flush(group: list[OcrLine], reg_type: LayoutRegionType, idx: int) -> None:
        avg_conf = sum(item.confidence for item in group) / len(group)
        regions.append(
            LayoutRegion(
                region_id=f"p{page}-r{idx}",
                region_type=reg_type,
                page=page,
                bbox=_bbox_for_lines(group, page_width, page_height),
                line_indices=[item.line_index for item in group],
                text="\n".join(item.text for item in group),
                confidence=round(avg_conf, 4),
            )
        )

    for line in updated_lines[1:]:
        if line.region_type == current_type:
            bucket.append(line)
        else:
            flush(bucket, current_type, len(regions) + 1)
            bucket = [line]
            current_type = line.region_type
    flush(bucket, current_type, len(regions) + 1)

    return updated_lines, regions
