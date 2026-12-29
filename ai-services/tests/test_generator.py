"""Tests for determinism, anti-leakage, distributions, and doc fixtures of datasets.generator."""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from app.common.artifacts import compute_file_sha256
from app.document_ai.validation import validate_document_bytes
from datasets.generator.config import get_config
from datasets.generator.generate import generate_dataset


def test_generator_is_deterministic(tmp_path: Path) -> None:
    cfg_a = get_config(
        "smoke",
        seed=123,
        output_dir=tmp_path / "a" / "syn",
        sample_docs_dir=tmp_path / "a" / "docs",
        evaluation_dir=tmp_path / "a" / "eval",
    )
    cfg_b = get_config(
        "smoke",
        seed=123,
        output_dir=tmp_path / "b" / "syn",
        sample_docs_dir=tmp_path / "b" / "docs",
        evaluation_dir=tmp_path / "b" / "eval",
    )
    man_a = generate_dataset(cfg_a, include_documents=False)
    man_b = generate_dataset(cfg_b, include_documents=False)
    assert man_a["files"] == man_b["files"]
    assert man_a["counts"] == man_b["counts"]


def test_anti_leakage_and_realistic_distributions(tmp_path: Path) -> None:
    cfg = get_config(
        "smoke",
        seed=42,
        output_dir=tmp_path / "syn",
        sample_docs_dir=tmp_path / "docs",
        evaluation_dir=tmp_path / "eval",
    )
    generate_dataset(cfg, include_documents=True)

    # Operational CSVs must NOT contain hidden labels or archetype columns
    sales = pd.read_csv(cfg.output_dir / "sales_history.csv")
    suppliers = pd.read_csv(cfg.output_dir / "suppliers.csv")
    inv_lines = pd.read_csv(cfg.output_dir / "invoice_line_items.csv")
    assert "demand_archetype" not in sales.columns
    assert "true_uncensored_demand" not in sales.columns
    assert "behavior_profile" not in suppliers.columns
    assert "is_anomaly" not in inv_lines.columns
    assert set(sales["availability_status"].unique()).issubset({"available", "stockout", "unknown"})
    assert "stockout" in set(sales["availability_status"].unique())

    # Separate labels directory contains ground truth
    prod_hidden = pd.read_csv(cfg.labels_dir / "product_hidden_params.csv")
    sup_hidden = pd.read_csv(cfg.labels_dir / "supplier_hidden_params.csv")
    anom_labels = pd.read_csv(cfg.labels_dir / "price_anomalies.csv")
    assert len(prod_hidden) == cfg.num_products
    assert "cold_start" in set(sup_hidden["behavior_profile"])
    assert anom_labels["is_anomaly"].sum() > 0 or len(anom_labels) > 0

    # Matching pairs contain both positives and hard negatives
    pm = pd.read_csv(cfg.evaluation_dir / "product_matching_pairs.csv")
    assert len(pm) == cfg.num_matching_pairs
    assert set(pm["is_match"].unique()) == {0, 1}
    assert "hard_negative_model_conflict" in set(pm["pair_type"])

    # Every generated document passes magic-byte verification
    manifest = json.loads((cfg.sample_docs_dir / "manifest.json").read_text(encoding="utf-8"))
    assert len(manifest["documents"]) == cfg.num_sample_documents
    mimes_seen = set()
    for entry in manifest["documents"]:
        fpath = cfg.sample_docs_dir / entry["file_name"]
        raw = fpath.read_bytes()
        validate_document_bytes(raw, entry["mime_type"])
        assert compute_file_sha256(fpath) == entry["sha256"]
        mimes_seen.add(entry["mime_type"])
        gt_path = cfg.docs_gt_dir / entry["gt_file"]
        assert gt_path.exists()

    assert {
        "application/pdf",
        "image/png",
        "image/jpeg",
        "text/csv",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }.issubset(mimes_seen)

    # Duplicate fixture shares exact SHA-256 with original document
    dup_info = json.loads((cfg.evaluation_dir / "duplicate_fixture.json").read_text(encoding="utf-8"))
    orig_entry = next(e for e in manifest["documents"] if e["doc_id"] == dup_info["is_duplicate_of"])
    assert dup_info["sha256"] == orig_entry["sha256"]
