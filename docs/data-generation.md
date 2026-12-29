# SupplySense Synthetic Data & Sample Document Generator

> **Status:** Implemented (Phase C — Chunk 1, standalone). All generated records are explicitly marked synthetic (`is_synthetic: true` in manifests and `SYNTHETIC_*` source references) and must never be presented as real financial or customer data.

## Purpose

The MERN demo seed ([apps/api/scripts/seed.js](../apps/api/scripts/seed.js)) intentionally creates a small showcase dataset (12 SKUs, 5 suppliers, 72 sales rows, 19 deliveries). Training, backtesting, and evaluating ML/AI models require multi-year seasonality, realistic supplier behavior shifts, stockout censoring, price anomalies **with hard negatives**, labeled product-matching pairs, and varied commercial documents.

The deterministic Python generator lives in [datasets/generator/](../datasets/generator/) and produces reproducible outputs for any integer `--seed`.

## Folder Layout

```text
datasets/
  generator/                  # Seeded Python generator package (tracked)
    config.py                 # Scale profiles: smoke, model, load
    catalog.py                # Warehouses, 250 canonical SKUs, hidden demand archetypes
    suppliers.py              # Suppliers, hidden risk/pricing behaviors, multi-currency offers
    demand.py                 # Vectorized daily sales history + stockout censoring
    procurement.py            # POs, deliveries, invoices, quotations, balances, anomaly labels
    matching_pairs.py         # Labeled product-matching pairs & hard attribute-conflict negatives
    documents/
      templates.py            # Specs for invoice, purchase_order, quotation, delivery_receipt
      pdf_renderer.py         # ReportLab multi-layout digital PDF renderer + exact ground truth
      scan_degrader.py        # PyMuPDF + PIL scan simulator (mild, heavy, hybrid digital+scan)
      tabular_renderer.py     # CSV & multi-sheet XLSX document renderers
    writers.py                # CSV/JSON writers, SHA-256 manifest, chunked load-test writer
    generate.py               # Orchestrator
    __main__.py               # CLI entrypoint
  synthetic/                  # Generated operational CSVs (gitignored)
    labels/                   # Separate ground-truth labels (strict anti-leakage boundary)
  sample_documents/           # Generated PDF/PNG/JPEG/CSV/XLSX samples + manifest (gitignored)
  evaluation/
    product_matching_pairs.csv
    duplicate_fixture.json
    documents_gt/             # Separate per-document ground-truth JSONs (gitignored)
  load_test/                  # Million-row streaming CSVs generated with --profile load (gitignored)
```

## Scale Profiles & CLI Usage

Run from the repository root using the isolated Python 3.12 virtual environment in `ai-services/.venv`:

```bash
# Full ML training & evaluation dataset (default)
ai-services/.venv/bin/python -m datasets.generator --profile model --seed 42

# Fast test fixture
ai-services/.venv/bin/python -m datasets.generator --profile smoke --seed 42

# Multi-million row DB/load-test tier (streaming chunked writer)
ai-services/.venv/bin/python -m datasets.generator --profile load --seed 42

# Skip rendering PDF/image documents when only refreshing tabular data
ai-services/.venv/bin/python -m datasets.generator --profile model --seed 42 --skip-documents
```

## Generated `model` Profile Counts (`seed=42`, ~21.6 s)

| Artifact | Path | Rows / Files | Notes |
|---|---|---:|---|
| Warehouses | `datasets/synthetic/warehouses.csv` | 3 | `MUM-01`, `BLR-01`, `DEL-01` |
| Canonical Products | `datasets/synthetic/products.csv` | 250 | 10 industrial categories, specs, units, INR standard costs in minor units |
| Suppliers | `datasets/synthetic/suppliers.csv` | 20 | Multi-currency (`INR` 70%, `AED` 15%, `USD` 15%), GSTIN/TRN/EIN tax IDs |
| Supplier Offers | `datasets/synthetic/supplier_products.csv` | 584 | 2–3 offers/SKU with pack sizes (`1, 5, 10, 20`), MOQ, lead time, normalized minor-unit prices |
| Inventory Balances | `datasets/synthetic/inventory_balances.csv` | 504 | Covers `out_of_stock`, `critical`, `low`, `healthy`, `overstock` |
| Daily Sales History | `datasets/synthetic/sales_history.csv` | 551,880 | 36 months (1,095 days, 3 full seasonal cycles), `available` / `stockout` / `unknown` |
| Purchase Orders | `datasets/synthetic/purchase_orders.csv` | 3,400 | Includes cancelled & open confirmed POs |
| PO Line Items | `datasets/synthetic/po_line_items.csv` | 7,363 | Pack & normalized minor-unit prices, discounts, taxes |
| Deliveries | `datasets/synthetic/deliveries.csv` | 3,232 | Delay days, grace days (`1`), `on_time`/`late`/`partial`, quality issues |
| Invoices | `datasets/synthetic/invoices.csv` | 3,032 | Multi-currency totals in integer minor units |
| Invoice Line Items | `datasets/synthetic/invoice_line_items.csv` | 6,595 | Clean feature inputs (no anomaly label column!) |
| Quotations | `datasets/synthetic/quotations.csv` | 420 | With `valid_until`, `lead_time_days`, status |
| **Sample Documents** | `datasets/sample_documents/` | **64** (+1 dup) | All 4 doc types, 3 layouts, digital/hybrid/mild/heavy PDF, PNG, JPEG, CSV, XLSX |
| **Matching Pairs** | `datasets/evaluation/product_matching_pairs.csv` | 1,000 | 40% positive paraphrases/pack-aliases, 40% hard model/unit conflicts, 20% unrelated |

### Separate Ground-Truth Labels (Anti-Leakage Boundary)

Per PRD Section 14.5, hidden parameters and injected anomaly labels are written **exclusively** under `datasets/synthetic/labels/`:

| Label File | Rows | Purpose |
|---|---:|---|
| `product_hidden_params.csv` | 250 | Hidden demand archetype (`stable`, `seasonal`, `growing`, `intermittent`), amplitude, phase, growth, zero-prob |
| `supplier_hidden_params.csv` | 20 | Hidden profile (`reliable`, `seasonally_delayed`, `gradually_deteriorating`, `price_volatile`, `cold_start`) |
| `price_anomalies.csv` | 6,595 | **244** true injected anomalies (`spike`/`drop`) + **616** hard negatives (market-wide commodity shifts, spec upgrades, bulk discounts) |
| `delivery_hidden_labels.csv` | 3,232 | Latent late draw + actual late flag for supplier-risk audit |
| `stockout_uncensored_demand.csv` | 11,162 | True uncensored demand on stockout-censored days |

## Sample Commercial Documents Breakdown

All 64 files pass **both** Python's `validate_document_bytes()` and Node's `apps/api/src/utils/fileValidation.js#validateFileMagicBytes()`:

- **Document types (16 each):** `invoice`, `purchase_order`, `quotation`, `delivery_receipt`
- **Visual layouts:** `classic_grid`, `modern_stripe`, `compact_industrial`
- **Evaluation tiers:**
  - `clean_digital`: ReportLab vector PDFs (single-page + multi-page 18–25 line docs)
  - `hybrid_mixed`: 2-page PDFs with digital vector page 1 and scanned noisy/skewed page 2
  - `scan_mild`: Mild skew (`±1.6°`), paper tint, light Gaussian noise, JPEG round-trip (PDF & PNG)
  - `scan_heavy`: Heavy skew (`±2.2°–4.0°`), shadow gradient, stronger noise/blur, JPEG compression (PDF & JPEG)
  - `tabular`: CSV line-item files and 2-sheet XLSX (`LineItems` + `Summary`)
- **Security & dedupe fixtures:**
  - `DOC-0004` (`scan_heavy` delivery receipt): embeds an untrusted prompt-injection string in `Notes & Terms` for PRD §13.3 testing.
  - `DUP_renamed_DOC-0001_*.pdf` + `datasets/evaluation/duplicate_fixture.json`: exact SHA-256 duplicate under a different filename.
- **Monetary consistency:** All minor-unit calculations use `Decimal` with `ROUND_HALF_UP`, matching `packages/utils/src/money.js` (`INR`, `AED`, `USD`, `JPY`).

## Determinism Guarantee

Running `--profile model --seed 42` twice produces identical row counts and SHA-256 digests in `datasets/synthetic/manifest.json` (verified by `ai-services/tests/test_generator.py`).
