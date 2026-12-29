"""Configuration and scale profiles for the synthetic dataset generator."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Literal

ProfileName = Literal["smoke", "model", "load"]

_REPO_ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True, slots=True)
class GeneratorConfig:
    """All scale, date-window, and output-directory parameters for one generation run."""

    profile: ProfileName
    seed: int = 42
    start_date: date = date(2024, 1, 1)
    history_days: int = 1095  # 36 months (3 full seasonal cycles)
    num_products: int = 250
    num_suppliers: int = 20
    num_warehouses: int = 3
    avg_warehouses_per_sku: float = 2.0
    num_purchase_orders: int = 3400
    num_quotations: int = 420
    num_matching_pairs: int = 1000
    num_sample_documents: int = 64
    late_delivery_grace_days: int = 1
    anomaly_injection_rate: float = 0.035
    hard_negative_price_rate: float = 0.04
    load_test_sales_rows: int = 0
    load_test_movement_rows: int = 0
    output_dir: Path = _REPO_ROOT / "datasets" / "synthetic"
    sample_docs_dir: Path = _REPO_ROOT / "datasets" / "sample_documents"
    evaluation_dir: Path = _REPO_ROOT / "datasets" / "evaluation"
    load_test_dir: Path = _REPO_ROOT / "datasets" / "load_test"

    @property
    def labels_dir(self) -> Path:
        """Separate labels directory so ML training code never leaks ground truth."""
        return self.output_dir / "labels"

    @property
    def docs_gt_dir(self) -> Path:
        return self.evaluation_dir / "documents_gt"


PROFILES: dict[ProfileName, dict[str, object]] = {
    "smoke": {
        "history_days": 120,
        "num_products": 20,
        "num_suppliers": 8,
        "num_warehouses": 3,
        "avg_warehouses_per_sku": 1.5,
        "num_purchase_orders": 140,
        "num_quotations": 25,
        "num_matching_pairs": 80,
        "num_sample_documents": 16,
    },
    "model": {
        "history_days": 1095,
        "num_products": 250,
        "num_suppliers": 20,
        "num_warehouses": 3,
        "avg_warehouses_per_sku": 2.0,
        "num_purchase_orders": 3400,
        "num_quotations": 420,
        "num_matching_pairs": 1000,
        "num_sample_documents": 64,
    },
    "load": {
        "history_days": 1095,
        "num_products": 500,
        "num_suppliers": 40,
        "num_warehouses": 5,
        "avg_warehouses_per_sku": 2.4,
        "num_purchase_orders": 12000,
        "num_quotations": 800,
        "num_matching_pairs": 1000,
        "num_sample_documents": 16,
        "load_test_sales_rows": 2_000_000,
        "load_test_movement_rows": 1_000_000,
    },
}


def get_config(
    profile: ProfileName = "model",
    *,
    seed: int = 42,
    output_dir: Path | None = None,
    sample_docs_dir: Path | None = None,
    evaluation_dir: Path | None = None,
    load_test_dir: Path | None = None,
) -> GeneratorConfig:
    """Build a ``GeneratorConfig`` from a named preset with optional path overrides."""
    if profile not in PROFILES:
        raise ValueError(f"Unknown profile {profile!r}. Choose from {sorted(PROFILES)}")
    overrides: dict[str, object] = dict(PROFILES[profile])
    if output_dir is not None:
        overrides["output_dir"] = Path(output_dir)
    if sample_docs_dir is not None:
        overrides["sample_docs_dir"] = Path(sample_docs_dir)
    if evaluation_dir is not None:
        overrides["evaluation_dir"] = Path(evaluation_dir)
    if load_test_dir is not None:
        overrides["load_test_dir"] = Path(load_test_dir)
    return GeneratorConfig(profile=profile, seed=seed, **overrides)  # type: ignore[arg-type]
