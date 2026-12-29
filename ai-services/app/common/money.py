"""Integer minor-unit monetary math matching packages/utils/src/money.js.

Uses ``decimal.Decimal`` with ``ROUND_HALF_UP`` so monetary rounding matches
JavaScript's ``Math.round`` behavior on non-negative values and avoids binary
floating-point drift (PRD Section 9.4).
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

CURRENCY_DECIMALS: dict[str, int] = {
    "INR": 2,
    "AED": 2,
    "USD": 2,
    "EUR": 2,
    "GBP": 2,
    "SAR": 2,
    "SGD": 2,
    "JPY": 0,
}

CURRENCY_SYMBOLS: dict[str, str] = {
    "INR": "INR ",
    "AED": "AED ",
    "USD": "$",
    "EUR": "EUR ",
    "GBP": "GBP ",
    "SAR": "SAR ",
    "SGD": "S$",
    "JPY": "JPY ",
}


@dataclass(frozen=True, slots=True)
class LineTotalBreakdown:
    """Line-item monetary breakdown in integer minor units."""

    subtotal_minor: int
    discount_minor: int
    taxable_minor: int
    tax_minor: int
    line_total_minor: int


def _round_half_up(value: Decimal) -> int:
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _to_decimal(value: int | float | str | Decimal) -> Decimal:
    try:
        dec = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid monetary amount: {value!r}") from exc
    if not dec.is_finite():
        raise ValueError(f"Non-finite monetary amount: {value!r}")
    return dec


def get_currency_decimals(currency: str = "INR") -> int:
    """Return minor-unit exponent for an ISO 4217 currency code."""
    return CURRENCY_DECIMALS.get(str(currency).upper(), 2)


def to_minor_units(amount_major: int | float | str | Decimal, currency: str = "INR") -> int:
    """Convert a major-unit amount (e.g. 240.50) to integer minor units (e.g. 24050)."""
    decimals = get_currency_decimals(currency)
    factor = Decimal(10) ** decimals
    return _round_half_up(_to_decimal(amount_major) * factor)


def from_minor_units(amount_minor: int, currency: str = "INR") -> Decimal:
    """Convert integer minor units to an exact ``Decimal`` major-unit amount."""
    decimals = get_currency_decimals(currency)
    factor = Decimal(10) ** decimals
    return Decimal(int(amount_minor)) / factor


def calculate_line_total_minor(
    quantity: int | float | str | Decimal,
    unit_price_minor: int,
    discount_percent: int | float | str | Decimal = 0,
    tax_percent: int | float | str | Decimal = 0,
) -> LineTotalBreakdown:
    """Compute line subtotal, discount, taxable base, tax, and total in minor units."""
    qty = _to_decimal(quantity)
    price = Decimal(int(unit_price_minor))
    discount_pct = _to_decimal(discount_percent)
    tax_pct = _to_decimal(tax_percent)

    subtotal_minor = _round_half_up(qty * price)
    discount_minor = _round_half_up((Decimal(subtotal_minor) * discount_pct) / Decimal(100))
    taxable_minor = subtotal_minor - discount_minor
    tax_minor = _round_half_up((Decimal(taxable_minor) * tax_pct) / Decimal(100))
    line_total_minor = taxable_minor + tax_minor
    return LineTotalBreakdown(
        subtotal_minor=subtotal_minor,
        discount_minor=discount_minor,
        taxable_minor=taxable_minor,
        tax_minor=tax_minor,
        line_total_minor=line_total_minor,
    )


def format_money(amount_minor: int, currency: str = "INR", *, use_code_prefix: bool = True) -> str:
    """Format minor units deterministically using ASCII-safe PDF fonts by default."""
    code = str(currency or "INR").upper()
    decimals = get_currency_decimals(code)
    major = from_minor_units(amount_minor, code)
    formatted_num = f"{int(_round_half_up(major)):,}" if decimals == 0 else f"{major:,.{decimals}f}"
    prefix = f"{code} " if use_code_prefix else CURRENCY_SYMBOLS.get(code, f"{code} ")
    return f"{prefix}{formatted_num}"
