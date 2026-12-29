"""Supplier directory, hidden risk/pricing behaviors, and multi-supplier SKU offers."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from faker import Faker

from app.common.money import to_minor_units
from app.common.normalize import normalize_unit_price_minor

# Approximate conversion factors used ONLY when synthesizing multi-currency catalog offers.
_INR_PER_UNIT: dict[str, float] = {
    "INR": 1.0,
    "AED": 23.0,
    "USD": 84.5,
}

_SUPPLIER_PROFILES = (
    "reliable",
    "reliable",
    "seasonally_delayed",
    "gradually_deteriorating",
    "price_volatile",
)

_CITIES_BY_CURRENCY: dict[str, list[tuple[str, str]]] = {
    "INR": [
        ("Andheri East, Mumbai 400069", "27"),
        ("Whitefield, Bengaluru 560066", "29"),
        ("Okhla Phase III, New Delhi 110020", "07"),
        ("Sanand GIDC, Ahmedabad 382110", "24"),
        ("Hinjewadi Phase II, Pune 411057", "27"),
        ("Guindy Industrial Estate, Chennai 600032", "33"),
    ],
    "AED": [
        ("Jebel Ali Free Zone, Dubai, UAE", "TRN"),
        ("Musaffah Industrial Area, Abu Dhabi, UAE", "TRN"),
    ],
    "USD": [
        ("Industrial Park Blvd, Austin, TX, USA", "EIN"),
        ("Harbor Commerce Dr, Newark, NJ, USA", "EIN"),
    ],
}

_PAYMENT_TERMS = ("Net 15", "Net 30", "Net 45", "Net 60")


@dataclass(frozen=True, slots=True)
class GeneratedSuppliers:
    """Public supplier records, multi-supplier SKU offers, and separate hidden profiles."""

    suppliers: list[dict[str, Any]]
    supplier_products: list[dict[str, Any]]
    supplier_hidden_params: list[dict[str, Any]]


def _make_tax_id(currency: str, prefix: str, rng: np.random.Generator) -> str:
    if currency == "INR":
        digits = int(rng.integers(1000, 9999))
        return f"{prefix}AAACB{digits}F1Z{int(rng.integers(1, 9))}"
    if currency == "AED":
        return f"100{int(rng.integers(100000000000, 999999999999))}"
    return f"{int(rng.integers(10, 99))}-{int(rng.integers(1000000, 9999999))}"


def _convert_inr_minor_to_currency(inr_minor: int, target_currency: str) -> int:
    rate = _INR_PER_UNIT[target_currency]
    major_inr = inr_minor / 100.0
    return to_minor_units(major_inr / rate, target_currency)


def generate_suppliers_and_offers(
    num_suppliers: int,
    products: list[dict[str, Any]],
    rng: np.random.Generator,
    fake: Faker,
) -> GeneratedSuppliers:
    """Create suppliers with hidden delay/volatility profiles and multi-vendor offers."""
    suppliers: list[dict[str, Any]] = []
    hidden_params: list[dict[str, Any]] = []

    cold_start_count = min(2, max(0, num_suppliers - 4))
    suffixes = ["Corp", "Components", "Industries", "Logistics", "Systems", "Pvt Ltd", "Trading Co"]

    for idx in range(num_suppliers):
        if idx < int(num_suppliers * 0.70):
            currency = "INR"
        elif idx < int(num_suppliers * 0.85):
            currency = "AED"
        else:
            currency = "USD"

        address, tax_prefix = _CITIES_BY_CURRENCY[currency][
            idx % len(_CITIES_BY_CURRENCY[currency])
        ]
        base_name = fake.company().replace(",", "").replace(".", "")
        name = f"{base_name} {suffixes[idx % len(suffixes)]}"
        code = f"SUP-{idx + 1:03d}"
        quoted_lead = int(rng.integers(4, 15))
        payment_terms = str(rng.choice(_PAYMENT_TERMS, p=[0.15, 0.50, 0.25, 0.10]))

        is_cold_start = idx >= num_suppliers - cold_start_count
        if is_cold_start:
            profile = "cold_start"
            base_late_prob = 0.20
            mean_delay = 2.0
            delay_std = 1.5
            seasonal_bump = 0.0
            deterioration_slope = 0.0
            price_vol = 0.02
        else:
            profile = _SUPPLIER_PROFILES[idx % len(_SUPPLIER_PROFILES)]
            if profile == "reliable":
                base_late_prob = float(rng.uniform(0.05, 0.14))
                mean_delay = float(rng.uniform(1.0, 2.2))
                delay_std = 0.9
                seasonal_bump = 0.02
                deterioration_slope = 0.0
                price_vol = float(rng.uniform(0.015, 0.035))
            elif profile == "seasonally_delayed":
                base_late_prob = float(rng.uniform(0.14, 0.26))
                mean_delay = float(rng.uniform(2.5, 4.5))
                delay_std = 1.8
                seasonal_bump = float(rng.uniform(0.28, 0.45))
                deterioration_slope = 0.0
                price_vol = float(rng.uniform(0.02, 0.045))
            elif profile == "gradually_deteriorating":
                base_late_prob = float(rng.uniform(0.08, 0.16))
                mean_delay = float(rng.uniform(2.0, 5.0))
                delay_std = 2.0
                seasonal_bump = 0.05
                deterioration_slope = float(rng.uniform(0.32, 0.52))
                price_vol = float(rng.uniform(0.02, 0.05))
            else:  # price_volatile
                base_late_prob = float(rng.uniform(0.18, 0.34))
                mean_delay = float(rng.uniform(2.0, 4.0))
                delay_std = 1.6
                seasonal_bump = 0.06
                deterioration_slope = 0.05
                price_vol = float(rng.uniform(0.08, 0.15))

        suppliers.append(
            {
                "supplier_code": code,
                "name": name,
                "tax_id": _make_tax_id(currency, tax_prefix, rng),
                "contact_name": fake.name(),
                "email": f"orders@{code.lower()}.supplysense.demo",
                "phone": fake.phone_number()[:24],
                "address": address,
                "payment_terms": payment_terms,
                "default_currency": currency,
                "quoted_lead_time_days": quoted_lead,
                "status": "active",
            }
        )
        hidden_params.append(
            {
                "supplier_code": code,
                "behavior_profile": profile,
                "base_late_prob": round(base_late_prob, 4),
                "mean_late_delay_days": round(mean_delay, 2),
                "delay_std_days": round(delay_std, 2),
                "monsoon_q4_late_bump": round(seasonal_bump, 4),
                "deterioration_slope_3y": round(deterioration_slope, 4),
                "price_volatility_cv": round(price_vol, 4),
                "is_cold_start": is_cold_start,
            }
        )

    # Multi-supplier offers per SKU (2-3 offers each, never cold-start-only)
    eligible_indices = [i for i, h in enumerate(hidden_params) if not h["is_cold_start"]]
    offers: list[dict[str, Any]] = []
    for p_idx, product in enumerate(products):
        n_offers = 2 if (p_idx % 3 != 0) else min(3, len(eligible_indices))
        chosen = rng.choice(eligible_indices, size=n_offers, replace=False)

        for rank, s_idx_raw in enumerate(chosen):
            s_idx = int(s_idx_raw)
            supplier = suppliers[s_idx]
            currency = supplier["default_currency"]
            pack_qty = int(rng.choice([1, 1, 1, 5, 10, 20]))
            discount_or_markup = float(rng.uniform(0.90, 1.14))
            unit_inr_minor = max(100, round(product["standard_cost_minor"] * discount_or_markup))
            unit_price_minor = _convert_inr_minor_to_currency(unit_inr_minor, currency)
            pack_price_minor = unit_price_minor * pack_qty
            normalized_minor = normalize_unit_price_minor(pack_price_minor, pack_qty)
            lead_days = max(2, int(supplier["quoted_lead_time_days"] + rng.integers(-2, 5)))
            moq = int(rng.choice([5, 10, 20, 25, 50, 100]))
            max_cap = int(rng.choice([500, 1000, 2500, 5000]))
            alias_prefix = "Bulk" if pack_qty > 1 else "Std"

            offers.append(
                {
                    "supplier_code": supplier["supplier_code"],
                    "sku": product["sku"],
                    "supplier_product_name": (
                        f"{product['brand']} {product['model_number']} {alias_prefix} "
                        f"({product['category']})"
                        if pack_qty == 1
                        else f"{product['canonical_name']} - Pack of {pack_qty}"
                    ),
                    "supplier_product_code": f"{supplier['supplier_code']}-{product['sku']}",
                    "pack_quantity": pack_qty,
                    "quoted_unit": "pack" if pack_qty > 1 else product["base_unit"],
                    "last_known_price_minor": pack_price_minor,
                    "normalized_unit_price_minor": normalized_minor,
                    "currency": currency,
                    "moq": moq,
                    "lead_time_days": lead_days,
                    "max_supply_capacity": max_cap,
                    "is_preferred": rank == 0,
                }
            )

    return GeneratedSuppliers(
        suppliers=suppliers,
        supplier_products=offers,
        supplier_hidden_params=hidden_params,
    )
