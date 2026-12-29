# SupplySense Phase C — AI/ML Pipeline

> **Status:** Chunk 1 (**Synthetic Data + Document OCR & Layout Extraction**) and Chunk 2 (**Structured NLP Entity Extraction + Tenant-Scoped Catalog/Supplier Auto-Fill**) are **fully built, tested, and integrated end-to-end**.

## 1. Architecture Principle

All Phase C modules live under `ai-services/` (isolated Python **3.12** project managed with `uv`, `pyproject.toml`, and `uv.lock`). Per PRD v1.4:
- Python modules never connect directly to MongoDB, Redis, BullMQ, or S3/R2 storage.
- Express/Node remains the sole owner of tenant isolation, RBAC, durable state, and persistence.
- Each model/engine is built, benchmarked standalone, then wrapped in private FastAPI endpoints and called by `apps/worker/src/processors/handlers/` via `apps/api/src/services/aiClient.service.js`.

## 2. Module Layout (`ai-services/`)

```text
ai-services/
  .python-version             # Pinned to 3.12 (compatible with PyMuPDF/ONNX/ML wheels on arm64 & Linux)
  pyproject.toml              # Extras: data, ocr, tesseract, paddle (linux-only), dev
  uv.lock
  app/
    core/                     # AiServiceSettings (SUPPLYSENSE_AI_*), structured JSON/text logging
    common/                   # Decimal ROUND_HALF_UP minor-unit math, normalizers, SHA-256 atomic JSON I/O
    schemas/
      document_ocr.py         # Pydantic v2 contract: DocumentOcrResult, OcrPageResult, LayoutRegion, ExtractedTable, KeyValuePair, SecurityFlag
    document_ai/
      validation.py           # Magic-byte & size checks matching apps/api/src/utils/fileValidation.js
      pipeline.py             # Hybrid DocumentOcrPipeline orchestrator + prompt-injection flagger
      pdf/                    # inspector.py (per-page digital vs scan), text_extractor.py, renderer.py (280 DPI)
      ocr/                    # OcrBackend ABC + RapidOCR (PP-OCRv4 ONNX), PaddleOCR, Tesseract + OpenCV preprocess.py
      layout/                 # reading_order.py, regions.py, table_extractor.py, kv_extractor.py
      tabular/                # reader.py (native CSV & multi-sheet XLSX)
      evaluation/             # metrics.py, runner.py (CLI + ablation), html_report.py (safe DOM inspector)
  eval_reports/
    ocr_benchmark.json        # Machine-readable benchmark output (64 docs)
    ocr_benchmark.md          # Markdown summary & ablation table
    ocr_inspector.html        # Interactive visual overlay inspector (Light/Dark, safe DOM rendering)
  tests/                      # pytest suites (17 tests)
```

## 3. Document OCR & Layout Extraction Design

### Per-Page Hybrid Routing
`DocumentOcrPipeline` inspects **every page individually** rather than trusting the file extension alone:
- **Digital PDF pages** (`>= 40` non-whitespace embedded characters, not a low-text scan overlay) → `PyMuPDF` vector word/font extraction (`~84 ms` p50) + `find_tables()`.
- **Scanned PDF pages & PNG/JPEG images** → OpenCV preprocessing → pluggable OCR backend → geometry-based column clustering table reconstruction.
- **Mixed ("hybrid") PDFs** → Page 1 routes through `pymupdf_text`, Page 2+ routes through `ocr`, merged seamlessly into a single `DocumentOcrResult`.
- **CSV & XLSX** → native `csv` / `openpyxl` (`read_only=True, data_only=True`) normalized into the identical schema (`tables`, `lines`, `key_value_pairs`).

### Pluggable OCR Backend Strategy
| Engine | Status | Notes |
|---|---|---|
| `PaddleOcrBackend` (`paddleocr`) | Optional (`--extra paddle`, Linux only) | PRD primary engine for pinned Linux/Docker containers (`paddleocr<3` + `paddlepaddle<3` incompatible with macOS arm64 Python 3.12 wheels). |
| `RapidOcrBackend` (`rapidocr-onnxruntime`) | **Default active** (`--extra ocr`) | Runs PaddleOCR's **PP-OCRv4** detection/recognition models via ONNX Runtime on macOS Apple Silicon & CPU containers. Auto-loads **`en_PP-OCRv4_rec_infer.onnx` + `en_dict.txt`** when installed in `ai-services/.models/rapidocr/` (reported as `rapidocr_en_ppocrv4_onnx`) to preserve clean Latin word spacing; falls back gracefully to bundled `ch_PP-OCRv4_rec_infer.onnx` otherwise. |
| `TesseractOcrBackend` (`pytesseract`) | Optional (`--extra tesseract`) | Lightweight fallback when system `tesseract` binary is installed. |

`create_ocr_backend("auto")` picks `paddleocr` → `rapidocr` → `tesseract` and reports `engine_used` honestly on every page.

### Image Preprocessing (`ocr/preprocess.py`)
1. EXIF orientation correction (`exif_transpose`) for phone-captured images.
2. Conservative upscale (`min_long_side=1800`) / downscale cap (`max_long_side=3200`).
3. **Horizontal projection-profile deskew** (coarse `0.5°` + fine `0.1°` search, clamped to `±12°`, border-median paper fill) — avoids `minAreaRect` failures on ruled invoice grids.
4. Luminance-only CLAHE local contrast normalization for uneven lighting/shadow gradients.
5. Light bilateral denoising preserving character strokes on high-frequency scan noise.

### Layout Regions & Security
- Lines are clustered via adaptive vertical-overlap tolerance and sorted top-to-bottom, left-to-right.
- Stateful section classifier labels `header`, `parties`, `metadata`, `table`, `totals`, and `notes_footer` (correctly keeps multi-line party blocks in `parties`, `Tax:` inside `totals`, and wrapped terms inside `notes_footer`).
- Raw `Key: Value` pairs are extracted from non-table regions (`key_value_pairs`) — ready for Chunk 2 (Structured NLP Entity Extraction) to normalize into typed invoice/PO/quotation/delivery fields.
- Every result carries `untrusted_content: true`. Instruction-like strings (e.g., `"IGNORE PREVIOUS INSTRUCTIONS"`, `"without human review"`, tolerating collapsed OCR spaces) emit non-blocking `SecurityFlag` warnings **without mutating extracted text** (PRD §13.3).

## 4. Measured Benchmark Results (64 Synthetic Multi-Layout Documents)

Generated with `datasets.generator --profile model --seed 42` and scored by:

```bash
ai-services/.venv/bin/python -m app.document_ai.evaluation.runner --ablation
```

| Tier | Docs | Token F1 | CER (raw) | CER (no-space) | Critical Recall | Table Row Recall | Table SKU Recall | KV Recall | Skew Err (deg) | p50 ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `clean_digital` | 22 | 100.0% | 0.0% | 0.0% | **100.0%** | **100.0%** | **100.0%** | **100.0%** | — | 84 |
| `hybrid_mixed` | 5 | 88.8% | 2.1% | 0.1% | **100.0%** | **100.0%** | **100.0%** | **100.0%** | 0.02° | 3,965 |
| `scan_mild` | 16 | 61.5% | 6.6% | 0.2% | **100.0%** | **100.0%** | **100.0%** | **100.0%** | 0.02° | 3,928 |
| `scan_heavy` | 11 | 77.6% | 4.8% | 0.1% | **100.0%** | **100.0%** | **100.0%** | **100.0%** | 0.03° | 3,481 |
| `tabular` | 10 | 100.0% | 0.0% | 0.0% | **100.0%** | **100.0%** | **100.0%** | **100.0%** | — | 1 |
| **Overall** | **64** | **85.7%** | **2.65%** | **0.07%** | **100.0%** | **100.0%** | **100.0%** | **100.0%** | **0.02°–0.03°** | **2,597** |

- **Prompt-Injection Flag Recall:** `1.0` (100% — detected cleanly even on a noisy `-2.4°`-tilted `scan_heavy` PDF).
- **By document type:** All 4 types (`invoice`, `purchase_order`, `quotation`, `delivery_receipt`, 16 each) hit **100.0%** Critical Value Recall, Table Row Recall, Table SKU Recall, and KV Key Recall.

### Preprocessing Ablation (Skewed/Noisy Scans)
| Tier | Mode | Token F1 | CER (raw) | Critical Recall |
|---|---|---:|---:|---:|
| `scan_heavy` | `preprocessing_off` | 62.9% | 32.9% | 100.0% |
| `scan_heavy` | `preprocessing_on` | **79.7%** | **4.7%** | 100.0% |
| `scan_mild` | `preprocessing_off` | 57.1% | 8.2% | 100.0% |
| `scan_mild` | `preprocessing_on` | **61.8%** | **6.6%** | 100.0% |

Preprocessing delivers a **7× reduction in raw CER** (`32.9% → 4.7%`) and **+16.8 pts Token F1** on heavily skewed/noisy scans.

## 5. Known Limitations (Honest Notes)
1. **Latin space merging fallback:** When `ai-services/.models/rapidocr/en_PP-OCRv4_rec_infer.onnx` + `en_dict.txt` are installed (active in local dev, reported as `rapidocr_en_ppocrv4_onnx`), scanned English text preserves clean word spaces (`"Enclosure Cooling Fan 120mm 24V"`). If those optional model files are absent, RapidOCR falls back to bundled `ch_PP-OCRv4_rec_infer.onnx`, which can merge spaces on Latin text.
2. **Real-world scans:** Synthetic degradations test skew, blur, shadow gradients, noise, and JPEG artifacts, but not handwriting, crumpled pages, stamps overlapping digits, or Arabic/English bilingual tables yet.
3. **Upside-down scans without EXIF:** `enable_cls=False` is tuned for upright/moderately-skewed (`±12°`) documents; enable `enable_cls=True` if supporting arbitrary 90°/180° phone uploads without EXIF tags.
4. **Semantic synonym matching (Chunk 3):** Product matching uses deterministic SKU/alias + token/bigram fuzzy scoring plus clickable **"Did you mean?"** candidate pills. Synonyms with zero shared tokens (e.g. `"PVC Insulation Roll"` ↔ `"Electrical Tape"`) require **Chunk 3 (`all-MiniLM-L6-v2` embeddings)**.

## 6. Commands & Verification

```bash
# Install isolated Python 3.12 environment
uv sync --directory ai-services --extra data --extra ocr --extra dev

# Generate full synthetic dataset + 64 sample documents
ai-services/.venv/bin/python -m datasets.generator --profile model --seed 42

# Run OCR benchmark + ablation + generate HTML inspector
ai-services/.venv/bin/python -m app.document_ai.evaluation.runner --ablation

# Python lint & tests
ai-services/.venv/bin/ruff check --config ai-services/pyproject.toml ai-services/app ai-services/tests datasets/generator
ai-services/.venv/bin/pytest -c ai-services/pyproject.toml ai-services/tests

# Playwright live visual/DOM verification + Node magic-byte parity check (64/64 docs)
node e2e/ocr-inspector.mjs

# Run private FastAPI OCR service (Terminal 1)
cd ai-services && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001

# Run full SupplySense app: API (:4000), Web (:5173), Worker (Terminal 2)
npm run dev:all

# Live end-to-end Playwright suite (S3 -> BullMQ -> FastAPI OCR -> MongoDB -> SSE -> React UI)
node e2e/document-ocr-e2e.mjs
```

## 7. Private FastAPI Service & Node Integration (Chunk 1 Connected)

### FastAPI Endpoints (`ai-services/app/main.py`)
- `GET /health` — liveness check.
- `GET /ready` — readiness check (returns `ocr_engine` and `auth_enabled`).
- `POST /api/v1/document-ai/ocr` — pure Chunk 1 multipart upload (`file`, optional `declared_mime`), returns `DocumentOcrResult`.
- `POST /api/v1/document-ai/extract` — pure Chunk 2 JSON endpoint (`{ ocr, document_type }`), re-runs structured NLP extraction with zero re-OCR.
- `POST /api/v1/document-ai/ocr-and-extract` — combined single-call endpoint for Node BullMQ workers returning `{ ocr, entities }`.

### Environment Variables
- **Python (`ai-services/.env`):** `SUPPLYSENSE_AI_SERVICE_HOST=127.0.0.1`, `SUPPLYSENSE_AI_SERVICE_PORT=8001`, `SUPPLYSENSE_AI_SERVICE_TOKEN=<secret>`, `SUPPLYSENSE_AI_REQUIRE_SERVICE_TOKEN=true`, `SUPPLYSENSE_AI_WARMUP_ON_STARTUP=true`.
- **Node (`.env` & `apps/api/.env`):** `AI_SERVICE_URL=http://127.0.0.1:8001`, `AI_OCR_ENABLED=true`, `AI_OCR_TIMEOUT_MS=60000`, `AI_SERVICE_TOKEN=<same secret>`.

### Node / MERN Wiring
- **Contract:** `packages/contracts/src/schemas/documents.js` exports `documentOcrResultSchema` (camelCase mirror of Python Pydantic schema).
- **Persistence:** `apps/api/src/database/models/document.model.js` stores compact `doc.ocr` separately from `doc.extraction` (raw word-level `tokens` and `cells` stripped before persistence).
- **Client:** `apps/api/src/services/aiClient.service.js` (`createAiClient` / `buildAiClientFromEnv`) adds `X-Service-Token`, `X-Correlation-Id`, 1 transient retry (`502/503/504`/network), 3-failure / 30s circuit breaker, explicit `snake_case → camelCase` mapping, and Zod validation.
- **Worker:** `apps/worker/src/processors/handlers/document.processor.js` streams stored bytes (Local or S3/R2), calls FastAPI OCR, persists `doc.ocr`, raises warning notifications on `securityFlags` or duplicate hashes, and gracefully falls back to `awaiting_review` (`ocr.status: 'unavailable'`) if Python is unreachable.
- **UI:** `apps/web/src/features/documents/OcrResultsPanel.jsx` inside `DocumentReviewModal.jsx` renders authenticated PNG/JPEG overlays, PDF/XLSX wireframes, tables, KV pairs, raw text, and safe-DOM security banners; `DocumentsPage.jsx` subscribes to `/api/v1/jobs/stream` (SSE) for live updates.

### Live Integration Verification Results
- `ai-services` FastAPI tests: **5/5 passed** (`ruff check` clean).
- `@supplysense/worker` unit tests: **9/9 passed** (incl. OCR success, token stripping, security warnings, circuit breaker/fallback, Zod rejection).
- `@supplysense/web` Vitest suite: **19/19 passed** (`vite build` & `npm run lint` clean).
- Live E2E (`e2e/document-ocr-e2e.mjs` against real S3/R2, MongoDB Atlas, Redis Cloud, BullMQ, FastAPI RapidOCR, and Vite): processed digital PDF (**99%**), heavy scan PDF w/ **2 prompt-injection Security Flags** (**97%**, skew `2.40°`), PNG scan (**97%**, skew `1.30°`), JPEG scan (**97%**, skew `2.60°`), hybrid mixed PDF (**98%**, p1 `pymupdf` / p2 `rapidocr`), multi-sheet XLSX (**100%**, `19 ms`), renamed duplicate SHA-256 PDF (`Duplicate Hash` badge), and rejected spoofed `.exe`-as-`.pdf` (`Failed`, `INVALID_FILE_SIGNATURE`). Screenshots saved in `e2e/artifacts/live-ocr/`.

## 8. Chunk 2 — Structured NLP Entity Extraction & Smart Form Auto-Fill

### Two-Stage Design (Zero DB Access in Python)
1. **Stage 1 — Stateless Python Extractor (`ai-services/app/document_ai/extraction/`):**
   - `parsers.py`: OCR-resilient parsers handling PP-OCRv4 space-merged tokens (`INR82,948.40`, `Net15`, `QTN-2024-S0007(continued)`, `53 pack`), ISO dates, units, tax IDs/GSTINs, supplier codes, and `Decimal` `ROUND_HALF_UP` minor-unit math.
   - `table_parser.py`: semantic column mapping supporting merged headers (`Line SKU`, `Qty Unit`, `Tax%`), skipping `Summary` (`Field | Value`) sheets during line extraction while harvesting them as header KV pairs.
   - `extractor.py`: maps KV pairs, raw-text fallbacks, and 2-column left-side `SUPPLIER` layout headers (using horizontal token gap detection); runs arithmetic cross-checks (`validation_issues`) and outputs `DocumentEntityExtraction` with per-field confidence and `needs_review`.
2. **Stage 2 — Tenant-Scoped Catalog Resolution (`apps/api/src/services/documentEntityResolver.service.js`):**
   - **Supplier resolution:** exact `taxId`/GSTIN (`0.99`) → exact `code` (`0.97`) → homoglyph-folded `code` (`0.88`) → exact normalized `name` (`0.95`) → fuzzy token/Jaccard/Dice name (`>= 0.68`) → raw-text scan fallback (excludes `buyerTaxId`).
   - **Product resolution (per line):** exact `sku` (`0.98`) → homoglyph-folded `sku` (`0.90`) → SKU embedded inside description (`0.94`) → `SupplierProduct.supplierProductCode` (`0.95`) → exact canonical/alias name (`0.92`/`0.90`) → fuzzy token/Dice description similarity (`>= 0.50`). **Always preserves the document's extracted `unitPriceMinor`** (never overwrites with `standardCostMinor`) so downstream price-anomaly detection sees true billed prices.
   - **PO & Warehouse resolution:** links `poReference` strictly when the PO belongs to the matched supplier (never auto-links a cross-supplier PO).
   - **Non-destructive human override:** Worker never overwrites `doc.extraction` when `source === 'manual'`. Reviewers can explicitly click **Auto-Fill from OCR / Re-run Auto-Fill** (`POST /api/v1/documents/:id/extraction/auto-fill`, powered by stored `doc.ocr` with zero re-OCR).

### Chunk 2 Verification Results
- `ai-services` tests: `ruff check` clean, `pytest test_document_extraction.py test_api_document_ai.py` **9/9 passed**.
- `@supplysense/worker` unit tests: **11/11 passed** (incl. tiered supplier/SKU/supplier-SKU/exact-name/fuzzy-desc resolution, cross-supplier PO guard, price preservation, and manual-edit preservation).
- `@supplysense/web`: `npm run lint` clean, `npm run build` clean, **19/19 Vitest passed**.
- Live Playwright E2E (`e2e/document-autofill-e2e.mjs`): **29/29 checks passed** (digital PDF `INV-DEMO-2026-8801` w/ exact SKU + description-only + fuzzy match + live PO diff, tilted scanned PNG `INV-DEMO-2026-8802` in Dark Mode, multi-sheet XLSX PO `PO-DEMO-2026-9901`, manual override persistence + one-click reset from stored OCR, unmatched supplier/SKU hints on `DOC-0005.png`, mobile `390×844`). Screenshots saved in `e2e/artifacts/autofill/`.

### Gap Fixes & Full 4-Type Live Approvals (`e2e/document-full-flows-e2e.mjs`)
- **Inline Quick-Add Supplier & Product (`apps/web/src/features/documents/QuickCreateCards.jsx`):** RBAC-gated (`SUPPLIERS_WRITE` / `PRODUCTS_WRITE`) non-nested inline cards pre-filled from extracted document values; auto-select/auto-link newly created records right inside `DocumentReviewModal`.
- **Clickable "Did you mean?" candidate pills:** `documentEntityResolver.service.js` returns top-3 borderline candidates for both suppliers (`>= 0.25`) and products (`>= 0.28`), persisted on `supplierMatch.candidates` and `lineItems[].candidates`.
- **Delivery Receipt Challan / Reference # & PO Diagnostics:** dedicated `Challan / Reference #` input preserved into Delivery notes on approval; `poMatch` surfaces exact non-blocking reasons (`not_found`, `supplier_mismatch`, `ineligible_status`).
- **English PP-OCRv4 Recognition Model (`rapidocr_en_ppocrv4_onnx`):** downloaded to gitignored `ai-services/.models/rapidocr/` (`en_PP-OCRv4_rec_infer.onnx` + `en_dict.txt`) with automatic fallback to bundled `ch_PP-OCRv4_rec_infer.onnx`; restored clean Latin spacing (`"Enclosure Cooling Fan 120mm 24V"`). Added trailing-label stripping in `clean_doc_number()` (`"DR-2024-S0004 Delivery Date2024-01-12"` → `"DR-2024-S0004"`).
- **Verified Live Results:** Python `ruff` clean + **`pytest` 26/26 passed**; worker **11/11 passed**; web `lint`/`build` + **19/19 Vitest passed**; `e2e/document-full-flows-e2e.mjs` **24/24 passed** covering English OCR spacing, hybrid **Quotation** approval (`QTN-E2E-05330` → `Procurement → Quotations`), scanned **Delivery Receipt** approval (`DC-E2E-05330` linked to confirmed `PO-E2E-05330` → `Procurement → Deliveries`), brand-new **Supplier + SKU Invoice** inline creation & approval (`INV-NEW-05330` → `Procurement → Invoices`), and mobile dark mode. Screenshots saved in `e2e/artifacts/gap-fixes/`.
