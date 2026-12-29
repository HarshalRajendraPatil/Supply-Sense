"""Table reconstruction using PyMuPDF vector tables or bounding-box column clustering."""

from __future__ import annotations

import re

import pymupdf

from app.schemas.document_ocr import BoundingBox, ExtractedTable, OcrLine, OcrToken, TableCell

_HEADER_KEYWORDS = (
    "line",
    "sku",
    "item",
    "description",
    "desc",
    "qty",
    "quantity",
    "unit",
    "price",
    "tax",
    "amount",
    "total",
    "status",
)
_TABLE_END_RE = re.compile(
    r"^\s*(sub\s*-?\s*total|grand\s+total|discount\s*:|tax\s*:|notes\s*&?\s*terms|continued\s+on\s+page|page\s+\d+\s+of)",
    re.IGNORECASE,
)


def _header_keyword_hits(text: str) -> int:
    low = text.lower()
    return sum(1 for kw in _HEADER_KEYWORDS if re.search(rf"\b{re.escape(kw)}\b", low))


def _is_probable_header_line(line: OcrLine) -> bool:
    return _header_keyword_hits(line.text) >= 3


def extract_tables_from_pymupdf_page(page: pymupdf.Page, *, page_num: int) -> list[ExtractedTable]:
    """Use PyMuPDF's geometric table finder for bordered/ruled digital PDFs."""
    tables: list[ExtractedTable] = []
    width = max(float(page.rect.width), 1.0)
    height = max(float(page.rect.height), 1.0)

    try:
        found = page.find_tables()
    except Exception:
        return []

    raw_tables = getattr(found, "tables", None) or []
    for t_idx, tbl in enumerate(raw_tables, start=1):
        extracted = tbl.extract() or []
        cleaned = [
            [str(cell or "").replace("\n", " ").strip() for cell in row]
            for row in extracted
            if any(str(cell or "").strip() for cell in row)
        ]
        if len(cleaned) < 2:
            continue
        headers = cleaned[0]
        if _header_keyword_hits(" ".join(headers)) < 2:
            continue
        rows = cleaned[1:]
        cells: list[TableCell] = []
        for r_i, row_vals in enumerate(cleaned):
            for c_i, val in enumerate(row_vals):
                cells.append(
                    TableCell(
                        row_index=r_i,
                        col_index=c_i,
                        text=val,
                        confidence=0.99,
                        is_header=(r_i == 0),
                    )
                )
        bbox = BoundingBox.from_abs(tbl.bbox[0], tbl.bbox[1], tbl.bbox[2], tbl.bbox[3], width, height)
        tables.append(
            ExtractedTable(
                table_id=f"p{page_num}-t{t_idx}",
                page=page_num,
                headers=headers,
                rows=rows,
                cells=cells,
                bbox=bbox,
                confidence=0.99,
                extraction_method="pymupdf_table_finder",
            )
        )
    return tables


def _split_line_into_column_segments(line: OcrLine) -> list[tuple[str, float, float, float]]:
    """Split a line's tokens into visual column chunks when OCR or PDF tokens sit close together."""
    if not line.tokens:
        return [(line.text, line.bbox.norm_x0, line.bbox.norm_x1, line.confidence)]

    # If the OCR backend already returned multi-word cell boxes (common in RapidOCR/PaddleOCR),
    # each token box is already a column segment; otherwise merge adjacent word tokens inside a cell.
    segments: list[list[OcrToken]] = [[line.tokens[0]]]
    heights = [max(0.002, t.bbox.norm_y1 - t.bbox.norm_y0) for t in line.tokens]
    median_h = sorted(heights)[len(heights) // 2]
    gap_threshold = max(0.014, min(0.04, median_h * 1.15))

    for tok in line.tokens[1:]:
        prev = segments[-1][-1]
        gap = tok.bbox.norm_x0 - prev.bbox.norm_x1
        # OCR tokens already containing multiple words are usually separate cells.
        if (prev.source == "ocr" and (" " in prev.text or " " in tok.text) and gap > 0.002) or gap > gap_threshold:
            segments.append([tok])
        else:
            segments[-1].append(tok)

    result: list[tuple[str, float, float, float]] = []
    for seg in segments:
        txt = " ".join(t.text for t in seg).strip()
        if not txt:
            continue
        nx0 = min(t.bbox.norm_x0 for t in seg)
        nx1 = max(t.bbox.norm_x1 for t in seg)
        conf = sum(t.confidence for t in seg) / len(seg)
        result.append((txt, nx0, nx1, conf))
    return result


def _merge_header_anchors(header_segs: list[tuple[str, float, float, float]]) -> list[tuple[str, float, float]]:
    """Build column ``(label, x_start, x_end)`` intervals from header segments."""
    if not header_segs:
        return []
    ordered = sorted(header_segs, key=lambda s: s[1])
    intervals: list[tuple[str, float, float]] = []
    for idx, (label, x0, x1, _conf) in enumerate(ordered):
        left = 0.0 if idx == 0 else (ordered[idx - 1][2] + x0) * 0.5
        right = 1.0 if idx == len(ordered) - 1 else (x1 + ordered[idx + 1][1]) * 0.5
        intervals.append((label, left, right))
    return intervals


def _assign_segment_to_column(
    seg_x0: float,
    seg_x1: float,
    col_intervals: list[tuple[str, float, float]],
) -> int:
    cx = (seg_x0 + seg_x1) * 0.5
    for idx, (_lbl, left, right) in enumerate(col_intervals):
        if left <= cx <= right:
            return idx
    return min(
        range(len(col_intervals)),
        key=lambda i: abs(cx - (col_intervals[i][1] + col_intervals[i][2]) * 0.5),
    )


def extract_tables_from_geometry(
    lines: list[OcrLine],
    *,
    page_num: int,
    page_width: float,
    page_height: float,
) -> list[ExtractedTable]:
    """Reconstruct tables from reading-order lines & bounding boxes (borderless/OCR fallback)."""
    header_idx: int | None = None
    for idx, line in enumerate(lines):
        if _is_probable_header_line(line):
            header_idx = idx
            break
    if header_idx is None:
        return []

    header_line = lines[header_idx]
    header_segs = _split_line_into_column_segments(header_line)
    # If OCR merged the entire header line into 1-2 wide chunks, split header words heuristically.
    if len(header_segs) < 3:
        return []

    col_intervals = _merge_header_anchors(header_segs)
    headers = [lbl for lbl, _l, _r in col_intervals]

    data_lines: list[OcrLine] = []
    for line in lines[header_idx + 1 :]:
        if _TABLE_END_RE.search(line.text):
            break
        # Stop on large vertical gap beyond row spacing (typically notes/footer/signature block).
        if data_lines:
            prev_y1 = data_lines[-1].bbox.norm_y1
            if line.bbox.norm_y0 - prev_y1 > 0.045:
                break
        if line.bbox.norm_y0 > 0.90:
            break
        data_lines.append(line)

    if not data_lines:
        return []

    rows: list[list[str]] = []
    cells: list[TableCell] = []
    for c_i, (lbl, x0, x1, conf) in enumerate(header_segs):
        cells.append(
            TableCell(
                row_index=0,
                col_index=c_i,
                text=lbl,
                bbox=BoundingBox.from_abs(
                    x0 * page_width,
                    header_line.bbox.y0,
                    x1 * page_width,
                    header_line.bbox.y1,
                    page_width,
                    page_height,
                ),
                confidence=round(conf, 4),
                is_header=True,
            )
        )

    for _r_i, d_line in enumerate(data_lines, start=1):
        segs = _split_line_into_column_segments(d_line)
        # Skip single-token noise lines far below the table (e.g., stray scan speck or signature)
        if len(segs) == 1 and len(segs[0][0]) < 3:
            continue
        row_vals = [""] * len(headers)
        row_confs: list[list[float]] = [[] for _ in headers]
        row_boxes: list[tuple[float, float] | None] = [None] * len(headers)

        for txt, sx0, sx1, conf in segs:
            c_idx = _assign_segment_to_column(sx0, sx1, col_intervals)
            row_vals[c_idx] = f"{row_vals[c_idx]} {txt}".strip() if row_vals[c_idx] else txt
            row_confs[c_idx].append(conf)
            prev_b = row_boxes[c_idx]
            row_boxes[c_idx] = (
                (sx0, sx1) if prev_b is None else (min(prev_b[0], sx0), max(prev_b[1], sx1))
            )

        non_empty = sum(1 for v in row_vals if v)
        if non_empty < 2:
            continue

        rows.append(row_vals)
        row_idx_out = len(rows)
        for c_i, val in enumerate(row_vals):
            cell_conf = sum(row_confs[c_i]) / len(row_confs[c_i]) if row_confs[c_i] else d_line.confidence
            b = row_boxes[c_i]
            cell_bbox = (
                BoundingBox.from_abs(
                    b[0] * page_width,
                    d_line.bbox.y0,
                    b[1] * page_width,
                    d_line.bbox.y1,
                    page_width,
                    page_height,
                )
                if b is not None
                else None
            )
            cells.append(
                TableCell(
                    row_index=row_idx_out,
                    col_index=c_i,
                    text=val,
                    bbox=cell_bbox,
                    confidence=round(cell_conf, 4),
                    is_header=False,
                )
            )

    if not rows:
        return []

    table_lines = [header_line, *data_lines]
    table_bbox = BoundingBox.from_abs(
        min(line.bbox.x0 for line in table_lines),
        min(line.bbox.y0 for line in table_lines),
        max(line.bbox.x1 for line in table_lines),
        max(line.bbox.y1 for line in table_lines),
        page_width,
        page_height,
    )
    avg_conf = sum(c.confidence for c in cells) / len(cells)
    return [
        ExtractedTable(
            table_id=f"p{page_num}-t1",
            page=page_num,
            headers=headers,
            rows=rows,
            cells=cells,
            bbox=table_bbox,
            confidence=round(avg_conf, 4),
            extraction_method="geometry_column_clustering",
        )
    ]
