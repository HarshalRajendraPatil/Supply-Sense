"""Historical POs, deliveries, invoices, quotations, balances, and price-anomaly ground truth."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

import numpy as np

from app.common.money import calculate_line_total_minor
from app.common.normalize import normalize_unit_price_minor

_TAX_RATES_BY_CURRENCY: dict[str, tuple[int, ...]] = {
    "INR": (12, 18),
    "AED": (5,),
    "USD": (0, 8),
}


@dataclass(frozen=True, slots=True)
class GeneratedProcurement:
    """Operational procurement tables + separate ground-truth anomaly/delivery labels."""

    purchase_orders: list[dict[str, Any]]
    po_line_items: list[dict[str, Any]]
    deliveries: list[dict[str, Any]]
    invoices: list[dict[str, Any]]
    invoice_line_items: list[dict[str, Any]]
    quotations: list[dict[str, Any]]
    inventory_balances: list[dict[str, Any]]
    price_anomaly_labels: list[dict[str, Any]]
    delivery_hidden_labels: list[dict[str, Any]]


def _sample_delay_days(
    hidden: dict[str, Any],
    order_date: date,
    progress_0_1: float,
    rng: np.random.Generator,
) -> tuple[bool, int]:
    """Sample delivery delay from hidden supplier behavior (no label leakage)."""
    p_late = float(hidden["base_late_prob"])
    if order_date.month in (7, 8, 10, 11):  # monsoon + festive freight congestion
        p_late += float(hidden["monsoon_q4_late_bump"])
    p_late += float(hidden["deterioration_slope_3y"]) * progress_0_1
    p_late = float(np.clip(p_late, 0.02, 0.92))

    will_be_late = bool(rng.random() < p_late)
    if will_be_late:
        raw_delay = rng.normal(float(hidden["mean_late_delay_days"]), float(hidden["delay_std_days"]))
        delay_days = max(2, round(raw_delay))
    else:
        delay_days = int(rng.choice([0, 0, 0, 1]))
    return will_be_late, delay_days


def generate_procurement_history(
    products: list[dict[str, Any]],
    suppliers: list[dict[str, Any]],
    supplier_hidden: list[dict[str, Any]],
    supplier_products: list[dict[str, Any]],
    warehouses: list[dict[str, Any]],
    sku_warehouse_pairs: list[tuple[str, str]],
    *,
    start_date: date,
    history_days: int,
    num_purchase_orders: int,
    num_quotations: int,
    grace_days: int,
    anomaly_rate: float,
    hard_negative_rate: float,
    rng: np.random.Generator,
) -> GeneratedProcurement:
    """Synthesize procurement lifecycle records with realistic anomalies & hard negatives."""
    product_by_sku = {p["sku"]: p for p in products}
    supplier_by_code = {s["supplier_code"]: s for s in suppliers}
    hidden_by_sup = {h["supplier_code"]: h for h in supplier_hidden}
    wh_by_code = {w["warehouse_code"]: w for w in warehouses}

    offers_by_supplier: dict[str, list[dict[str, Any]]] = {}
    for offer in supplier_products:
        offers_by_supplier.setdefault(offer["supplier_code"], []).append(offer)
    eligible_suppliers = [s["supplier_code"] for s in suppliers if s["supplier_code"] in offers_by_supplier]

    # Pick 15% of SKUs for legitimate market-wide price drift (hard negatives)
    market_shift_skus = set(
        str(x)
        for x in rng.choice(
            [p["sku"] for p in products],
            size=max(1, int(len(products) * 0.15)),
            replace=False,
        )
    )
    market_shift_day = int(history_days * 0.58)
    market_shift_mult = {sku: float(rng.uniform(1.18, 1.32)) for sku in market_shift_skus}

    purchase_orders: list[dict[str, Any]] = []
    po_lines: list[dict[str, Any]] = []
    deliveries: list[dict[str, Any]] = []
    invoices: list[dict[str, Any]] = []
    invoice_lines: list[dict[str, Any]] = []
    anomaly_labels: list[dict[str, Any]] = []
    delivery_labels: list[dict[str, Any]] = []

    end_date = start_date + timedelta(days=history_days - 1)
    order_offsets = np.sort(rng.integers(0, history_days, size=num_purchase_orders))

    for po_idx, day_offset_raw in enumerate(order_offsets, start=1):
        day_offset = int(day_offset_raw)
        order_date = start_date + timedelta(days=day_offset)
        progress = day_offset / max(1, history_days - 1)

        sup_code = str(rng.choice(eligible_suppliers))
        supplier = supplier_by_code[sup_code]
        sup_hidden = hidden_by_sup[sup_code]
        sup_offers = offers_by_supplier[sup_code]
        currency = supplier["default_currency"]
        wh_code = str(rng.choice(list(wh_by_code.keys())))

        n_lines = int(rng.choice([1, 1, 2, 2, 3, 4]))
        picked_offers = rng.choice(sup_offers, size=min(n_lines, len(sup_offers)), replace=False)

        po_number = f"PO-{order_date.year}-{po_idx:05d}"
        lead_time = int(np.mean([int(o["lead_time_days"]) for o in picked_offers]))
        promised_date = order_date + timedelta(days=lead_time)

        is_cancelled = bool(rng.random() < 0.04)
        is_open = (not is_cancelled) and (promised_date > end_date - timedelta(days=3))
        subtotal_minor = 0
        tax_minor = 0
        total_minor = 0
        po_line_records: list[dict[str, Any]] = []

        for line_no, offer in enumerate(picked_offers, start=1):
            sku = offer["sku"]
            product = product_by_sku[sku]
            moq = int(offer["moq"])
            pack_qty = int(offer["pack_quantity"])
            raw_qty = max(moq, int(rng.integers(moq, moq * 5 + 1)))
            qty_packs = max(1, int(np.ceil(raw_qty / max(1, pack_qty))))
            base_norm_price = int(offer["normalized_unit_price_minor"])
            vol_cv = float(sup_hidden["price_volatility_cv"])

            # Normal pricing noise + gentle annual inflation
            inflation = 1.0 + 0.045 * progress
            unit_norm = round(base_norm_price * inflation * float(rng.normal(1.0, vol_cv)))
            unit_norm = max(10, unit_norm)

            label_type = "normal"
            is_true_anomaly = 0
            label_reason = "normal_variation"

            # Hard negative 1: legitimate market-wide commodity increase
            if sku in market_shift_skus and day_offset >= market_shift_day:
                unit_norm = round(unit_norm * market_shift_mult[sku])
                label_type = "hard_negative_market_shift"
                label_reason = "market_wide_commodity_increase"

            # Hard negative 2: legitimate bulk/spec-upgrade variation
            roll = float(rng.random())
            if roll < anomaly_rate:
                direction = "spike" if float(rng.random()) < 0.78 else "drop"
                factor = float(rng.uniform(1.38, 2.15)) if direction == "spike" else float(rng.uniform(0.35, 0.62))
                unit_norm = max(10, round(unit_norm * factor))
                label_type = f"anomaly_{direction}"
                is_true_anomaly = 1
                label_reason = f"injected_price_{direction}_{factor:.2f}x"
            elif roll < anomaly_rate + hard_negative_rate and label_type == "normal":
                if float(rng.random()) < 0.5:
                    # Legitimate spec revision +15-22%
                    unit_norm = round(unit_norm * float(rng.uniform(1.15, 1.24)))
                    label_type = "hard_negative_spec_upgrade"
                    label_reason = "legitimate_spec_revision"
                else:
                    # Legitimate bulk discount -14-20%
                    unit_norm = max(10, round(unit_norm * float(rng.uniform(0.80, 0.86))))
                    label_type = "hard_negative_bulk_discount"
                    label_reason = "legitimate_volume_discount"

            quoted_pack_price = unit_norm * pack_qty
            discount_pct = float(rng.choice([0, 0, 0, 2.5, 5.0]))
            tax_pct = float(rng.choice(_TAX_RATES_BY_CURRENCY[currency]))
            breakdown = calculate_line_total_minor(qty_packs, quoted_pack_price, discount_pct, tax_pct)

            subtotal_minor += breakdown.taxable_minor
            tax_minor += breakdown.tax_minor
            total_minor += breakdown.line_total_minor

            line_id = f"{po_number}-L{line_no:02d}"
            po_line_records.append(
                {
                    "line_id": line_id,
                    "po_number": po_number,
                    "supplier_code": sup_code,
                    "warehouse_code": wh_code,
                    "sku": sku,
                    "description": offer["supplier_product_name"],
                    "order_date": order_date.isoformat(),
                    "quantity_packs": qty_packs,
                    "pack_quantity": pack_qty,
                    "base_units_total": qty_packs * pack_qty,
                    "unit": offer["quoted_unit"],
                    "unit_price_minor": quoted_pack_price,
                    "normalized_unit_price_minor": normalize_unit_price_minor(quoted_pack_price, pack_qty),
                    "discount_percent": discount_pct,
                    "tax_percent": tax_pct,
                    "line_total_minor": breakdown.line_total_minor,
                    "currency": currency,
                    "_label_type": label_type,
                    "_is_true_anomaly": is_true_anomaly,
                    "_label_reason": label_reason,
                    "_product_category": product["category"],
                }
            )

        if is_cancelled:
            po_status = "cancelled"
        elif is_open:
            po_status = "confirmed"
        else:
            po_status = "received"

        purchase_orders.append(
            {
                "po_number": po_number,
                "supplier_code": sup_code,
                "warehouse_code": wh_code,
                "order_date": order_date.isoformat(),
                "promised_delivery_date": promised_date.isoformat(),
                "status": po_status,
                "currency": currency,
                "subtotal_minor": subtotal_minor,
                "tax_minor": tax_minor,
                "total_amount_minor": total_minor,
                "line_count": len(po_line_records),
            }
        )

        # Delivery & Invoice records for non-cancelled, closed POs
        actual_delivery_date: date | None = None
        if po_status == "received":
            will_be_late_latent, delay_days = _sample_delay_days(sup_hidden, order_date, progress, rng)
            actual_delivery_date = promised_date + timedelta(days=delay_days)
            is_late = delay_days > grace_days
            has_quality_issue = bool(rng.random() < (0.09 if is_late else 0.02))
            is_partial_then_complete = bool(rng.random() < 0.08)

            deliveries.append(
                {
                    "po_number": po_number,
                    "supplier_code": sup_code,
                    "warehouse_code": wh_code,
                    "promised_delivery_date": promised_date.isoformat(),
                    "actual_delivery_date": actual_delivery_date.isoformat(),
                    "delay_days": delay_days,
                    "grace_days_applied": grace_days,
                    "is_late": is_late,
                    "delivery_status": "late" if is_late else ("partial" if is_partial_then_complete else "on_time"),
                    "quality_issue_count": int(has_quality_issue),
                    "total_base_units_delivered": sum(r["base_units_total"] for r in po_line_records),
                }
            )
            delivery_labels.append(
                {
                    "po_number": po_number,
                    "supplier_code": sup_code,
                    "latent_behavior_profile": sup_hidden["behavior_profile"],
                    "latent_late_draw": int(will_be_late_latent),
                    "actual_is_late": int(is_late),
                    "delay_days": delay_days,
                }
            )

            # ~94% of received POs have a supplier invoice
            if float(rng.random()) < 0.94:
                inv_number = f"INV-{order_date.year}-{po_idx:05d}"
                inv_date = actual_delivery_date + timedelta(days=int(rng.integers(0, 6)))
                invoices.append(
                    {
                        "invoice_number": inv_number,
                        "po_number": po_number,
                        "supplier_code": sup_code,
                        "invoice_date": inv_date.isoformat(),
                        "payment_terms": supplier["payment_terms"],
                        "supplier_tax_id": supplier["tax_id"],
                        "currency": currency,
                        "subtotal_minor": subtotal_minor,
                        "tax_minor": tax_minor,
                        "total_amount_minor": total_minor,
                        "approval_status": "approved" if inv_date < end_date - timedelta(days=14) else "pending_review",
                    }
                )
                for rec in po_line_records:
                    inv_line_id = f"{inv_number}-L{rec['line_id'].rsplit('-L', 1)[1]}"
                    invoice_lines.append(
                        {
                            "invoice_line_id": inv_line_id,
                            "invoice_number": inv_number,
                            "po_number": po_number,
                            "supplier_code": sup_code,
                            "sku": rec["sku"],
                            "description": rec["description"],
                            "invoice_date": inv_date.isoformat(),
                            "quantity": rec["quantity_packs"],
                            "pack_quantity": rec["pack_quantity"],
                            "unit": rec["unit"],
                            "unit_price_minor": rec["unit_price_minor"],
                            "normalized_unit_price_minor": rec["normalized_unit_price_minor"],
                            "discount_percent": rec["discount_percent"],
                            "tax_percent": rec["tax_percent"],
                            "line_total_minor": rec["line_total_minor"],
                            "currency": currency,
                        }
                    )
                    anomaly_labels.append(
                        {
                            "transaction_id": inv_line_id,
                            "invoice_number": inv_number,
                            "po_number": po_number,
                            "supplier_code": sup_code,
                            "sku": rec["sku"],
                            "currency": currency,
                            "normalized_unit_price_minor": rec["normalized_unit_price_minor"],
                            "is_anomaly": rec["_is_true_anomaly"],
                            "label_type": rec["_label_type"],
                            "reason": rec["_label_reason"],
                        }
                    )

        for rec in po_line_records:
            clean_rec = {k: v for k, v in rec.items() if not k.startswith("_")}
            po_lines.append(clean_rec)

    # Quotations
    quotations: list[dict[str, Any]] = []
    q_offsets = np.sort(rng.integers(0, history_days, size=num_quotations))
    for q_idx, day_offset_raw in enumerate(q_offsets, start=1):
        q_date = start_date + timedelta(days=int(day_offset_raw))
        sup_code = str(rng.choice(eligible_suppliers))
        supplier = supplier_by_code[sup_code]
        sup_offers = offers_by_supplier[sup_code]
        pick = sup_offers[int(rng.integers(0, len(sup_offers)))]
        currency = supplier["default_currency"]
        tax_pct = float(rng.choice(_TAX_RATES_BY_CURRENCY[currency]))
        qty = max(int(pick["moq"]), int(rng.integers(10, 150)))
        price_minor = round(pick["last_known_price_minor"] * float(rng.uniform(0.92, 1.06)))
        breakdown = calculate_line_total_minor(qty, price_minor, 0, tax_pct)
        valid_until = q_date + timedelta(days=int(rng.choice([15, 30, 45])))
        quotations.append(
            {
                "quotation_number": f"QTN-{q_date.year}-{q_idx:04d}",
                "supplier_code": sup_code,
                "sku": pick["sku"],
                "quotation_date": q_date.isoformat(),
                "valid_until": valid_until.isoformat(),
                "lead_time_days": int(pick["lead_time_days"]),
                "quantity": qty,
                "unit": pick["quoted_unit"],
                "unit_price_minor": price_minor,
                "normalized_unit_price_minor": normalize_unit_price_minor(price_minor, pick["pack_quantity"]),
                "tax_percent": tax_pct,
                "total_amount_minor": breakdown.line_total_minor,
                "currency": currency,
                "status": str(rng.choice(["active", "converted", "expired"], p=[0.4, 0.35, 0.25])),
            }
        )

    # Current snapshot inventory balances across active pairs
    balances: list[dict[str, Any]] = []
    for sku, wh_code in sku_warehouse_pairs:
        product = product_by_sku[sku]
        rop = int(product["default_reorder_point"])
        safety = int(product["default_safety_stock"])
        max_lvl = int(product["default_max_stock"])
        state_roll = float(rng.random())
        if state_roll < 0.04:
            on_hand = 0
            reserved = 0
        elif state_roll < 0.14:
            on_hand = max(1, int(rng.integers(1, max(2, safety))))
            reserved = int(rng.integers(0, max(1, on_hand // 3)))
        elif state_roll < 0.30:
            on_hand = int(rng.integers(safety, max(safety + 2, rop)))
            reserved = int(rng.integers(0, max(1, on_hand // 4)))
        elif state_roll < 0.90:
            on_hand = int(rng.integers(rop + 1, max(rop + 2, max_lvl)))
            reserved = int(rng.integers(0, max(1, on_hand // 5)))
        else:
            on_hand = int(rng.integers(max_lvl + 1, int(max_lvl * 1.4) + 5))
            reserved = int(rng.integers(0, 10))
        balances.append(
            {
                "warehouse_code": wh_code,
                "sku": sku,
                "on_hand_quantity": on_hand,
                "reserved_quantity": reserved,
                "reorder_point": rop,
                "safety_stock": safety,
                "max_stock_level": max_lvl,
            }
        )

    return GeneratedProcurement(
        purchase_orders=purchase_orders,
        po_line_items=po_lines,
        deliveries=deliveries,
        invoices=invoices,
        invoice_line_items=invoice_lines,
        quotations=quotations,
        inventory_balances=balances,
        price_anomaly_labels=anomaly_labels,
        delivery_hidden_labels=delivery_labels,
    )
