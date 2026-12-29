"""Pydantic v2 contracts for standalone AI modules and future FastAPI boundaries."""

from app.schemas.document_ocr import (
    BoundingBox,
    DocumentOcrResult,
    ExtractedTable,
    KeyValuePair,
    LayoutRegion,
    LayoutRegionType,
    OcrLine,
    OcrPageResult,
    OcrToken,
    PageExtractionMethod,
    SecurityFlag,
    TableCell,
)

__all__ = [
    "BoundingBox",
    "DocumentOcrResult",
    "ExtractedTable",
    "KeyValuePair",
    "LayoutRegion",
    "LayoutRegionType",
    "OcrLine",
    "OcrPageResult",
    "OcrToken",
    "PageExtractionMethod",
    "SecurityFlag",
    "TableCell",
]
