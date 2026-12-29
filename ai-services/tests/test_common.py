"""Unit tests for shared minor-unit money math, normalization, and artifact utilities."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest

from app.common.artifacts import (
    atomic_write_json,
    compute_bytes_sha256,
    compute_file_sha256,
    read_json,
)
from app.common.money import (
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


def test_currency_decimals_and_conversions() -> None:
    assert get_currency_decimals("INR") == 2
    assert get_currency_decimals("aed") == 2
    assert get_currency_decimals("JPY") == 0
    assert to_minor_units("240.50", "INR") == 24050
    assert to_minor_units(1250.4, "JPY") == 1250
    assert from_minor_units(24050, "INR") == Decimal("240.5")
    assert format_money(14160000, "INR") == "INR 141,600.00"
    assert format_money(1500, "JPY") == "JPY 1,500"


def test_half_up_rounding_matches_js_math_round() -> None:
    # 0.5 rounds up (not banker's round-to-even 0)
    assert to_minor_units("1.005", "USD") == 101
    breakdown = calculate_line_total_minor(quantity=1, unit_price_minor=105, discount_percent=0, tax_percent=10)
    assert breakdown.tax_minor == 11  # 10.5 -> 11
    assert breakdown.line_total_minor == 116


def test_calculate_line_total_minor_full() -> None:
    res = calculate_line_total_minor(quantity=10, unit_price_minor=24000, discount_percent=5, tax_percent=18)
    assert res.subtotal_minor == 240000
    assert res.discount_minor == 12000
    assert res.taxable_minor == 228000
    assert res.tax_minor == 41040
    assert res.line_total_minor == 269040


def test_invalid_monetary_values_raise() -> None:
    with pytest.raises(ValueError):
        to_minor_units("not-a-number", "INR")
    with pytest.raises(ValueError):
        to_minor_units(float("nan"), "INR")


def test_normalizers() -> None:
    assert normalize_sku("  sen ind 500 ") == "SEN-IND-500"
    assert normalize_document_identifier("inv / 2026 / 01#") == "INV-2026-01"
    assert normalize_unit_price_minor(100000, 10) == 10000
    assert normalize_unit_price_minor(100000, 3) == 33333
    assert normalize_whitespace("  hello   world\n\tfoo ") == "hello world foo"


def test_artifacts_round_trip_and_sha256(tmp_path: Path) -> None:
    target = tmp_path / "nested" / "manifest.json"
    atomic_write_json(target, {"ok": True, "count": 3})
    assert read_json(target) == {"ok": True, "count": 3}
    assert compute_file_sha256(target) == compute_bytes_sha256(target.read_bytes())
