# SupplySense Phase C — AI/ML Pipeline

> **Status:** Chunk 1 (**Synthetic Data + Document OCR & Layout Extraction**), Chunk 2 (**Structured NLP Entity Extraction + Tenant-Scoped Catalog/Supplier Auto-Fill**), and Chunk 3 (**Hybrid Semantic Product Matching with `all-MiniLM-L6-v2` + Sibling Cleanup & Active-Learning Reranker + Closed OCR/NLP Loop**) are **fully built, audited, hardened, tested, and integrated end-to-end**.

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
  tests/                      # pytest suites (35 tests)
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


---

## Chunk 3: Hybrid Semantic Product Matching (`all-MiniLM-L6-v2`) — Completed & Live Verified

### Architecture & Responsibility Split

- **Python (`ai-services/app/product_matching/`, stateless & tenant-agnostic):**
  - `text_builder.py` — Strips bracketed pack tags (`[Pk/10]`, `(Box/100)`), extracts `pack_quantity`, expands procurement shorthand (`16CH` → `16 channel`, `blk` → `black`, `SS304`, `HD`, `pcs`/`nos`), computes blended token Jaccard + containment + Dice bigram similarity, and builds deterministic text representations for catalog SKUs and incoming queries.
  - `attributes.py` — Extracts explicit and **embedded** industrial model codes (`VO-ELC500STD`, `6205-2RS`, `PO-ELC737A`), normalizes unit aliases (`pieces`/`nos` ↔ `pcs`, `ltr`/`liter` ↔ `litre`), extracts critical numeric specs (`voltage`, `current`, `ip_rating`, `pipe_size`, `ply`, `channels`, `thread_m`, `dimension_mm`), and detects hard conflicts (`model_conflict`, `unit_conflict`, `numeric_spec_conflicts`) plus informational `brand_conflict` and `pack_quantity_detected`.
  - `embedder.py` — Thread-safe lazy singleton around `sentence-transformers/all-MiniLM-L6-v2` (384-dim L2-normalized vectors, bounded SHA-256 LRU cache, `EmbedderUnavailableError` graceful failure path).
  - `scoring.py` — Calibrated composite scorer (`0.58 * semantic + 0.42 * token + attribute_delta`, thresholds `high_confidence >= 0.78`, `possible_match >= 0.52`, `uncertain >= 0.34`). **Hard conflict veto** caps `composite_score <= 0.44` and classifies as `uncertain` (or `no_match`) so high-similarity mismatches (`230V` vs `24V`, `pcs` vs `roll`, conflicting model codes) never auto-link silently.
  - `matcher.py` — `HybridProductMatcher` computes cosine similarity via fast dot product (`q_unit @ c_unit.T`), reuses precomputed catalog embeddings sent from MongoDB, optionally returns `missing_embeddings` for lazy backfill, and falls back to `token_and_attributes_fallback` whenever weights cannot be loaded.
  - `api/v1/product_matching.py` — Private token-authenticated endpoints:
    - `POST /api/v1/product-matching/embed` — Batch-encode up to 512 texts.
    - `POST /api/v1/product-matching/match` — Batch-match up to 200 queries against up to 5,000 tenant catalog items.
  - `evaluation/runner.py` — Benchmarks Token Jaccard vs Pure MiniLM Cosine vs Hybrid + Attribute Veto on 1,000 balanced pairs (`400 dev / 600 held-out test`) plus 250-SKU full-catalog Top-1/Top-3 retrieval. Reports written to `ai-services/eval_reports/product_matching_benchmark.{json,md}`.

- **Node API, Worker & MongoDB (owns tenancy, persistence, RBAC, and approvals):**
  - `packages/contracts/src/schemas/products.js` — Extended `matchProductQuerySchema` (`sku`, `packQuantity`, `minScore`) plus Zod contracts for `/embed` and `/match` responses (`productMatchEmbedResponseSchema`, `productMatchBatchResponseSchema`).
  - `Product` model (`apps/api/src/database/models/product.model.js`) — Added `embeddingModel` and `embeddingUpdatedAt` alongside existing hidden `embedding: [Number]` (`select: false`).
  - `ProductMatchCandidate` model (`apps/api/src/database/models/productMatchCandidate.model.js`) — Added `compositeScore`, `matchingEngine`, and `reasoning`.
  - `Document` model (`apps/api/src/database/models/document.model.js`) — Added `semanticSimilarity` and `conflictReason` on `extraction.lineItems`.
  - `apps/api/src/services/aiClient.service.js` — Added `isMatchingEnabled()`, `embedTexts()`, and `matchProducts()` with explicit `snake_case → camelCase` normalization, Zod validation, retry, and circuit breaker.
  - `apps/api/src/services/productMatching.service.js` — Reusable service providing `syncProductEmbedding`, `backfillOrgEmbeddings`, `getOrgEmbeddingStats`, `matchQueriesHybrid`, and `matchQueriesDeterministicFallback` (preserving conflict vetoes even offline).
  - `apps/api/src/modules/products/products.routes.js` & `products.service.js` — Upgraded `POST /api/v1/products/match`, added `embeddingStats` + `aiMatchingConfigured` to `GET /match/candidates`, added `POST /api/v1/products/embeddings/backfill` (`{ sync, force }`, supporting instant inline sync or BullMQ `QUEUES.PRODUCT_MATCHING` dispatch), and non-blocking embedding sync on `POST /products` & `PATCH /products/:id`.
  - `apps/worker/src/processors/handlers/productMatching.processor.js` — Replaced `aiPending.productMatching` stub; executes `embedding_backfill` and `batch_match` jobs end-to-end.
  - `apps/api/src/services/documentEntityResolver.service.js` — Runs Chunk 3 hybrid semantic matching + **hard-conflict guard across ALL non-SKU line items** (even when deterministic fuzzy overlap exceeds `0.78`, so `230V` vs `24V` is always blocked, unlinked, and flagged `semantic_conflict` with `"Did you mean?"` pills instead of silently auto-linking!).
  - `apps/api/src/routes/v1.js` — Reports `aiMatching: "configured"` and `phase: "phase_c_chunk3_matching_ready"` on `GET /api/v1/health`.

- **React UI (`apps/web`):**
  - `ProductsPage.jsx` — Match Candidates tab shows engine badge (`all-MiniLM-L6-v2 Hybrid` / `Deterministic Fallback`), embedding coverage (`X/Y SKUs (Z%)`), **`Sync Embeddings`** button, 7 non-overlapping responsive columns (`Supplier Description`, `Candidate SKU`, `Sem / Tok`, `Score / Tier`, `Attributes` + evidence chips, `Decision`, `Review`), and inline **`Correct`** SKU picker (`decision: 'corrected'`).
  - `MatchDescriptionModal.jsx` — Added optional `Unit`, `Vendor SKU`, and `Pack Qty` inputs with engine toast feedback.
  - `LineItemsEditor.jsx` — Added `Semantic match` badge (`semantic_minilm`) and danger `Spec conflict` badge (`semantic_conflict`) displaying `row.conflictReason`.
  - `index.css` — Fixed `.ss-table tbody th[scope="row"]` to `white-space: normal;` so wrapped text in column 1 never bleeds into column 2 across any `DataTable`.

### Environment Variables

| Service | Variable | Purpose |
|---|---|---|
| API & Worker | `AI_MATCHING_ENABLED` | Enables `all-MiniLM-L6-v2` matching calls (`true`/`false`; defaults to `AI_OCR_ENABLED` when unset). |
| API & Worker | `AI_MATCHING_TIMEOUT_MS` | Timeout for `/embed` and `/match` requests (default `30000`). |
| FastAPI (`ai-services/.env`) | `SUPPLYSENSE_AI_MATCHING_MODEL_NAME` | Defaults to `sentence-transformers/all-MiniLM-L6-v2`. |
| FastAPI (`ai-services/.env`) | `SUPPLYSENSE_AI_MATCHING_DEVICE` | Defaults to `cpu`. |
| FastAPI (`ai-services/.env`) | `SUPPLYSENSE_AI_MATCHING_CACHE_SIZE` | Bounded LRU text-embedding cache size (default `2048`). |
| FastAPI (`ai-services/.env`) | `SUPPLYSENSE_AI_MATCHING_WARMUP_ON_STARTUP` | Preloads & warms model weights at FastAPI startup (`true` recommended locally). |

> **First-time model download note:** On networks where HuggingFace Xet CAS stalls, run `HF_HUB_DISABLE_XET=1` once while downloading `sentence-transformers/all-MiniLM-L6-v2` (~90.9 MB) into `~/.cache/huggingface/hub/`. Subsequent startups load from local cache.

### Benchmark Results (`ai-services/eval_reports/product_matching_benchmark.md`)

Evaluated on `datasets/evaluation/product_matching_pairs.csv` (1,000 balanced pairs: `400 dev / 600 held-out test`) + 250-SKU catalog retrieval (`datasets/synthetic/products.csv`):

| Model | Accuracy | Precision | Recall | F1 | ROC-AUC | PR-AUC |
|---|---:|---:|---:|---:|---:|---:|
| `baseline_token_jaccard` | 90.3% | 84.7% | 92.5% | **88.4%** | 0.9608 | 0.9410 |
| `baseline_minilm_cosine_only` | 79.7% | 66.3% | 100.0% | **79.7%** | 0.8732 | 0.7401 |
| `hybrid_minilm_and_attributes` | 100.0% | 100.0% | 100.0% | **100.0%** | 1.0000 | 1.0000 |
| `hybrid_tuned_with_conflict_veto` | 100.0% | 100.0% | 100.0% | **100.0%** | 1.0000 | 1.0000 |

- **Hard-Negative Model Conflict Accuracy:** Jaccard `66.7%`, MiniLM Cosine-Only **`0.0%`**, Hybrid + Attribute Veto **`100.0%`**.
- **Hard-Negative Conflict Veto Recall:** **`100.0%`**.
- **250-SKU Catalog Retrieval:** Top-1 **`100.0%`**, Top-3 **`100.0%`** (`64.06 ms`/query CPU average).
- *Calibration caveat:* Because the benchmark pairs are synthetic, 100% represents an upper bound on clean/templated aliases; real noisy supplier catalogs will score lower and should be monitored & recalibrated using human **Confirm / Reject / Correct** feedback stored in `productMatchCandidates`.

### Verified Live Test Results

- Python `ruff check` clean + `pytest ai-services/tests` (**31/31 passed**, including 5 new product matching unit/API tests).
- Worker unit tests `npm run test:worker` (**13/13 passed**, including `productMatching` processor & high-overlap `230V vs 24V` conflict override).
- Web `npm run lint`, `npm run build`, and Vitest (**19/19 passed**).
- Live Playwright E2E `e2e/product-matching-e2e.mjs` (**18/18 passed**, zero page errors, zero HTTP 5xx): verified `Sync Embeddings` (`13/13` = `100%`), paraphrase matching, `[Pk/10]` pack alias detection, voltage/unit/model conflict vetoes, `Confirm` / `Reject` / inline `Correct` decisions, live Document Upload → `Semantic match` + `Spec conflict` blocked auto-link, Light/Dark modes, and Mobile `390×844` layout. Screenshots saved in `e2e/artifacts/product-matching/`.

---

## Chunk 3 Enhancement: Sibling Row Auto-Cleanup, Active-Learning Retraining & Closed OCR/NLP Loop

### What Was Added

1. **Atomic Sibling Row Cleanup & Double-Review Guard (`products.service.js`, `productMatchingFeedback.service.js`):**
   - Added `normalizedDescription` (indexed `{ organizationId: 1, normalizedDescription: 1, decisionStatus: 1 }`) on `ProductMatchCandidate`.
   - `decideMatchCandidate()` runs inside a MongoDB transaction:
     - Rejects re-reviewing any already-decided row with HTTP `409 MATCH_ALREADY_DECIDED`.
     - Requires `candidateProductId` when `decision === 'corrected'`.
     - Marks the selected row as `confirmed` / `corrected` / `rejected`.
     - Deletes **all other `pending` sibling candidate rows** for the same organization and normalized description (plus legacy exact `sourceDescription` fallback). Returns `removedSiblings` so the UI toast confirms the cleanup count.

2. **Persistent Tenant-Scoped Feedback Memory (`productMatchFeedback.model.js`, `productMatchModelState.model.js`):**
   - `ProductMatchFeedback` stores unique `(organizationId, normalizedDescription, productId)` training labels (`1` for `confirmed`, `corrected`, `document_approved`; `0` for `rejected`, `rejected_by_correction`) along with the exact 10-feature numeric vector snapshot captured at review time.
   - `ProductMatchModelState` stores each org's calibrated `LogisticRegression` weights (~31 floats: `coef`, `intercept`, `scalerMean`, `scalerScale`, `featureNames`, `version`, `metrics`) so Python stays **100% stateless and tenant-isolated**.

3. **Stateless Supervised Reranker Training (`ai-services/app/product_matching/trainer.py`, `POST /api/v1/product-matching/train`, `POST /api/v1/products/match/retrain`):**
   - Fits a weighted `StandardScaler + LogisticRegression` reranker over 10 features (`semantic_similarity`, `token_similarity`, `attribute_score`, `sku_match`, `model_match`, `model_conflict`, `brand_match`, `unit_match`, `unit_conflict`, `numeric_spec_conflict_count`).
   - Caches the baseline synthetic 1,000-pair prior matrix in memory after first encode; weights human review decisions (`4.0×`) and approved document mappings (`2.5×`) higher than the synthetic prior (`1.0×`).
   - Auto-retrains right after every `Confirm` / `Correct` / `Reject` decision and asynchronously after document approvals; also exposes an explicit **`Retrain Model`** button in **Products → Match Candidates**.
   - **Safety invariant preserved:** Even when the trained reranker outputs high probability (e.g. `ML 86%`), hard conflicts (`model_conflict`, `unit_conflict`, `numeric_spec_conflicts`) remain capped at `composite_score <= 0.44` (`uncertain`) and never auto-link.

4. **Verified OCR + NLP Extraction Integration (`documentEntityResolver.service.js`, `documents.service.js`, `document.processor.js`):**
   - **Confirmed/Corrected aliases** immediately auto-link matching OCR/NLP line items with **`Learned match · 96%`** (`matchMethod: 'learned_feedback'`), still guarded by hard conflict vetoes.
   - **Rejected `(desc, productId)` pairs** are suppressed (`feedback_rejected`, never auto-linked).
   - **Trained per-org reranker weights** are passed into `matchQueriesHybrid` during both async upload processing (`document.processor.js`) and manual **`Re-run Auto-Fill`** (`documents.service.js`).
   - **Unmatched / conflict OCR line items** are automatically upserted into `ProductMatchCandidate` (`sourceDocumentId` populated, shown with **`From Doc`** badge in **Products → Match Candidates**).
   - **Document approvals** (Invoice, PO, Quotation, Delivery Receipt) silently write confirmed `(description -> productId)` labels (`document_approved`) to `ProductMatchFeedback` and queue a non-blocking retrain.

### Verified Live Test Results

- Python `ruff check` clean · `pytest ai-services/tests/test_product_matching.py` **6/6 passed** (including stateless reranker training, CV metrics, conflict-veto cap, and `/train` token auth).
- Worker tests `npm run test:worker` **14/14 passed** (including sibling cleanup, `correct` dual-label feedback, and OCR/NLP `learned_feedback`).
- Web `npm run lint`, `npm run build`, and Vitest **19/19 passed**.
- Live Playwright E2E `e2e/product-matching-feedback-e2e.mjs` **16/16 passed** (zero page errors, zero HTTP 5xx): verified `Confirm` (`5 -> 1`), `Correct` (`3 -> 1`), `Reject` (`5 -> 1`), live `Feedback: 3 (+2/-1) · Model v3 · CV F1 100%`, explicit **`Retrain Model`**, API `409` double-review guard, uploaded invoice **`Learned match · 96%`** + **`Spec conflict`** block, and **`From Doc`** conflict row surfaced in **Match Candidates** with `ML 86%` still safely capped at `44% / Uncertain`. Screenshots in `e2e/artifacts/matching-feedback/`.

---

## Full-Pipeline Audit & Hardening (Pre-Chunk 4)

A complete end-to-end audit across Python (`ai-services/`), Node (`apps/api`, `apps/worker`), and React (`apps/web`) fixed **17 bugs and hardening gaps** before moving on to Chunk 4:

### Correctness & Safety Fixes
1. **`parse_currency` false-positive `"RS"` substring (`ai-services/app/document_ai/extraction/parsers.py`):** Replaced `"RS" in upper` with boundary regex `_RS_CURRENCY_RE` so English words like `BEARINGS`, `SUPPLIERS`, `SENSORS`, and `ORDERS` never trigger `INR` on USD/EUR/GBP documents.
2. **`extract_sku_from_cell` description fallback (`ai-services/app/document_ai/extraction/parsers.py`):** Now iterates `_SKU_TOKEN_RE` matches and requires at least one digit, preventing hyphenated English words (`NON-RETURN`, `HEAVY-DUTY`, `HIGH-PRESSURE`) from being misclassified as SKUs while still capturing real tokens later in the description (e.g. `VAL-102-A`).
3. **Header-level `discount_minor` arithmetic check (`ai-services/app/document_ai/extraction/extractor.py`):** `_compute_validation_issues` now accounts for header-level `discount_minor` alongside `subtotal_minor` and `tax_minor`, avoiding false `total_mismatch` warnings on discounted invoices.
4. **Supplier header fallback stop-labels (`ai-services/app/document_ai/extraction/extractor.py`):** `_infer_supplier_name_from_layout` now rejects `_STOP_PARTY_LABELS` (e.g. `Supplier Code:`, `Invoice No:`, `PO Number:`) appearing directly below a `SUPPLIER` heading.
5. **Payment `"Terms: Net 30"` extraction (`ai-services/app/document_ai/layout/kv_extractor.py`):** Stopped unconditionally dropping `"terms"` keys; short payment terms (`Net 30`, `Due on`, `COD`, `Prepaid`, `Advance`, `N days`) are preserved while legal boilerplate paragraphs remain filtered out.
6. **`product.specifications` included in numeric-spec conflict veto (`ai-services/app/product_matching/attributes.py`, `apps/api/src/services/productMatching.service.js`):** Structured catalog specs (e.g. `{"voltage": "24V", "ipRating": "IP68"}`) now participate in conflict detection in both Python and Node. Extracted reusable `evaluateProductAttributes()`.
7. **Pre-match + `learned_feedback` safety guards (`apps/api/src/services/documentEntityResolver.service.js`):** Added reusable `getLineConflictNotes()` enforcing `status !== 'archived'` and hard model/unit/numeric-spec conflict vetoes on (a) fuzzy pre-matches before calling Python, (b) `learned_feedback` in the online branch even when a SKU falls outside `topK`, and (c) `learned_feedback` in the offline fallback branch.
8. **`mergeCanonicalProducts` feedback & candidate consolidation (`apps/api/src/modules/products/products.service.js`):** Inside the merge transaction, `ProductMatchCandidate` (`candidateProductId`, `correctedProductId`, deduplicating pending pairs) and `ProductMatchFeedback` (merging unique `(org, normalizedDescription, productId)` keys keeping newer decisions and updating `sku`) now repoint cleanly to the surviving SKU instead of orphaning references to archived products.

### Concurrency, Reliability, Security & UX Hardening
9. **Non-blocking FastAPI event loop (`ai-services/app/api/v1/document_ai.py`, `product_matching.py`):** Offloaded CPU-bound OCR, extraction, embedding, matching, and training calls via `starlette.concurrency.run_in_threadpool`.
10. **Thread-safe lazy OCR engine init (`ai-services/app/document_ai/ocr/rapid_backend.py`, `paddle_backend.py`):** Added double-checked `threading.Lock()` matching `SentenceTransformerEmbedder`.
11. **Dead OCR recognizer config wired up (`ai-services/app/document_ai/ocr/factory.py`, `pipeline.py`, `main.py`):** Forwarded `ocr_rec_model_path` and `ocr_rec_keys_path` into `create_ocr_backend()`.
12. **Image decompression-bomb pixel cap (`ai-services/app/document_ai/ocr/preprocess.py`):** Added `MAX_IMAGE_PIXELS = 40_000_000` check before `exif_transpose`/`convert`.
13. **CSV/XLSX safety caps & empty-sheet confidence (`ai-services/app/document_ai/tabular/reader.py`):** Added `DEFAULT_MAX_ROWS = 5000` / `DEFAULT_MAX_COLS = 64` caps (`itertools.islice`), returned `avg_confidence=0.0` + `needs_review=True` on empty sheets, and aligned KV header aliases (`label`, `metric`).
14. **Empty digital PDF `needs_review` parity (`ai-services/app/document_ai/pipeline.py`):** Flagged `(not lines) or (avg_conf < ...)` consistently for both digital and OCR pages.
15. **Atomic reranker version bump (`apps/api/src/services/productMatchingFeedback.service.js`):** Replaced read-then-write version calculation with atomic `$inc: { version: 1 }`.
16. **Capped auto-retrain timeout (`apps/api/src/services/aiClient.service.js`, `products.service.js`):** Added optional `timeoutMs` on `trainProductMatcher`, capping interactive `Confirm`/`Correct`/`Reject` auto-retrains at `8000 ms` while keeping full timeout for explicit `Retrain Model`.
17. **Live `DocumentReviewModal` SSE refresh (`apps/web/src/features/documents/DocumentsPage.jsx`, `DocumentReviewModal.jsx`):** Keeps an open modal in sync when a `pending`/`queued`/`processing` document finishes OCR/NLP via SSE, guarded by `userDirtyRef` so manual reviewer edits are never overwritten.

### Post-Audit Verification Results
- Python: `ruff check` clean · `pytest ai-services/tests` **35/35 passed**.
- Node Worker: `npm run test:worker` **15/15 passed**.
- Web & Monorepo: `npm run lint` clean · `npm run build` clean · `npm run test:web` **19/19 passed**.
- Live E2E: `e2e/product-matching-feedback-e2e.mjs` **16/16 passed** (zero page errors, zero HTTP 5xx, `pending=0` after Confirm/Correct/Reject, `Model v21`, `409` double-review guard, `Learned match` + `Spec conflict` + `From Doc`) against active FastAPI (`rapidocr_en_ppocrv4_onnx`, `all-MiniLM-L6-v2`) + API/Worker/Web + S3/MongoDB/Redis.
