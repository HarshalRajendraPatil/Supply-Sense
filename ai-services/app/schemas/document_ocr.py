"""Pydantic v2 schemas for Document OCR & Layout Extraction outputs.

These schemas form the stable contract consumed by:
- The OCR evaluation harness & HTML visual inspector
- Chunk 2 (Structured NLP Entity Extraction)
- Future FastAPI endpoints mirrored in ``packages/contracts``
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

PageExtractionMethod = Literal["pymupdf_text", "ocr", "hybrid_text_plus_ocr", "tabular_native"]
LayoutRegionType = Literal[
    "header",
    "parties",
    "metadata",
    "table",
    "totals",
    "notes_footer",
    "unknown",
]
SupportedMimeType = Literal[
    "application/pdf",
    "image/png",
    "image/jpeg",
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]


class BoundingBox(BaseModel):
    """Axis-aligned bounding box in both pixel/point units and normalized 0..1 page coordinates."""

    model_config = ConfigDict(frozen=True)

    x0: float = Field(ge=0)
    y0: float = Field(ge=0)
    x1: float = Field(ge=0)
    y1: float = Field(ge=0)
    norm_x0: float = Field(ge=0, le=1)
    norm_y0: float = Field(ge=0, le=1)
    norm_x1: float = Field(ge=0, le=1)
    norm_y1: float = Field(ge=0, le=1)

    @model_validator(mode="after")
    def _check_ordering(self) -> BoundingBox:
        if self.x1 < self.x0 or self.y1 < self.y0:
            raise ValueError("BoundingBox requires x1 >= x0 and y1 >= y0")
        return self

    @classmethod
    def from_abs(
        cls,
        x0: float,
        y0: float,
        x1: float,
        y1: float,
        page_width: float,
        page_height: float,
    ) -> BoundingBox:
        """Build a clamped BoundingBox given absolute coordinates and page dimensions."""
        w = max(float(page_width), 1.0)
        h = max(float(page_height), 1.0)
        cx0 = max(0.0, min(float(x0), w))
        cy0 = max(0.0, min(float(y0), h))
        cx1 = max(cx0, min(float(x1), w))
        cy1 = max(cy0, min(float(y1), h))
        return cls(
            x0=round(cx0, 2),
            y0=round(cy0, 2),
            x1=round(cx1, 2),
            y1=round(cy1, 2),
            norm_x0=round(max(0.0, min(cx0 / w, 1.0)), 5),
            norm_y0=round(max(0.0, min(cy0 / h, 1.0)), 5),
            norm_x1=round(max(0.0, min(cx1 / w, 1.0)), 5),
            norm_y1=round(max(0.0, min(cy1 / h, 1.0)), 5),
        )


class OcrToken(BaseModel):
    """Smallest extracted text unit (word for PyMuPDF, detection box for OCR)."""

    text: str
    bbox: BoundingBox
    confidence: float = Field(ge=0, le=1)
    source: Literal["pymupdf", "ocr", "tabular"]
    font_size: float | None = Field(default=None, ge=0)
    is_bold: bool | None = None


class OcrLine(BaseModel):
    """Reading-order line clustered from tokens sharing vertical alignment."""

    line_index: int = Field(ge=0)
    page: int = Field(ge=1)
    text: str
    bbox: BoundingBox
    confidence: float = Field(ge=0, le=1)
    avg_font_size: float | None = Field(default=None, ge=0)
    region_type: LayoutRegionType = "unknown"
    tokens: list[OcrToken] = Field(default_factory=list)


class LayoutRegion(BaseModel):
    """Contiguous semantic section detected on a document page."""

    region_id: str
    region_type: LayoutRegionType
    page: int = Field(ge=1)
    bbox: BoundingBox
    line_indices: list[int] = Field(default_factory=list)
    text: str
    confidence: float = Field(ge=0, le=1)


class TableCell(BaseModel):
    """Single cell inside a reconstructed layout table."""

    row_index: int = Field(ge=0)
    col_index: int = Field(ge=0)
    text: str
    bbox: BoundingBox | None = None
    confidence: float = Field(ge=0, le=1)
    is_header: bool = False


class ExtractedTable(BaseModel):
    """Grid reconstructed from document lines/vectors or native CSV/XLSX sheets."""

    table_id: str
    page: int = Field(ge=1)
    sheet_name: str | None = None
    headers: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)
    cells: list[TableCell] = Field(default_factory=list)
    bbox: BoundingBox | None = None
    confidence: float = Field(ge=0, le=1)
    extraction_method: Literal[
        "pymupdf_table_finder",
        "geometry_column_clustering",
        "tabular_native",
    ]


class KeyValuePair(BaseModel):
    """Raw layout-level label/value pair (pre-NLP entity normalization)."""

    key: str
    value: str
    page: int = Field(ge=1)
    region_type: LayoutRegionType = "metadata"
    bbox: BoundingBox | None = None
    confidence: float = Field(ge=0, le=1)


class SecurityFlag(BaseModel):
    """Non-blocking diagnostic warning (e.g. potential prompt injection inside untrusted doc text)."""

    code: str
    severity: Literal["info", "warning"]
    page: int | None = None
    message: str
    excerpt: str = ""


class OcrPageResult(BaseModel):
    """Complete OCR and layout extraction output for a single page or spreadsheet sheet."""

    page: int = Field(ge=1)
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    method: PageExtractionMethod
    engine_used: str
    skew_angle_deg: float = 0.0
    preprocessing_applied: list[str] = Field(default_factory=list)
    image_coverage_ratio: float = Field(default=0.0, ge=0, le=1)
    raw_text: str
    avg_confidence: float = Field(ge=0, le=1)
    needs_review: bool = False
    lines: list[OcrLine] = Field(default_factory=list)
    regions: list[LayoutRegion] = Field(default_factory=list)
    tables: list[ExtractedTable] = Field(default_factory=list)
    key_value_pairs: list[KeyValuePair] = Field(default_factory=list)
    processing_ms: float = Field(ge=0)


class DocumentOcrResult(BaseModel):
    """Top-level contract returned by ``DocumentOcrPipeline.process_file``."""

    schema_version: str = "1.0.0"
    file_name: str
    mime_type: SupportedMimeType
    file_size_bytes: int = Field(ge=1)
    file_sha256: str = Field(min_length=64, max_length=64)
    page_count: int = Field(ge=1)
    engine_summary: dict[str, int] = Field(default_factory=dict)
    raw_text: str
    avg_confidence: float = Field(ge=0, le=1)
    needs_review: bool = False
    review_reasons: list[str] = Field(default_factory=list)
    untrusted_content: bool = True
    security_flags: list[SecurityFlag] = Field(default_factory=list)
    pages: list[OcrPageResult] = Field(default_factory=list)
    tables: list[ExtractedTable] = Field(default_factory=list)
    key_value_pairs: list[KeyValuePair] = Field(default_factory=list)
    total_processing_ms: float = Field(ge=0)
