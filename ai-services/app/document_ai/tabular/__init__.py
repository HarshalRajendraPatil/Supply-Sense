"""Native CSV and XLSX document readers emitting the canonical OCR schema."""

from app.document_ai.tabular.reader import read_csv_document, read_xlsx_document

__all__ = ["read_csv_document", "read_xlsx_document"]
