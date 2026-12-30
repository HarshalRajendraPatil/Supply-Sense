"""Native CSV & XLSX readers normalizing spreadsheets into ``OcrPageResult`` records."""

from __future__ import annotations

import csv
import io
import itertools
import time

from openpyxl import load_workbook

from app.schemas.document_ocr import (
    BoundingBox,
    ExtractedTable,
    KeyValuePair,
    LayoutRegion,
    OcrLine,
    OcrPageResult,
    OcrToken,
    TableCell,
)

DEFAULT_MAX_ROWS = 5000
DEFAULT_MAX_COLS = 64
_KV_HEADER_ALIASES = frozenset({"field", "key", "label", "attribute", "metric", "name"})


def _decode_csv_text(raw_bytes: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _rows_to_page_result(
    rows: list[list[str]],
    *,
    page_num: int,
    sheet_name: str | None,
    processing_ms: float,
) -> OcrPageResult:
    cleaned = [r for r in rows if any(c.strip() for c in r)]
    if not cleaned:
        return OcrPageResult(
            page=page_num,
            width=1000.0,
            height=1000.0,
            method="tabular_native",
            engine_used="tabular_native",
            raw_text="",
            avg_confidence=0.0,
            needs_review=True,
            processing_ms=round(processing_ms, 2),
        )

    headers = cleaned[0]
    data_rows = cleaned[1:]
    n_rows = len(cleaned)
    n_cols = max(len(r) for r in cleaned)
    row_h = 1000.0 / max(n_rows, 1)
    col_w = 1000.0 / max(n_cols, 1)

    lines: list[OcrLine] = []
    cells: list[TableCell] = []
    raw_lines: list[str] = []
    kv_pairs: list[KeyValuePair] = []

    is_kv_sheet = n_cols == 2 and headers[0].strip().lower() in _KV_HEADER_ALIASES

    for r_i, row in enumerate(cleaned):
        y0 = r_i * row_h
        y1 = (r_i + 1) * row_h
        tokens: list[OcrToken] = []
        for c_i, val in enumerate(row):
            x0 = c_i * col_w
            x1 = (c_i + 1) * col_w
            cell_bbox = BoundingBox.from_abs(x0, y0, x1, y1, 1000.0, 1000.0)
            cells.append(
                TableCell(
                    row_index=r_i,
                    col_index=c_i,
                    text=val,
                    bbox=cell_bbox,
                    confidence=1.0,
                    is_header=(r_i == 0),
                )
            )
            if val:
                tokens.append(
                    OcrToken(
                        text=val,
                        bbox=cell_bbox,
                        confidence=1.0,
                        source="tabular",
                    )
                )
        row_text = " ".join(c for c in row if c).strip()
        raw_lines.append(row_text)
        lines.append(
            OcrLine(
                line_index=r_i,
                page=page_num,
                text=row_text,
                bbox=BoundingBox.from_abs(0.0, y0, 1000.0, y1, 1000.0, 1000.0),
                confidence=1.0,
                region_type="metadata" if is_kv_sheet else "table",
                tokens=tokens,
            )
        )
        if is_kv_sheet and r_i > 0 and len(row) >= 2 and row[0].strip() and row[1].strip():
            kv_pairs.append(
                KeyValuePair(
                    key=row[0].strip(),
                    value=row[1].strip(),
                    page=page_num,
                    region_type="metadata",
                    bbox=BoundingBox.from_abs(0.0, y0, 1000.0, y1, 1000.0, 1000.0),
                    confidence=1.0,
                )
            )

    table = ExtractedTable(
        table_id=f"p{page_num}-t1",
        page=page_num,
        sheet_name=sheet_name,
        headers=headers,
        rows=data_rows,
        cells=cells,
        bbox=BoundingBox.from_abs(0.0, 0.0, 1000.0, 1000.0, 1000.0, 1000.0),
        confidence=1.0,
        extraction_method="tabular_native",
    )
    raw_text = "\n".join(raw_lines)
    region = LayoutRegion(
        region_id=f"p{page_num}-r1",
        region_type="metadata" if is_kv_sheet else "table",
        page=page_num,
        bbox=BoundingBox.from_abs(0.0, 0.0, 1000.0, 1000.0, 1000.0, 1000.0),
        line_indices=[line.line_index for line in lines],
        text=raw_text,
        confidence=1.0,
    )
    return OcrPageResult(
        page=page_num,
        width=1000.0,
        height=1000.0,
        method="tabular_native",
        engine_used="tabular_native",
        raw_text=raw_text,
        avg_confidence=1.0,
        lines=lines,
        regions=[region],
        tables=[table],
        key_value_pairs=kv_pairs,
        processing_ms=round(processing_ms, 2),
    )


def read_csv_document(
    raw_bytes: bytes,
    *,
    max_rows: int = DEFAULT_MAX_ROWS,
    max_cols: int = DEFAULT_MAX_COLS,
) -> list[OcrPageResult]:
    """Parse CSV bytes safely with explicit row/column caps into a single ``OcrPageResult``."""
    t0 = time.perf_counter()
    text = _decode_csv_text(raw_bytes)
    reader = csv.reader(io.StringIO(text))
    rows = [
        [str(cell).strip() for cell in itertools.islice(row, max_cols)]
        for row in itertools.islice(reader, max_rows)
    ]
    ms = (time.perf_counter() - t0) * 1000.0
    return [_rows_to_page_result(rows, page_num=1, sheet_name="csv", processing_ms=ms)]


def read_xlsx_document(
    raw_bytes: bytes,
    *,
    max_sheets: int = 20,
    max_rows: int = DEFAULT_MAX_ROWS,
    max_cols: int = DEFAULT_MAX_COLS,
) -> list[OcrPageResult]:
    """Parse XLSX bytes safely (``data_only=True``, ``read_only=True``) with row/col caps."""
    wb = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
    pages: list[OcrPageResult] = []
    try:
        for page_num, sheet_name in enumerate(wb.sheetnames[:max_sheets], start=1):
            t0 = time.perf_counter()
            ws = wb[sheet_name]
            rows = [
                ["" if cell is None else str(cell).strip() for cell in itertools.islice(row, max_cols)]
                for row in itertools.islice(ws.iter_rows(values_only=True), max_rows)
            ]
            ms = (time.perf_counter() - t0) * 1000.0
            pages.append(
                _rows_to_page_result(
                    rows,
                    page_num=page_num,
                    sheet_name=sheet_name,
                    processing_ms=ms,
                )
            )
    finally:
        wb.close()
    return pages
