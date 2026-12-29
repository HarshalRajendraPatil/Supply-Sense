"""Deterministic CSV/JSON writers and streaming load-test dataset writer."""

from __future__ import annotations

import csv
import json
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from app.common.artifacts import atomic_write_json, compute_file_sha256


def write_records_csv(records: list[dict[str, Any]], output_path: Path) -> int:
    """Write a list of flat dicts to UTF-8 CSV (JSON-encoding nested dict/list values)."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    if not records:
        output_path.write_text("", encoding="utf-8")
        return 0
    fieldnames = list(records[0].keys())
    with output_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        for row in records:
            normalized = {
                k: json.dumps(v, sort_keys=True) if isinstance(v, (dict, list)) else v
                for k, v in row.items()
            }
            writer.writerow(normalized)
    return len(records)


def write_dataframe_csv(df: pd.DataFrame, output_path: Path) -> int:
    """Write a pandas DataFrame cleanly to UTF-8 CSV without index."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(output_path, index=False)
    return len(df)


def write_load_test_datasets(
    output_dir: Path,
    skus: list[str],
    warehouse_codes: list[str],
    *,
    sales_rows: int,
    movement_rows: int,
    start_date: date,
    history_days: int,
    rng: np.random.Generator,
    chunk_size: int = 200_000,
) -> dict[str, int]:
    """Stream millions of load-test rows in bounded memory chunks."""
    output_dir.mkdir(parents=True, exist_ok=True)
    sku_arr = np.array(skus, dtype=object)
    wh_arr = np.array(warehouse_codes, dtype=object)
    date_pool = np.array(
        [(start_date + timedelta(days=i)).isoformat() for i in range(history_days)],
        dtype=object,
    )
    status_pool = np.array(["available", "stockout", "unknown"], dtype=object)
    movement_pool = np.array(
        ["receipt", "issue", "adjustment_in", "adjustment_out", "reserve", "release"],
        dtype=object,
    )

    counts: dict[str, int] = {}

    if sales_rows > 0:
        sales_path = output_dir / "sales_history_load.csv"
        written = 0
        with sales_path.open("w", encoding="utf-8", newline="") as handle:
            while written < sales_rows:
                batch = min(chunk_size, sales_rows - written)
                df = pd.DataFrame(
                    {
                        "warehouse_code": wh_arr[rng.integers(0, len(wh_arr), size=batch)],
                        "sku": sku_arr[rng.integers(0, len(sku_arr), size=batch)],
                        "date": date_pool[rng.integers(0, len(date_pool), size=batch)],
                        "quantity_sold": rng.integers(0, 40, size=batch),
                        "availability_status": status_pool[
                            rng.choice([0, 1, 2], size=batch, p=[0.94, 0.04, 0.02])
                        ],
                        "source_reference": "SYNTHETIC_LOAD_TEST",
                    }
                )
                df.to_csv(handle, header=(written == 0), index=False)
                written += batch
        counts["load_sales_rows"] = written

    if movement_rows > 0:
        mov_path = output_dir / "inventory_movements_load.csv"
        written = 0
        with mov_path.open("w", encoding="utf-8", newline="") as handle:
            while written < movement_rows:
                batch = min(chunk_size, movement_rows - written)
                seq = np.arange(written + 1, written + batch + 1)
                df = pd.DataFrame(
                    {
                        "warehouse_code": wh_arr[rng.integers(0, len(wh_arr), size=batch)],
                        "sku": sku_arr[rng.integers(0, len(sku_arr), size=batch)],
                        "movement_type": movement_pool[rng.integers(0, len(movement_pool), size=batch)],
                        "quantity": rng.integers(1, 150, size=batch),
                        "idempotency_key": [f"load-mov-{i}" for i in seq],
                        "occurred_at": date_pool[rng.integers(0, len(date_pool), size=batch)],
                    }
                )
                df.to_csv(handle, header=(written == 0), index=False)
                written += batch
        counts["load_movement_rows"] = written

    return counts


def build_and_write_manifest(
    manifest_path: Path,
    *,
    metadata: dict[str, Any],
    files: list[Path],
) -> dict[str, Any]:
    """Record SHA-256 checksums and byte sizes for all generated dataset artifacts."""
    checksums = {
        path.name: {
            "bytes": path.stat().st_size,
            "sha256": compute_file_sha256(path),
        }
        for path in sorted(files)
        if path.exists()
    }
    manifest = {
        **metadata,
        "is_synthetic": True,
        "files": checksums,
    }
    atomic_write_json(manifest_path, manifest)
    return manifest
