"""Pydantic v2 schemas for Chunk 2: Structured NLP Entity Extraction.

These schemas sit directly downstream of ``DocumentOcrResult`` (Chunk 1) and
remain strictly stateless/tenant-agnostic. Tenant-scoped ID resolution against
MongoDB (suppliers, products, purchase orders, warehouses) happens in Node.js.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

DocumentCategory = Literal["invoice", "purchase_order", "quotation", "delivery_receipt"]
ValidationStatus = Literal["valid", "needs_review", "invalid", "missing"]


class ExtractedFieldMeta(BaseModel):
    """Confidence and provenance metadata for a single extracted document field."""

    model_config = ConfigDict(frozen=True)

    confidence: float = Field(ge=0, le=1)
    page: int | None = Field(default=None, ge=1)
    validation_status: ValidationStatus = "valid"
    source: Literal["kv_pair", "table_summary", "header_text", "raw_text", "derived"] = "kv_pair"
    evidence: str = ""


class ExtractedLineItem(BaseModel):
    """Structured line item extracted from OCR/tabular grids (pre-catalog resolution)."""

    sku: str = ""
    description: str
    quantity: float = Field(gt=0)
    unit: str = "unit"
    unit_price_minor: int = Field(default=0, ge=0)
    discount_percent: float = Field(default=0.0, ge=0, le=100)
    tax_percent: float = Field(default=0.0, ge=0, le=100)
    line_total_minor: int | None = Field(default=None, ge=0)
    confidence: float = Field(ge=0, le=1)
    page: int = Field(default=1, ge=1)
    raw_row: str = ""


class ExtractionValidationIssue(BaseModel):
    """Non-blocking cross-check warning surfacing likely OCR errors to human reviewers."""

    code: str
    severity: Literal["info", "warning"] = "warning"
    field: str = ""
    message: str


class DocumentEntityExtraction(BaseModel):
    """Typed document entities extracted from ``DocumentOcrResult``."""

    schema_version: str = "1.0.0"
    document_type: DocumentCategory = "invoice"

    supplier_name: str = ""
    supplier_code: str = ""
    supplier_tax_id: str = ""
    buyer_tax_id: str = ""
    warehouse_name: str = ""

    document_number: str = ""
    document_date: str = ""
    due_date: str = ""
    promised_delivery_date: str = ""
    valid_until: str = ""
    lead_time_days: int | None = Field(default=None, ge=0, le=365)
    po_reference: str = ""
    payment_terms: str = ""
    currency: str = ""

    subtotal_minor: int | None = Field(default=None, ge=0)
    discount_minor: int | None = Field(default=None, ge=0)
    tax_minor: int | None = Field(default=None, ge=0)
    total_amount_minor: int | None = Field(default=None, ge=0)

    line_items: list[ExtractedLineItem] = Field(default_factory=list)
    field_meta: dict[str, ExtractedFieldMeta] = Field(default_factory=dict)
    validation_issues: list[ExtractionValidationIssue] = Field(default_factory=list)

    avg_confidence: float = Field(ge=0, le=1)
    needs_review: bool = False
    untrusted_content: bool = True
    processing_ms: float = Field(default=0.0, ge=0)
