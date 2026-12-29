"""Shared domain utilities mirroring @supplysense/utils conventions."""

from app.common.artifacts import (
    atomic_write_json,
    compute_bytes_sha256,
    compute_file_sha256,
    read_json,
)
from app.common.money import (
    CURRENCY_DECIMALS,
    CURRENCY_SYMBOLS,
    LineTotalBreakdown,
    calculate_line_total_minor,
    format_money,
    from_minor_units,
    get_currency_decimals,
    to_minor_units,
)
from app.common.normalize import (
    normalize_document_identifier,
    normalize_sku,
    normalize_unit_price_minor,
    normalize_whitespace,
)

__all__ = [
    "CURRENCY_DECIMALS",
    "CURRENCY_SYMBOLS",
    "LineTotalBreakdown",
    "atomic_write_json",
    "calculate_line_total_minor",
    "compute_bytes_sha256",
    "compute_file_sha256",
    "format_money",
    "from_minor_units",
    "get_currency_decimals",
    "normalize_document_identifier",
    "normalize_sku",
    "normalize_unit_price_minor",
    "normalize_whitespace",
    "read_json",
    "to_minor_units",
]
