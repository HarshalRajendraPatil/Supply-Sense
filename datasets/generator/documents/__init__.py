"""Sample procurement document rendering (digital PDF, degraded scans, CSV/XLSX)."""

from datasets.generator.documents.pdf_renderer import render_digital_pdf
from datasets.generator.documents.scan_degrader import (
    create_hybrid_pdf,
    degrade_pdf_to_images,
    degrade_pdf_to_scanned_pdf,
)
from datasets.generator.documents.tabular_renderer import render_csv_document, render_xlsx_document
from datasets.generator.documents.templates import (
    DocumentLineSpec,
    DocumentSpec,
    build_sample_document_specs,
)

__all__ = [
    "DocumentLineSpec",
    "DocumentSpec",
    "build_sample_document_specs",
    "create_hybrid_pdf",
    "degrade_pdf_to_images",
    "degrade_pdf_to_scanned_pdf",
    "render_csv_document",
    "render_digital_pdf",
    "render_xlsx_document",
]
