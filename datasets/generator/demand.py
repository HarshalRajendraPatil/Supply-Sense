"""Vectorized daily sales-history generator with seasonality, promos, and stockouts."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

import numpy as np
import pandas as pd


@dataclass(frozen=True, slots=True)
class GeneratedDemand:
    """Observed sales history (no hidden labels) and active (SKU, warehouse) mapping."""

    sales_df: pd.DataFrame
    stockout_labels_df: pd.DataFrame
    sku_warehouse_pairs: list[tuple[str, str]]


def _select_sku_warehouse_pairs(
    products: list[dict[str, object]],
    warehouses: list[dict[str, object]],
    avg_warehouses_per_sku: float,
    rng: np.random.Generator,
) -> list[tuple[str, str]]:
    wh_codes = [str(w["warehouse_code"]) for w in warehouses]
    n_wh = len(wh_codes)
    pairs: list[tuple[str, str]] = []
    for p in products:
        sku = str(p["sku"])
        target = int(np.clip(round(rng.normal(avg_warehouses_per_sku, 0.55)), 1, n_wh))
        selected = rng.choice(wh_codes, size=target, replace=False)
        for wh in sorted(str(x) for x in selected):
            pairs.append((sku, wh))
    return pairs


def generate_sales_history(
    products: list[dict[str, object]],
    hidden_params: list[dict[str, object]],
    warehouses: list[dict[str, object]],
    *,
    start_date: date,
    history_days: int,
    avg_warehouses_per_sku: float,
    rng: np.random.Generator,
) -> GeneratedDemand:
    """Generate vectorized daily sales observations across active (SKU, warehouse) pairs."""
    pairs = _select_sku_warehouse_pairs(products, warehouses, avg_warehouses_per_sku, rng)
    hidden_by_sku = {str(h["sku"]): h for h in hidden_params}

    dates = pd.date_range(start=start_date, periods=history_days, freq="D")
    date_strs = dates.strftime("%Y-%m-%d").to_numpy()
    t = np.arange(history_days, dtype=np.float64)
    day_of_year = dates.dayofyear.to_numpy(dtype=np.float64)
    day_of_week = dates.dayofweek.to_numpy()
    month = dates.month.to_numpy()

    # Realistic B2B industrial weekday profile (lower weekend demand)
    dow_multiplier = np.array([1.08, 1.12, 1.10, 1.08, 1.05, 0.52, 0.25], dtype=np.float64)[
        day_of_week
    ]
    # Q4 festive / industrial year-end procurement bump (Oct-Nov)
    festive_bump = np.where((month == 10) | (month == 11), 1.18, 1.0)
    # Year-end dip late December
    holiday_dip = np.where((month == 12) & (dates.day >= 24), 0.72, 1.0)

    n_pairs = len(pairs)
    total_rows = n_pairs * history_days

    sku_col = np.empty(total_rows, dtype=object)
    wh_col = np.empty(total_rows, dtype=object)
    date_col = np.empty(total_rows, dtype=object)
    qty_col = np.zeros(total_rows, dtype=np.int32)
    status_col = np.empty(total_rows, dtype=object)
    true_demand_col = np.zeros(total_rows, dtype=np.int32)

    cursor = 0
    for sku, wh_code in pairs:
        hp = hidden_by_sku[sku]
        wh_scale = float(rng.uniform(0.65, 1.35))
        base = float(hp["base_daily_demand"]) * wh_scale
        amp = float(hp["seasonality_amplitude"])
        phase = float(hp["seasonality_phase_rad"])
        growth = float(hp["annual_growth_rate"])
        zero_prob = float(hp["intermittent_zero_prob"])
        noise_cv = float(hp["noise_cv"])

        seasonal = 1.0 + amp * np.sin((2.0 * np.pi * day_of_year / 365.25) + phase)
        trend = (1.0 + growth) ** (t / 365.25)
        promo_mask = rng.random(history_days) < 0.025
        promo_mult = np.where(promo_mask, rng.uniform(1.35, 1.95, size=history_days), 1.0)

        expected = np.maximum(0.05, base * seasonal * trend * dow_multiplier * festive_bump * holiday_dip * promo_mult)

        # Negative-binomial-like overdispersed count draw via Gamma-Poisson
        gamma_shape = 1.0 / max(0.04, noise_cv * noise_cv)
        lam = rng.gamma(shape=gamma_shape, scale=expected / gamma_shape)
        uncensored = rng.poisson(lam=np.maximum(0.0, lam)).astype(np.int32)

        if zero_prob > 0:
            active_days = rng.random(history_days) >= zero_prob
            uncensored = np.where(active_days, uncensored, 0)

        # Simulate realistic multi-day stockout episodes (~2.5% of days censored)
        stockout_mask = np.zeros(history_days, dtype=bool)
        stockout_starts = np.nonzero(rng.random(history_days) < 0.0045)[0]
        for s_idx in stockout_starts:
            dur = int(rng.integers(2, 8))
            stockout_mask[s_idx : min(history_days, s_idx + dur)] = True

        # Small fraction of unknown availability tags (~1.5%)
        unknown_mask = (~stockout_mask) & (rng.random(history_days) < 0.015)

        observed = uncensored.copy()
        # During stockouts, sold quantity drops to 0 (or partial residual on day 1)
        observed[stockout_mask] = 0

        status = np.full(history_days, "available", dtype=object)
        status[stockout_mask] = "stockout"
        status[unknown_mask] = "unknown"

        end = cursor + history_days
        sku_col[cursor:end] = sku
        wh_col[cursor:end] = wh_code
        date_col[cursor:end] = date_strs
        qty_col[cursor:end] = observed
        status_col[cursor:end] = status
        true_demand_col[cursor:end] = uncensored
        cursor = end

    sales_df = pd.DataFrame(
        {
            "warehouse_code": wh_col,
            "sku": sku_col,
            "date": date_col,
            "quantity_sold": qty_col,
            "availability_status": status_col,
            "source_reference": "SYNTHETIC_MODEL_GEN",
        }
    )

    stockout_idx = np.nonzero(status_col == "stockout")[0]
    stockout_labels_df = pd.DataFrame(
        {
            "warehouse_code": wh_col[stockout_idx],
            "sku": sku_col[stockout_idx],
            "date": date_col[stockout_idx],
            "true_uncensored_demand": true_demand_col[stockout_idx],
        }
    )

    return GeneratedDemand(
        sales_df=sales_df,
        stockout_labels_df=stockout_labels_df,
        sku_warehouse_pairs=pairs,
    )
