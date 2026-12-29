"""Normalization helpers mirroring packages/utils/src/normalize.js."""

from __future__ import annotations

import re
from decimal import ROUND_HALF_UP, Decimal

_MULTI_SPACE_RE = re.compile(r"\s+")
_DOC_SLASH_RE = re.compile(r"[\s/\\]+")
_DOC_INVALID_RE = re.compile(r"[^A-Z0-9-]")


def normalize_sku(sku: str) -> str:
    """Normalize a product SKU for case-insensitive uniqueness."""
    return _MULTI_SPACE_RE.sub("-", str(sku or "").strip().upper())


def normalize_document_identifier(identifier: str) -> str:
    """Normalize invoice/PO/quotation numbers for duplicate detection."""
    trimmed = str(identifier or "").strip().upper()
    normalized = _DOC_INVALID_RE.sub("", _DOC_SLASH_RE.sub("-", trimmed))
    return normalized or trimmed


def normalize_unit_price_minor(quoted_price_minor: int, pack_quantity: float = 1.0) -> int:
    """Normalize a pack price into per-base-unit integer minor units."""
    safe_pack = Decimal(str(pack_quantity)) if pack_quantity and pack_quantity > 0 else Decimal(1)
    result = Decimal(int(quoted_price_minor)) / safe_pack
    return int(result.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def normalize_whitespace(text: str) -> str:
    """Collapse internal whitespace runs to single spaces and strip ends."""
    return _MULTI_SPACE_RE.sub(" ", str(text or "")).strip()
