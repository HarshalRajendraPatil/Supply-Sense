"""Orchestrator generating the complete deterministic SupplySense synthetic dataset."""

from __future__ import annotations

import shutil
import tempfile
import time
from pathlib import Path
from typing import Any

import numpy as np
from faker import Faker

from app.common.artifacts import atomic_write_json, compute_file_sha256
from datasets.generator.catalog import generate_catalog
from datasets.generator.config import GeneratorConfig
from datasets.generator.demand import generate_sales_history
from datasets.generator.documents import (
    build_sample_document_specs,
    create_hybrid_pdf,
    degrade_pdf_to_images,
    degrade_pdf_to_scanned_pdf,
    render_csv_document,
    render_digital_pdf,
    render_xlsx_document,
)
from datasets.generator.matching_pairs import generate_matching_pairs
from datasets.generator.procurement import generate_procurement_history
from datasets.generator.suppliers import generate_suppliers_and_offers
from datasets.generator.writers import (
    build_and_write_manifest,
    write_dataframe_csv,
    write_load_test_datasets,
    write_records_csv,
)


def _generate_sample_documents(
    config: GeneratorConfig,
    products: list[dict[str, Any]],
    suppliers: list[dict[str, Any]],
    warehouses: list[dict[str, Any]],
    invoices: list[dict[str, Any]],
    rng: np.random.Generator,
) -> list[dict[str, Any]]:
    """Render diverse PDF/PNG/JPEG/CSV/XLSX documents and separate ground-truth JSONs."""
    config.sample_docs_dir.mkdir(parents=True, exist_ok=True)
    config.docs_gt_dir.mkdir(parents=True, exist_ok=True)

    # Clear prior files inside generated folders so reruns stay clean and deterministic
    for existing in config.sample_docs_dir.iterdir():
        if existing.is_file():
            existing.unlink()
    for existing in config.docs_gt_dir.iterdir():
        if existing.is_file():
            existing.unlink()

    specs = build_sample_document_specs(
        count=config.num_sample_documents,
        products=products,
        suppliers=suppliers,
        warehouses=warehouses,
        invoices=invoices,
        rng=rng,
    )

    index_records: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="ss_docgen_") as tmp_dir:
        tmp = Path(tmp_dir)
        for spec in specs:
            fmt = spec.delivery_format
            base_name = f"{spec.doc_id}_{spec.doc_type}_{spec.layout_variant}"
            skew_applied = 0.0

            if fmt == "csv":
                file_name = f"{base_name}.csv"
                out_path = config.sample_docs_dir / file_name
                page_texts = render_csv_document(spec, out_path)
                mime_type = "text/csv"
                tier = "tabular"
            elif fmt == "xlsx":
                file_name = f"{base_name}.xlsx"
                out_path = config.sample_docs_dir / file_name
                page_texts = render_xlsx_document(spec, out_path)
                mime_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                tier = "tabular"
            else:
                digital_tmp = tmp / f"{base_name}_digital.pdf"
                page_texts = render_digital_pdf(spec, digital_tmp)

                if fmt == "pdf_digital":
                    file_name = f"{base_name}_digital.pdf"
                    out_path = config.sample_docs_dir / file_name
                    shutil.copy2(digital_tmp, out_path)
                    mime_type = "application/pdf"
                    tier = "clean_digital"
                elif fmt == "pdf_scan_mild":
                    file_name = f"{base_name}_scan_mild.pdf"
                    out_path = config.sample_docs_dir / file_name
                    skew_applied = degrade_pdf_to_scanned_pdf(digital_tmp, out_path, "mild", rng)
                    mime_type = "application/pdf"
                    tier = "scan_mild"
                elif fmt == "pdf_scan_heavy":
                    file_name = f"{base_name}_scan_heavy.pdf"
                    out_path = config.sample_docs_dir / file_name
                    skew_applied = degrade_pdf_to_scanned_pdf(digital_tmp, out_path, "heavy", rng)
                    mime_type = "application/pdf"
                    tier = "scan_heavy"
                elif fmt == "pdf_hybrid":
                    file_name = f"{base_name}_hybrid.pdf"
                    out_path = config.sample_docs_dir / file_name
                    skew_applied = create_hybrid_pdf(digital_tmp, out_path, rng)
                    mime_type = "application/pdf"
                    tier = "hybrid_mixed"
                elif fmt == "png_scan":
                    file_name = f"{base_name}_scan.png"
                    out_path = config.sample_docs_dir / file_name
                    skew_applied = degrade_pdf_to_images(digital_tmp, out_path, "PNG", "mild", rng)
                    mime_type = "image/png"
                    tier = "scan_mild"
                    page_texts = page_texts[:1]
                else:  # jpg_scan
                    file_name = f"{base_name}_scan.jpg"
                    out_path = config.sample_docs_dir / file_name
                    skew_applied = degrade_pdf_to_images(digital_tmp, out_path, "JPEG", "heavy", rng)
                    mime_type = "image/jpeg"
                    tier = "scan_heavy"
                    page_texts = page_texts[:1]

            gt = spec.to_ground_truth(
                file_name=file_name,
                mime_type=mime_type,
                tier=tier,
                page_texts=page_texts,
                skew_applied_deg=skew_applied,
            )
            gt_path = config.docs_gt_dir / f"{spec.doc_id}.json"
            atomic_write_json(gt_path, gt)

            index_records.append(
                {
                    "doc_id": spec.doc_id,
                    "file_name": file_name,
                    "gt_file": gt_path.name,
                    "mime_type": mime_type,
                    "doc_type": spec.doc_type,
                    "layout_variant": spec.layout_variant,
                    "delivery_format": fmt,
                    "evaluation_tier": tier,
                    "currency": spec.currency,
                    "page_count": len(page_texts),
                    "file_size_bytes": out_path.stat().st_size,
                    "sha256": compute_file_sha256(out_path),
                    "contains_prompt_injection": spec.contains_prompt_injection,
                    "extra_tags": spec.extra_tags,
                }
            )

    # Also emit one exact duplicate copy of the first digital PDF to test SHA-256 deduplication
    first_pdf = next((r for r in index_records if r["mime_type"] == "application/pdf"), None)
    if first_pdf is not None:
        dup_name = f"DUP_renamed_{first_pdf['file_name']}"
        dup_src = config.sample_docs_dir / first_pdf["file_name"]
        dup_dst = config.sample_docs_dir / dup_name
        shutil.copy2(dup_src, dup_dst)
        dup_gt = {
            "doc_id": "DOC-DUP-0001",
            "file_name": dup_name,
            "is_duplicate_of": first_pdf["doc_id"],
            "sha256": compute_file_sha256(dup_dst),
        }
        atomic_write_json(config.evaluation_dir / "duplicate_fixture.json", dup_gt)

    atomic_write_json(
        config.sample_docs_dir / "manifest.json",
        {
            "is_synthetic": True,
            "document_count": len(index_records),
            "documents": index_records,
        },
    )
    return index_records


def generate_dataset(config: GeneratorConfig, *, include_documents: bool = True) -> dict[str, Any]:
    """Run the complete deterministic synthetic data generation pipeline."""
    t0 = time.perf_counter()
    rng = np.random.default_rng(config.seed)
    fake = Faker()
    Faker.seed(config.seed)

    # 1. Catalog & Warehouses
    catalog = generate_catalog(config.num_products, config.num_warehouses, rng)

    # 2. Suppliers & Multi-supplier Offers
    sup_data = generate_suppliers_and_offers(config.num_suppliers, catalog.products, rng, fake)

    # 3. Sales History (36 months daily for model profile)
    demand = generate_sales_history(
        catalog.products,
        catalog.product_hidden_params,
        catalog.warehouses,
        start_date=config.start_date,
        history_days=config.history_days,
        avg_warehouses_per_sku=config.avg_warehouses_per_sku,
        rng=rng,
    )

    # 4. Procurement Lifecycle + Price Anomalies & Hard Negatives
    proc = generate_procurement_history(
        catalog.products,
        sup_data.suppliers,
        sup_data.supplier_hidden_params,
        sup_data.supplier_products,
        catalog.warehouses,
        demand.sku_warehouse_pairs,
        start_date=config.start_date,
        history_days=config.history_days,
        num_purchase_orders=config.num_purchase_orders,
        num_quotations=config.num_quotations,
        grace_days=config.late_delivery_grace_days,
        anomaly_rate=config.anomaly_injection_rate,
        hard_negative_rate=config.hard_negative_price_rate,
        rng=rng,
    )

    # 5. Labeled Product-Matching Pairs
    matching_pairs = generate_matching_pairs(catalog.products, config.num_matching_pairs, rng)

    # Write training/operational CSVs (NO hidden labels in this directory!)
    out = config.output_dir
    out.mkdir(parents=True, exist_ok=True)
    written_files: list[Path] = []
    counts: dict[str, int] = {}

    csv_specs = [
        ("warehouses.csv", catalog.warehouses),
        ("products.csv", catalog.products),
        ("suppliers.csv", sup_data.suppliers),
        ("supplier_products.csv", sup_data.supplier_products),
        ("inventory_balances.csv", proc.inventory_balances),
        ("purchase_orders.csv", proc.purchase_orders),
        ("po_line_items.csv", proc.po_line_items),
        ("deliveries.csv", proc.deliveries),
        ("invoices.csv", proc.invoices),
        ("invoice_line_items.csv", proc.invoice_line_items),
        ("quotations.csv", proc.quotations),
    ]
    for fname, rows in csv_specs:
        fpath = out / fname
        counts[fname.removesuffix(".csv")] = write_records_csv(rows, fpath)
        written_files.append(fpath)

    sales_path = out / "sales_history.csv"
    counts["sales_history"] = write_dataframe_csv(demand.sales_df, sales_path)
    written_files.append(sales_path)

    # Write SEPARATE labels directory (strict anti-leakage boundary)
    labels = config.labels_dir
    labels.mkdir(parents=True, exist_ok=True)
    label_specs = [
        ("product_hidden_params.csv", catalog.product_hidden_params),
        ("supplier_hidden_params.csv", sup_data.supplier_hidden_params),
        ("price_anomalies.csv", proc.price_anomaly_labels),
        ("delivery_hidden_labels.csv", proc.delivery_hidden_labels),
    ]
    for fname, rows in label_specs:
        fpath = labels / fname
        counts[f"label_{fname.removesuffix('.csv')}"] = write_records_csv(rows, fpath)
    stockout_lbl_path = labels / "stockout_uncensored_demand.csv"
    counts["label_stockout_uncensored_demand"] = write_dataframe_csv(
        demand.stockout_labels_df,
        stockout_lbl_path,
    )

    # Write evaluation fixtures
    config.evaluation_dir.mkdir(parents=True, exist_ok=True)
    pm_path = config.evaluation_dir / "product_matching_pairs.csv"
    counts["product_matching_pairs"] = write_records_csv(matching_pairs, pm_path)

    # 6. Sample Commercial Documents (PDF digital, scan mild/heavy, hybrid, PNG, JPEG, CSV, XLSX)
    sample_docs: list[dict[str, Any]] = []
    if include_documents:
        sample_docs = _generate_sample_documents(
            config,
            catalog.products,
            sup_data.suppliers,
            catalog.warehouses,
            proc.invoices,
            rng,
        )
        counts["sample_documents"] = len(sample_docs)

    # 7. Optional Load-Test Tier
    if config.load_test_sales_rows > 0 or config.load_test_movement_rows > 0:
        load_counts = write_load_test_datasets(
            config.load_test_dir,
            skus=[p["sku"] for p in catalog.products],
            warehouse_codes=[w["warehouse_code"] for w in catalog.warehouses],
            sales_rows=config.load_test_sales_rows,
            movement_rows=config.load_test_movement_rows,
            start_date=config.start_date,
            history_days=config.history_days,
            rng=rng,
        )
        counts.update(load_counts)

    # Compute anomaly breakdown for transparency
    anomaly_true = sum(1 for r in proc.price_anomaly_labels if r["is_anomaly"] == 1)
    hard_negatives = sum(
        1 for r in proc.price_anomaly_labels if str(r["label_type"]).startswith("hard_negative_")
    )
    counts["true_price_anomalies"] = anomaly_true
    counts["hard_negative_price_events"] = hard_negatives

    elapsed_s = round(time.perf_counter() - t0, 2)
    manifest = build_and_write_manifest(
        out / "manifest.json",
        metadata={
            "profile": config.profile,
            "seed": config.seed,
            "start_date": config.start_date.isoformat(),
            "history_days": config.history_days,
            "late_delivery_grace_days": config.late_delivery_grace_days,
            "generation_seconds": elapsed_s,
            "counts": counts,
            "labels_directory": str(config.labels_dir),
            "sample_documents_directory": str(config.sample_docs_dir) if include_documents else None,
            "evaluation_directory": str(config.evaluation_dir),
        },
        files=written_files,
    )
    return manifest
