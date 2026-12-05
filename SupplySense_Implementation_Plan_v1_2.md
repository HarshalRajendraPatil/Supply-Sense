# SupplySense Implementation Plan v1.2 (Feature-Phased, Phase-Gated, with Soft Time Budgets)

| Document metadata | Details |
|---|---|
| Document | SupplySense Implementation Plan |
| Version | 1.2 |
| Basis | SupplySense PRD v1.2 |
| Planning style | Phase and acceptance-gate driven, with soft time budgets and cut lines |
| Status | Revised development blueprint |

## Goal Description

Build **SupplySense**, an AI-powered B2B procurement and supplier risk intelligence platform defined in the repository PRD ([`PRD.md`](./PRD.md)) and the architecture reference ([`SupplySense_PRD_v1.2_Mermaid/README.md`](./SupplySense_PRD_v1.2_Mermaid/README.md)). If those files are stored elsewhere in the repository, update these relative links to their actual repository paths.

This plan is organized around **10 incremental phases (Phases 0–9)** and **small, independently verifiable functional steps**. Progress is determined by phase exit criteria and verified behavior. Each phase also has a soft time budget and pre-approved cuts (see *Time Budgets and Cut Lines*); budgets are planning aids, not deadlines, but they prevent open-ended scope growth. This plan is the authoritative development sequence. The PRD's 10–12-week, phase-by-week roadmap (Section 19) is superseded by it and should be updated to reference it. Each step delivers a concrete capability, from local infrastructure and a thin end-to-end job slice through data generation, document intelligence, predictive ML, procurement optimization, simulation, hardening, and the optional conversational assistant.

```mermaid
flowchart LR
    P0["Phase 0: Monorepo & Local Infra"] --> P1["Phase 1: Auth, Multi-Tenancy & Master CRUD"]
    P1 --> P2["Phase 2: Outbox, BullMQ & Thin AI Slice"]
    P2 --> P3["Phase 3: Synthetic Data & CSV Imports"]
    P3 --> P5["Phase 5: Inventory & Demand Forecasting"]
    P3 --> P6["Phase 6: Price Anomalies & Supplier Risk"]
    P5 --> P7["Phase 7: OR-Tools Optimization & Simulation"]
    P6 --> P7
    P7 --> P4["Phase 4: Document OCR, NLP & SKU Matching"]
    P4 --> P8["Phase 8: Explanations, Alerts, Monitoring, Hardening & Packaging"]
    P8 --> P9["Phase 9 (Optional): Grounded AI Assistant"]
```

**Recommended build order: 0 → 1 → 2 → 3 → 5 → 6 → 7 → 4 → 8 → 9.** Phase numbers identify scope, not sequence. Phases 5–7 (forecasting, price and supplier intelligence, optimization, simulation) run on imported CSV data and deliver the core value of the product, so they come before document intelligence. Document upload (Phase 4) then becomes the automated front door to data that already works. Phase 4 can be pulled forward if you prefer; nothing in Phases 5–7 depends on it once the purchasing data import in Step 3.3 exists. All eight AI pipeline stages are still built.

---

## User Review Required

> [!IMPORTANT]
> **Core Architectural Boundaries (Non-Negotiable from PRD v1.2)**
> 1. **Modular Monolith + Private Python AI Services**: NestJS (`apps/api`) owns all public REST APIs, auth/RBAC, tenant context, business rules, and PostgreSQL writes. BullMQ processors run in Node.js and call Python FastAPI (`ai-services/`) over private authenticated HTTP. Python services never consume BullMQ directly and never mutate business tables.
> 2. **PostgreSQL + Outbox as Source of Truth**: Redis/BullMQ is strictly the async execution layer. Every workflow creates durable `processing_jobs` and `outbox_events` rows inside the same PostgreSQL transaction before dispatching to Redis. Queue delivery is treated as at-least-once; processors must be idempotent.
> 3. **Defense-in-Depth Tenant Isolation**: NestJS authorization and tenant-scoped queries are mandatory. PostgreSQL Row-Level Security (RLS) must also protect tenant-owned tables for both the Node runtime role and the dedicated read-only Python role. RLS context must be set transaction-locally; runtime roles must not own tables or have `BYPASSRLS`.
> 4. **Human-in-the-Loop Control**: AI outputs recommendations as drafts (`procurement_recommendations`); authorized humans must approve, modify, reject, or defer before any purchasing action occurs.

> [!NOTE]
> **Local-First Development Strategy**
> Phases 0–8 can be developed and tested locally via Docker Compose (`pgvector/pgvector:pg16`, `redis:7-alpine`, `minio/minio` for S3-compatible presigned uploads, and optional `mailpit` / `mlflow`). A hosted LLM API key is optional for Phases 4/8/9; automated tests should use deterministic fixtures or mocks. Cloud provisioning (AWS S3/R2, managed Postgres/Redis, Vercel, ECS/Render/Railway, GitHub Actions CD) is deferred until deployment readiness.

---

## Recommended Defaults Before Phase 0

These choices are recommendations rather than blockers. They keep the frontend, NestJS backend, and Python services independently deployable while avoiding unnecessary tooling complexity.

1. **Frontend tooling:** Use **Vite + React Router + TypeScript + Tailwind CSS** for a client-rendered application.
2. **JavaScript package manager:** Use **pnpm workspaces** for the monorepo. npm workspaces remain a valid fallback if you prefer not to add pnpm. Pin the package manager version in the root `package.json`.
3. **Python environment:** Use **uv** and pin a Python version supported by the selected OCR, optimization, and ML dependencies (start by testing Python 3.12 in a clean container). Lock dependencies for reproducible builds.
4. **LLM provider:** Implement a provider adapter so extraction and explanation workflows are not tied to one vendor. For development, use one hosted provider through environment variables if needed; use deterministic fixtures/mocks in automated tests. Keep a rule-based/spaCy fallback for fields that can be extracted without an LLM.

Record the final selections in `docs/architecture-decisions.md` before implementation. Do not commit API keys or local machine-specific paths.

---

## Time Budgets and Cut Lines

An open-ended plan with ten phases is easy to start and hard to finish. These budgets are estimates for **one developer working full-time-equivalent**, listed in the recommended build order. Re-estimate them after Phase 1 using your actual pace.

| Phase | Soft budget (focused weeks) | Pre-approved cuts if the phase runs over |
|---|---|---|
| 0 | 1 | Secret-scanning tooling beyond `.gitignore` hygiene |
| 1 | 1–2 | None (Must) |
| 2 | 1–2 | Retry API and job-drawer polish |
| 3 | 1 | Real/public sample invoices; load-test tier (can move to Phase 8) |
| 5 | 2 | Overstock and approaching-reorder-point alert types |
| 6 | 1–2 | Configurable risk bands UI |
| 7 | 2 | Moving-average baseline policy; use the labeled fallback safety-stock approximation instead of distributional simulation |
| 4 | 2–3 | Tesseract fallback; quotation and delivery-receipt document types (keep invoices and purchase orders) |
| 8 | 2–3 (Part A: 1, Part B: 1–2) | Email notifications; Grafana dashboards; automated backup-restore drill |
| 9 | 1 (optional) | Entire phase |

Total: roughly 13–18 focused weeks, plus about 1 for the optional assistant.

**Checkpoints (each is a safe place to stop and present the project):**

1. **After Phase 5 — Forecasting checkpoint.** Forecasts beat the seasonal-naive baseline on held-out data and are visible in the UI.
2. **After Phase 7 — Resume-ready core.** Imported data flows through forecasting, price and supplier intelligence, optimization, approval, and a simulation report. Deploy a demo or record a walkthrough here.
3. **After Phase 4 — Full pipeline.** All eight AI stages work, including document upload.
4. **After Phase 8 — Hardened and packaged.**

**Overrun rule:** if a phase passes about 150% of its budget, stop adding scope, apply its pre-approved cuts, and finish its exit criteria before moving on. Must-tier exit criteria are never cut.

---

## Proposed Changes

### Phase 0: Monorepo & Local Infrastructure Bootstrap
*Goal: Reproducible local workspace, Dockerized backing services, skeleton apps, and automated Node–Python contract generation.*

- **Step 0.1 — Monorepo Layout & Tooling Config**
  - #### [NEW] `package.json`, `pnpm-workspace.yaml` (or npm workspaces), `tsconfig.base.json`, `.env.example`, `.gitignore`
  - Establish directory skeleton matching Section 24: `apps/web`, `apps/api`, `ai-services`, `packages/contracts`, `infrastructure`, `datasets`, `docs`.
- **Step 0.2 — Local Backing Services (`docker-compose.yml`)**
  - #### [NEW] `docker-compose.yml`
  - Services:
    - `postgres` (`pgvector/pgvector:pg16`, persistent volume, healthcheck)
    - `redis` (`redis:7-alpine` with `--appendonly yes --maxmemory-policy noeviction` required by BullMQ)
    - `minio` + `minio-init` (creates private bucket `supplysense-documents` for local presigned S3 testing)
- **Step 0.3 — Skeleton Applications**
  - #### [NEW] `apps/api/` (NestJS + TypeScript `strict: true`, `@nestjs/config` env validation, Swagger `/docs`)
  - #### [NEW] `apps/web/` (React + TypeScript + Tailwind CSS)
  - #### [NEW] `ai-services/` (`pyproject.toml` pinned to Python 3.12, FastAPI app with `/health`, `/ready`, internal `X-Service-Token` middleware, Ruff + pytest config)
- **Step 0.4 — OpenAPI-to-TypeScript Contract Pipeline**
  - #### [NEW] `packages/contracts/` + script `scripts/generate-ai-client.sh`
  - Export FastAPI OpenAPI schema to JSON and generate a typed TypeScript client consumed by `apps/api/src/integrations/ai-client/`, plus a check script to fail CI on contract drift.
- **Step 0.5 — Baseline Quality Gates**
  - Configure Prettier, ESLint, TypeScript strict checks, Ruff, pytest, and basic Docker health checks. Add a minimal GitHub Actions CI workflow that runs on every pull request.
  - Add `.env.example`, secret scanning or equivalent repository hygiene, and confirm `.env`, local database volumes, generated files, and private documents are ignored by Git.

**Phase 0 exit criteria**
- A clean checkout can start PostgreSQL/pgvector, Redis, MinIO, the React app, NestJS API, and FastAPI service using documented commands.
- API, frontend, and Python service health checks pass.
- Node-to-Python client generation is reproducible and contract drift is detected.
- Formatting, linting, type checks, and basic tests run in CI.

---

### Phase 1: Authentication, Multi-Tenancy & Master Data Foundation
*Goal: Secure multi-tenant login, RBAC, and core CRUD for organizations, warehouses, products, and suppliers.*

- **Step 1.1 — Core Database Schema & `pgvector` Migration**
  - #### [NEW] `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/0001_enable_pgvector/migration.sql`
  - Models: `organizations`, `users`, `organization_members`, `warehouses`, `products` (with `vector(384)` column managed via SQL migration for `all-MiniLM-L6-v2`), `suppliers`, `supplier_products`, `audit_logs`.
  - Enforce composite uniqueness `(organization_id, sku)` on `products` and fixed-precision `Decimal` for monetary fields.
- **Step 1.2 — Authentication Module (`apps/api/src/modules/auth/`)**
  - Endpoints: `POST /api/v1/auth/register` (creates user + organization + Admin membership in one transaction), `login`, `refresh` (rotating refresh tokens), `logout`, `GET /me`.
  - Password hashing with `argon2` (or `bcrypt`), validated DTOs (`class-validator`), centralized exception filter.
- **Step 1.3 — Tenant Isolation, PostgreSQL RLS & RBAC Guards (`apps/api/src/common/`)**
  - Roles: `ADMIN`, `PROCUREMENT_MANAGER`, `INVENTORY_MANAGER`, `VIEWER`.
  - JwtAuthGuard + TenantGuard + RolesGuard: `organizationId` is **always** derived from the authenticated user's verified membership—never trusted from request body/query params.
  - Enable RLS and `FORCE ROW LEVEL SECURITY` on tenant-owned tables. Create separate migration-owner and runtime database roles; runtime roles must not own protected tables and must not have `BYPASSRLS`.
  - Define policies using a transaction-local tenant setting (for example `set_config('app.current_organization_id', ..., true)`). Implement a NestJS Prisma transaction helper that sets the tenant context and performs the protected queries through the same transaction client. Do not use session-level tenant settings with pooled connections.
  - Apply equivalent tenant-scoped RLS to the dedicated read-only Python database role described in Step 2.3. Python receives a short-lived signed internal request context; it must not trust a caller-supplied `organizationId` by itself. Its database role must have SELECT-only privileges on the minimum required views/tables.
  - Add explicit tests for missing tenant context, cross-tenant reads/writes, background-worker access, and RLS behavior when queries omit an `organization_id` predicate.
- **Step 1.4 — Master Data APIs & Frontend App Shell**
  - #### [NEW] NestJS modules: `organizations`, `users`, `warehouses`, `products`, `suppliers`, `audit`
  - #### [NEW] `apps/web` sidebar navigation layout (Overview, Inventory, Forecasting, Suppliers, Price Intelligence, Recommendations, Documents, Assistant, Settings) + Login/Register + Products/Suppliers/Warehouses CRUD pages.
- **Step 1.5 — Continuous Authentication and Tenant-Security Tests**
  - Add unit and integration tests now, not in the final hardening phase: registration transaction rollback, refresh-token rotation, role permissions, RLS context setup, cross-tenant denial, and organization-scoped unique constraints. Run these tests in CI for every change.

**Phase 1 exit criteria**
- Registration creates the user, organization, and Admin membership atomically.
- All master-data endpoints enforce membership and role permissions.
- RLS blocks cross-tenant access even when an application query accidentally omits its tenant predicate.
- Node runtime and Python read-only database roles cannot bypass RLS or write protected business tables.
- Tenant-security tests pass in CI.

---

### Phase 2: Async Job Backbone & Thin End-to-End AI Slice
*Goal: Prove the NestJS → transactional outbox → PostgreSQL → BullMQ → Node worker → private FastAPI HTTP → validated result persistence loop before adding complex ML. Treat queue delivery as at-least-once, never exactly-once.*

- **Step 2.1 — Durable Workflow & Outbox Tables**
  - Extend `schema.prisma` with `processing_jobs`, `workflow_runs`, `workflow_steps`, `outbox_events`.
- **Step 2.2 — Transactional Outbox Dispatcher & BullMQ Setup**
  - #### [NEW] `apps/api/src/queues/`
  - Register BullMQ queues (starting with `document-processing`, `data-import`, `notifications`).
  - Helper service to create business record + `processing_jobs` + `outbox_events` in a single `prisma.$transaction(...)`, plus an outbox poller/dispatcher that publishes identifiers (never large files) with `correlationId` and `idempotencyKey`.
- **Step 2.3 — Separate Node.js Worker Process & Python Bridge**
  - #### [NEW] `apps/api/src/worker.ts`, `apps/api/src/processors/`, `apps/api/src/integrations/ai-client/`
  - Configure the internal HTTP client with timeouts, bounded retries only for idempotent calls, and a circuit breaker. Verify private service authentication and a signed, short-lived tenant assertion before the Python service accesses scoped inputs.
  - If Python reads model inputs from PostgreSQL, use the dedicated SELECT-only role and transaction-local RLS context defined in Step 1.3. If an AI operation only needs a small payload, prefer sending a bounded, already-authorized payload from NestJS instead of granting database access.
- **Step 2.4 — Job Status & Retry APIs + UI Indicator**
  - #### [NEW] `apps/api/src/modules/jobs/` (`GET /api/v1/jobs`, `GET /api/v1/jobs/:id`, `POST /api/v1/jobs/:id/retry`)
  - Frontend job status drawer/badge polling authorized job state (no Redis internals or stack traces exposed).
- **Step 2.5 — Failure and Duplicate-Delivery Tests**
  - Test the dispatcher crash window (database commit succeeds but publish/acknowledgement is interrupted), duplicate outbox publication, BullMQ retries, stalled-job recovery, and repeated worker execution. Verify that idempotency keys and database constraints prevent duplicate business effects.

**Phase 2 exit criteria**
- A test workflow travels through NestJS, the outbox, BullMQ, a Node processor, a private Python endpoint, and PostgreSQL persistence.
- A failed Python call is visible and retryable without duplicating persisted results.
- Replayed outbox events and duplicate BullMQ delivery are safe.
- Job status is durable in PostgreSQL and exposed only through authorized NestJS APIs.

---

### Phase 3: Deterministic Synthetic Data Generator & Bulk CSV Imports
*Goal: Generate realistic, leak-free training/demo data and let users import historical sales and inventory.*

- **Step 3.1 — Deterministic Tabular Data Generator (`datasets/generator/`)**
  - Seeded Python generator producing:
    - 250 SKUs across 4 demand archetypes (`stable`, `seasonal`, `growing`, `intermittent`).
    - 20 suppliers with hidden behavior parameters (`reliable`, `seasonally_delayed`, `deteriorating`, `price_volatile`).
    - 3 warehouses, 24–36 months daily `sales_history`, 3,000–10,000 `purchase_orders` / deliveries, supplier price histories.
    - An inventory ledger (`inventory_movements` and opening balances) consistent with generated sales and receipts, including stockout periods with a flag marking censored (lost-sale) demand, plus holiday and promotion calendars as forecast features.
    - Promised versus actual delivery dates for every purchase order, so supplier lateness can be learned and evaluated.
    - Separate ground-truth label files for injected price anomalies alongside **hard-negative** legitimate price increases.
- **Step 3.2 — Synthetic Document Renderer (`datasets/sample_documents/`)**
  - Generate sample PDFs and PNG/JPEG scans from multiple invoice/PO templates (including multi-currency INR, AED, USD, plus scan-like noise/skew) for OCR testing.
  - Emit a ground-truth JSON file (transcribed text, header fields, line items) for every rendered document, stored separately from the rendered files, to support the Phase 4 CER/WER and field-extraction evaluation.
  - Add a small set of real or public, non-sensitive sample invoices with manual annotations, so extraction is not evaluated only on your own templates.
- **Step 3.3 — Bulk CSV/XLSX Import Pipeline**
  - `POST /api/v1/inventory/import` + `data-import` BullMQ processor validating data quality rules (missing SKUs, invalid dates, zero-demand vs missing-data distinction, duplicate transactions) and labeling demo org data clearly as synthetic.
  - Extend the importer (or add `POST /api/v1/purchasing/import`) for `purchase_orders`, `purchase_order_items`, delivery outcomes, and supplier price history, so Phases 5–7 can run without document upload. Create these tables in this step; Phase 4 reuses them.
  - The PRD schema (Section 9.1) holds `promised_delivery_date` and `last_known_price` only. Add a `purchase_deliveries` table (purchase order, received date, received quantity) for actual delivery outcomes, and a `supplier_price_history` table (supplier product, observed unit price, currency, effective date, source), and update the PRD schema to match.
- **Step 3.4 — Load-Test Dataset Mode**
  - CLI flag on generator (`--tier load-test`) to emit multi-million-row `sales_history` and `inventory_movements` CSVs for Phase 8 indexing/partitioning benchmarks.
- **Step 3.5 — Early Offline Forecast and Simulation Spike (Python-only)**
  - In a script or notebook, run seasonal-naive and moving-average baselines plus one gradient-boosted model on the generated data with a time-based backtest, and simulate a fixed reorder-point policy day by day.
  - Purpose: confirm that the generated data has learnable signal and that a policy comparison is meaningful, before building platform code around it. The throwaway code can be discarded, but the metric functions and simulation loop should be reused in Phases 5 and 7.

**Phase 3 exit criteria**
- The same seed produces reproducible datasets.
- An offline backtest and a baseline-policy simulation run end to end on the generated data (results may be rough).
- Ground-truth labels for synthetic anomalies and supplier behavior are stored separately from model input features.
- CSV/XLSX imports produce row-level validation reports and do not silently accept invalid or duplicate transactions.
- Synthetic records are visibly marked and cannot be confused with real business data.

---

### Phase 4: Document Intelligence & Canonical Product Matching
*Goal: Upload invoices/POs/quotations privately, extract structured fields, match to canonical SKUs, and commit after human review.*
*Build order: scheduled after Phase 7 in the recommended sequence (see Build Order). It can be pulled forward if preferred.*

- **Step 4.1 — Private Presigned Upload & Deduplication (`apps/api/src/modules/documents/`)**
  - Tables: `documents`, `invoices`. The `purchase_orders` and `purchase_order_items` tables already exist from Step 3.3; approved document extractions write to them.
  - Endpoints: `POST /documents/upload/initiate` (returns short-lived S3/MinIO presigned PUT URL), `POST /documents/:id/upload/complete` (verifies object metadata, MIME signature, size, SHA-256 `file_hash`, checks duplicate invoice identity, atomically enqueues `document-processing`).
- **Step 4.2 — Text & OCR Extraction (`ai-services/document-ai/ocr/`)**
  - Fast path: `PyMuPDF` (`fitz`) embedded text extraction for digital PDFs.
  - Fallback path: `PaddleOCR` (with `Tesseract` fallback) for scanned PDFs/images; returns structured text blocks, tables, and page/bounding-box metadata.
  - Evaluate text recognition separately from field extraction: report Character Error Rate (CER) and Word Error Rate (WER) against ground-truth transcriptions, split into clean digital/text and noisy scanned subsets.
- **Step 4.3 — Structured NLP Entity Extraction (`ai-services/document-ai/extraction/`)**
  - Extract invoice number, supplier name, TRN/GSTIN, date, currency, line items (description, qty, unit, unit price, discount, tax, total), payment terms, and per-field confidence.
  - Isolate extracted text from system prompts (anti-prompt-injection); validate with Pydantic in Python and NestJS DTO/business rules in the Node worker.
- **Step 4.4 — Semantic + Attribute Product Matching (`ai-services/product-matching/`)**
  - Generate `all-MiniLM-L6-v2` embeddings → parameterized SQL cosine similarity search in `pgvector` → structured attribute verifier (manufacturer, model number, dimensions, unit, pack quantity).
  - Classify as `HIGH_CONFIDENCE`, `POSSIBLE`, `UNCERTAIN`, or `NO_MATCH` (never auto-merge solely on embedding score).
- **Step 4.5 — Human Review, Correction & Feedback Loop**
  - Endpoints: `GET/PATCH /documents/:id/extraction`, `POST /documents/:id/approve`, `POST /products/match`, `POST /products/match/:id/confirm`.
  - Persist reviewer decisions in `product_match_candidates` as labeled feedback; commit approved invoice/PO records in a single Prisma transaction; build Document Review UI.
- **Step 4.6 — Extraction Evaluation Set and Quality Report**
  - Maintain a held-out, manually verified document set. Report OCR CER/WER separately from structured extraction metrics: normalized exact-match accuracy for invoice number/date/currency/supplier/totals, per-field precision/recall/F1 for line items, and arithmetic consistency of line totals, tax, and invoice total. Report clean and noisy scans separately.
  - Treat initial clean/noisy field-accuracy targets as provisional gates (for example, ≥95% clean and ≥85% noisy on required header fields); do not call these OCR accuracy. Adjust only with documented evidence from the test set.

**Phase 4 exit criteria**
- Clean PDFs and noisy scanned invoices complete the upload-to-review workflow.
- Every extracted field can be traced to a source page/region where supported.
- Low-confidence or invalid fields require review before committing procurement records.
- Product matches are confirmed or rejected by a user where confidence is not sufficient.
- OCR and extraction metrics are reported separately on held-out clean and noisy samples.

---

### Phase 5: Inventory Intelligence & Demand Forecasting
*Goal: Real-time inventory position tracking, stock alerts, and quantile demand forecasting with time-based backtesting.*

- **Step 5.1 — Inventory Ledger, Position & Alerts (`apps/api/src/modules/inventory/`)**
  - Tables: `inventory_balances`, `inventory_movements`, `sales_history`.
  - Compute $\text{Inventory Position} = \text{On-hand} + \text{Confirmed Incoming} - \text{Reserved}$.
  - Endpoints: `GET /inventory`, `GET /inventory/:sku`, `POST /inventory/movements`, `GET /inventory/alerts` (low, critical, overstock, out-of-stock, approaching reorder point) + Inventory UI page.
- **Step 5.2 — Forecasting Baselines & Insufficient-Data Handling (`ai-services/forecasting/baselines/`)**
  - Implement Moving Average and Seasonal-Naive baselines plus minimum-history validation (returns explicit `INSUFFICIENT_DATA` flag instead of fake confidence).
- **Step 5.3 — Global Quantile Forecasting Model (`ai-services/forecasting/training/` & `inference/`)**
  - Single global `XGBoost` / `LightGBM` model across SKUs and warehouses using lag, rolling-window, calendar, and stockout/availability features.
  - Output **P05, P10, P50, P90, P95** quantiles of cumulative demand over the next 7, 14, 30, and 90 days. Each horizon is its own cumulative-demand target, because quantiles of daily forecasts cannot be summed into a quantile of the total. Add or drop quantiles to match the service levels configured in Step 7.1.
- **Step 5.4 — Model Evaluation, Forecast-vs-Actual Tracking & Forecasting UI**
  - Tables: `model_versions`, `demand_forecasts`, `model_performance_snapshots`.
  - Time-based backtesting computing MAE, RMSE, WAPE, bias, pinball loss, and 80% interval coverage (initial target: ≥10% WAPE improvement vs seasonal-naive; 70–90% coverage). Treat these as evaluation targets, not guaranteed results; report performance by demand archetype and forecast horizon.
  - Endpoints: `POST /forecasts/generate`, `GET /forecasts`, `GET /forecasts/:sku`, `/history`, `/models/forecasting/metrics`, `/performance` + Forecasting UI charts with uncertainty bands.

**Phase 5 exit criteria**
- Inventory balances reconcile with the movement ledger in tested scenarios.
- Forecasts are generated at the product/warehouse level and compared with seasonal-naive and moving-average baselines using time-based backtesting.
- Quantile predictions (P05–P95) and uncertainty quality are evaluated; the system flags insufficient history and stockout-censored observations.
- Forecast-versus-actual metrics can be recomputed as new actual demand arrives.

---

### Phase 6: Price Intelligence & Supplier Delivery Risk
*Goal: Normalize supplier pricing, detect anomalies with reviewer feedback, and predict late-delivery probabilities.*
*Prerequisite: purchase order, delivery-outcome, and supplier price-history data imported in Step 3.3. No document upload is required.*

- **Step 6.1 — Price Normalization Engine**
  - Normalize unit prices across pack quantities, units of measure, currencies, taxes, and discounts before any comparison.
- **Step 6.2 — Price Anomaly Detection (`ai-services/anomaly-detection/`)**
  - `Isolation Forest` + robust IQR/median SKU-level & supplier-level comparisons.
  - Persist `price_anomalies` with reference price range, anomaly score, model version, and neutral comparison explanation.
- **Step 6.3 — Anomaly Review & Deduplicated Alerts UI**
  - Endpoints: `GET /anomalies`, `GET /anomalies/:id`, `PATCH /anomalies/:id/review`, `POST /anomalies/scan`.
  - Store reviewer labels (`LEGITIMATE`, `INVESTIGATE`, `DISMISSED` + reason) for precision/FPR evaluation (target: Recall ≥ 0.80, Precision ≥ 0.60) + Price Intelligence UI.
- **Step 6.4 — Supplier Metrics & Delivery-Risk Classifier (`ai-services/supplier-risk/`)**
  - Tables: `supplier_metrics`, `supplier_risk_predictions`.
  - Point-in-time feature pipeline (no leakage): historical late rate, avg delay, delay variance, order count, category, season, quoted lead time, recent trend.
  - `XGBoost` classifier + probability calibration + minimum-history `INSUFFICIENT_DATA` guard + Low (<20%), Medium (20–50%), High (>50%) configurable bands.
  - Endpoints: `GET /suppliers/:id/metrics`, `GET /suppliers/:id/risk` + Supplier Intelligence UI.

**Phase 6 exit criteria**
- Price comparisons use normalized, like-for-like unit prices and disclose the comparison basis.
- Anomaly alerts can be reviewed and labeled; evaluation reports precision/recall only where a sufficient labeled holdout exists.
- Supplier-risk predictions use point-in-time features, are calibrated on held-out data, and display `INSUFFICIENT_DATA` where evidence is inadequate.
- Both model outputs include version, input references, and timestamps.

---

### Phase 7: Smart Procurement Optimization & Policy Simulation
*Goal: Combine forecasts, uncertainty, stock position, and supplier risk into optimal draft purchase recommendations and prove value via simulation.*

- **Step 7.1 — Reorder Point & Statistically Grounded Safety Stock**
  - Do not add a supplier-risk percentage or a P90−P10 spread directly to stock units. Estimate the distribution of **demand during replenishment lead time** for each candidate supplier.
  - Use forecast demand paths/quantiles over the relevant lead-time horizon and a supplier-specific lead-time distribution built from historical promised-versus-actual delivery outcomes. The calibrated late-delivery probability may select or weight the supplier's on-time and late lead-time distributions; it is not itself a number of units.
  - For a configured cycle-service level `α`, calculate `ROP = Qα(D_L)`, where `D_L` is demand accumulated during the random replenishment lead time. Calculate `Safety Stock = ROP − E[D_L]`. Document the service-level choice and the forecast/lead-time distributions used.
  - If distributional simulation is not yet reliable, use a clearly labeled fallback approximation under explicit independence/normality assumptions: `σ_LT = sqrt(μ_L × σ_d² + μ_d² × σ_L²)`, `Safety Stock = z_α × σ_LT`, and `ROP = μ_d × μ_L + Safety Stock`. Here `μ_d`/`σ_d` are mean and standard deviation of demand per period, and `μ_L`/`σ_L` are mean and standard deviation of lead time in the same period units.
  - Ensure forecast quantiles cover the selected service level. The supported quantile set (P05–P95) alone does not justify an unvalidated estimate above P95 (for example, P99); add the required quantiles or use the documented fallback when the configured service level exceeds the model's supported range. Because quantiles are produced for cumulative horizons (Step 5.3), interpolate between the horizons that bracket each supplier's lead time rather than summing daily quantiles. If supplier history is insufficient, use an explicitly configured conservative lead-time assumption and show the limitation.
- **Step 7.2 — Mathematical Optimization Engine (`ai-services/optimization/`)**
  - Build Google OR-Tools MIP/LP model minimizing:
    $$\text{Total Cost} = \text{Purchase Cost} + \text{Delivery Cost} + \text{Holding Cost} + \text{Configurable Risk Penalty}$$
  - Hard constraints: required inventory coverage, permitted supplier-product links, MOQ, pack-size multiples, supplier max capacity, warehouse capacity, budget.
  - Explicitly report infeasible constraints if no solution satisfies all hard rules (zero constraint violations).
- **Step 7.3 — Parallel Prediction-Run Orchestration (`BullMQ FlowProducer`)**
  - `workflow_runs` captures shared `input_cutoff_at` → fans out `forecasting`, `price-anomaly-detection`, `supplier-risk` in parallel → joins → runs `procurement-optimization` → persists draft `procurement_recommendations`.
- **Step 7.4 — Recommendation Approval Workflow & UI**
  - Tables: `procurement_recommendations`, `recommendation_approvals`.
  - Endpoints: `POST /recommendations/generate`, `GET /recommendations`, `GET /recommendations/:id`, `PATCH /recommendations/:id` (modify qty/supplier), `POST /approve`, `POST /reject`.
  - Enforce RBAC so only authorized roles (`ADMIN`, `PROCUREMENT_MANAGER`) can approve; build Recommendations UI showing full evidence (forecast, risk, price comparison, constraints).
- **Step 7.5 — No-Look-Ahead Policy Simulation Harness (`ai-services/simulation/`)**
  - Table: `simulation_runs`; Queue: `simulation`.
  - Build on the baseline-policy simulation started in Step 3.5; add the SupplySense policy and the remaining baselines.
  - Day-by-day replay using only data $\le t$, seeded stochastic supplier delays, comparing SupplySense vs Fixed Reorder Point, Min/Max, and Moving-Average baselines on stockout frequency, fill rate, holding cost, purchase cost, and total cost. Use identical demand paths and controlled random seeds across compared policies for fair comparisons.
  - Endpoints: `POST /simulations`, `GET /simulations/:id` + Simulation report UI clearly labeled as **Simulated / Synthetic**.

**Phase 7 exit criteria**
- Reorder calculations use a documented service level and a lead-time-demand distribution or a clearly labeled fallback approximation.
- The supplier-risk signal affects lead-time assumptions or scenarios rather than being added directly to inventory units.
- OR-Tools recommendations satisfy all hard constraints or explicitly return an infeasible status with the conflicting constraints.
- Every recommendation contains its input cutoff, forecast version, supplier-risk evidence, price evidence, cost breakdown, and optimization status.
- Simulation comparisons are reproducible, use no future information, and compare policies on the same demand paths.

---

### Phase 8: Explanations, Notifications, Model Monitoring & Hardening (*Should* Tier + Final Quality Gates)
*Goal: Add grounded explanations, alerting, champion/challenger retraining, observability, security/load testing, and deployment readiness. Unit, integration, contract, and tenant-security tests must already have been running continuously in earlier phases; this phase adds full-system regression and operational hardening.*

**Part A — Explanations, Notifications & Monitoring (Should tier)**

- **Step 8.1 — Grounded LLM Recommendation Explanations (`llm-report-generation` queue)**
  - Generate human-readable explanations strictly from validated recommendation JSON + post-generation numeric verifier ensuring **0 ungrounded/invented numbers**.
- **Step 8.2 — In-App Notifications (Should) & Email Notifications (Could) (`notifications` queue)**
  - Alert types: low/critical stock, price anomalies, high supplier risk, failed jobs, pending recommendations. Deduplicate unresolved alerts and respect user preferences.
- **Step 8.3 — Model Monitoring & Champion/Challenger Retraining (`model-monitoring` queue)**
  - Scheduled job comparing predictions against actuals/reviewer labels → writes `model_performance_snapshots` → triggers retraining when error exceeds threshold → promotes challenger only if it beats champion in time-based backtesting.
**Part B — Hardening, Deployment & Portfolio Packaging (final quality gates)**

- **Step 8.4 — Security, E2E & Load Testing**
  - **Playwright E2E**: Full journey (register → master data → upload invoice → review → import sales → forecast/anomaly/risk → optimize → approve).
  - **Security tests**: Cross-tenant isolation, RBAC privilege escalation, malicious MIME/file upload, prompt-injection documents, private AI endpoint isolation.
  - **Load tests (`infrastructure/load-tests/`)**: `k6` or `Locust` against the multi-million-row dataset; verify p95 API reads ≤ 500 ms and add DB indexes/table partitioning on `sales_history` and `inventory_movements` as needed.
- **Step 8.5 — Observability, CI/CD & Production Deployment**
  - Structured JSON logs with `correlationId`, Prometheus `/metrics` + Grafana dashboards (Could), GitHub Actions CI (`Prettier`, `ESLint`, `tsc`, `Jest`, `Supertest`, `Ruff`, `pytest`, Docker builds, Prisma migration check), production `Dockerfile`s, backup/restore runbook.
- **Step 8.6 — Portfolio Packaging & Public Demo**
  - README with an architecture diagram, a results table (each metric with its dataset size, clearly labeled synthetic), a limitations section, and setup instructions.
  - A scripted demo scenario with three story cases: a predicted stock shortage with a reorder recommendation, a price-spike anomaly, and a risky-supplier trade-off. Seed the demo organization so these cases appear reliably.
  - A 2-minute demo video.
  - Demo hosting: the OCR, embedding, and ML containers need substantial memory and will not fit most free hosting tiers. Choose a small VPS, or a pre-computed demo mode with seeded results. Keep the video as a fallback if hosting is unavailable.

**Phase 8 exit criteria**
- The full automated test suite passes from a clean checkout.
- Cross-tenant isolation, RLS, authorization, document-upload security, and private AI-service access tests pass.
- Model-monitoring snapshots and champion/challenger decisions are reproducible and auditable.
- Load-test results report p50/p95/p99 latency, throughput, error rate, and database/worker resource use; performance targets are evaluated against a documented test environment.
- Backup restoration is tested, not merely documented.
- A staging or production deployment can be rebuilt from version-controlled configuration and secrets supplied through the deployment environment.
- The README, results table, architecture diagram, demo scenario, and demo video exist, and a reviewer can see the system working without installing anything.

---

### Phase 9: AI Procurement Assistant (*Could* Tier — Optional)
*Goal: Conversational, tool-grounded Q&A over authorized organization data and policies.*

- **Step 9.1 — Tenant-Scoped Backend Read Tools**
  - Implement `get_inventory_status`, `get_demand_forecast`, `get_supplier_risk`, `get_price_anomalies`, `compare_suppliers`, `get_recommendation`, `get_procurement_policy` enforcing user & organization authorization on every call.
- **Step 9.2 — RAG + Chat Endpoints & UI (`apps/api/src/modules/assistant/`)**
  - Endpoints: `POST /api/v1/assistant/chat`, `GET /assistant/conversations`, `GET /assistant/conversations/:id`.
  - Distinguish verified DB data vs model predictions vs AI explanations, link citations to source records, and verify against a fixed QA evaluation set (zero fabricated metrics).

**Phase 9 exit criteria**
- Every assistant tool enforces the authenticated user's organization scope and role permissions.
- Numerical answers are retrieved from backend tools, not invented by the LLM.
- Document/policy answers include source references and disclose when evidence is missing.
- The fixed evaluation set passes the agreed grounding and tool-use gates.

---

## Verification Plan

### Quality-Gate Principle

Testing is continuous, not a final-phase activity. Each phase must add tests for the behavior introduced in that phase, and the full existing suite must remain green before moving to the next phase. Phase 8 adds full-system regression, security, load, and operational tests; it does not defer basic correctness or tenant-isolation testing until the end.

### Automated Tests (Built Progressively Per Phase)

- **Phase 0 — Repository and infrastructure checks:** Formatting, linting, TypeScript strict checks, Python lint/type checks where configured, Docker health checks, migration smoke test, and AI OpenAPI client generation/drift check.
- **Phase 1 — Authentication and tenant security:** NestJS (`Jest + Supertest`) tests for registration transaction rollback, refresh-token rotation, RBAC, tenant context, PostgreSQL RLS, cross-tenant reads/writes, and unique constraints. Test with runtime roles that do not own protected tables and do not have `BYPASSRLS`.
- **Phase 2 — Queue and workflow reliability:** Test outbox dispatch, duplicate publication, BullMQ retry/backoff, stalled jobs, idempotent processors, failure recovery, circuit breaker behavior, and NestJS ↔ FastAPI request/response validation.
- **Phase 3 — Data quality:** Test seeded generator reproducibility, synthetic ground-truth separation, import validation, duplicate detection, missing-vs-zero demand handling, stockout-censoring flags, document ground-truth integrity, and temporal split integrity.
- **Phase 4 — Document AI:** Python (`uv run pytest`) tests for OCR parsing and extraction contracts. Report text-recognition **CER/WER** separately from structured extraction: normalized exact-match accuracy for required header fields, line-item precision/recall/F1, and arithmetic consistency. Break results out by clean digital documents and noisy scans. Product matching reports precision, recall, F1, and false-match rate.
- **Phase 5 — Forecasting:** Test time features, leakage-free training splits, quantile ordering (`P05 ≤ P10 ≤ P50 ≤ P90 ≤ P95`), insufficient-history handling, backtesting, forecast interval coverage, and forecast-vs-actual updates.
- **Phase 6 — Supplier and price intelligence:** Test price normalization, anomaly scoring, reviewer-label processing, point-in-time supplier features, probability calibration, class imbalance, and insufficient-history handling.
- **Phase 7 — Optimization and simulation:** Test reorder/safety-stock calculations, service-level assumptions, OR-Tools feasibility and infeasibility reporting, human approval permissions, and deterministic no-look-ahead simulations.
- **Phase 8 — System hardening:** Full Playwright E2E, cross-tenant security, malicious upload and prompt-injection tests, private AI endpoint isolation, load tests, observability checks, and backup/restore drills.
- **Phase 9 — Optional assistant:** Fixed question/answer evaluation, tool authorization, source attribution, and no-fabricated-numeric-result checks.

### AI Evaluation Gates

Maintain a versioned evaluation set and report both metrics and dataset size. Initial targets are gates to investigate and tune against, not claims of achieved production performance.

- **OCR text recognition:** Report CER and WER separately for clean digital documents and noisy scans. Do not describe these as field-extraction accuracy.
- **Structured invoice extraction:** Report normalized exact-match accuracy for key header fields and precision/recall/F1 for line items. Initial target examples: ≥95% key-field exact match on clean documents and ≥85% on noisy scans, subject to a sufficiently large held-out set. Also verify arithmetic consistency across quantity, unit price, tax, discount, and totals.
- **Product matching:** Target F1 ≥0.90 and false-match rate ≤1% on a held-out labeled set; report confidence bands and sample size.
- **Demand forecasting:** Target ≥10% lower WAPE than seasonal-naive where supported by the dataset, with 70–90% empirical coverage for nominal 80% prediction intervals. Report metrics per horizon and demand archetype.
- **Price anomaly detection:** Initial targets Recall ≥0.80 and Precision ≥0.60 on a labeled holdout set; disclose class balance and label count.
- **Supplier risk:** Report PR-AUC, ROC-AUC, F1, calibration, and performance by supplier-history bucket. Do not set a pass threshold until the held-out dataset has enough positive and negative delivery outcomes.
- **Procurement optimization:** Zero hard-constraint violations. Compare total cost, stockout frequency, fill rate, and holding cost against baseline policies using no-look-ahead simulations.
- **LLM explanation / assistant:** Zero ungrounded numeric claims in the fixed evaluation set; all figures must be traceable to validated backend results.

### Manual Verification

- After **Phase 0**: Clone the repository into a clean directory and bring up the full local stack using only documented setup commands. Confirm secrets and local volumes are not committed.
- After **Phase 1**: Create two organizations and attempt cross-tenant access using both the API and the Node/Python runtime database roles. Confirm PostgreSQL RLS denies access even when a tenant predicate is accidentally omitted.
- After **Phase 2**: Trigger a test job from the React UI and observe `processing_jobs` transition `QUEUED → RUNNING → COMPLETED` through the Node worker → FastAPI → PostgreSQL round trip. Interrupt dispatch or repeat a job and verify no duplicate business effect occurs.
- After **Phase 4**: Upload a synthetic noisy PDF invoice via MinIO presigned URL, verify extracted fields and bounding/page references, inspect CER/WER and field-extraction results, correct a low-confidence field, confirm a product match, and verify `invoices` + `product_match_candidates` rows.
- After **Phase 5–6**: Compare forecasts with held-out actual demand, review an anomaly against its historical price basis, and inspect a supplier-risk prediction with its sample size and supporting metrics.
- After **Phase 7**: Run a full prediction workflow, inspect a draft recommendation's forecast distribution, lead-time assumptions, supplier-risk evidence, and cost breakdown; modify quantity, approve it, and run a policy simulation against fixed ROP/Min-Max baselines using identical demand paths.
- After **Phase 8**: Restore a database backup into a clean environment, run the full E2E suite, and capture a reproducible load-test report.


---

## Revision Notes (v1.2)

- Replaced "timeline-free" with soft time budgets, pre-approved cuts, checkpoints, and an overrun rule (see *Time Budgets and Cut Lines*).
- Added a recommended build order (0 → 1 → 2 → 3 → 5 → 6 → 7 → 4 → 8 → 9) so the core forecasting, optimization, and simulation value is reached before document intelligence.
- Added an early Python-only forecast and simulation spike (Step 3.5) to validate the generated data and the evaluation approach before building platform code.
- Fixed a data-flow gap: purchase orders, actual delivery outcomes, and supplier price history are now imported in Step 3.3. The PRD schema only holds a promised delivery date and last known price, so `purchase_deliveries` and `supplier_price_history` tables were added and the PRD schema should be updated to match.
- Extended the generator spec with an inventory ledger, stockout-censored demand, holiday and promotion calendars, promised versus actual delivery dates, ground-truth labels for rendered documents, and a small real or public invoice sample.
- Forecast outputs are now P05–P95 quantiles of cumulative demand per horizon, so lead-time demand quantiles can be interpolated instead of summing daily quantiles.
- Split Phase 8 into Part A (Should tier) and Part B (hardening), marked email notifications and Grafana dashboards as Could, and added Step 8.6 for portfolio packaging and demo hosting.
- PRD Section 5.9.2 should be aligned with Step 7.1 (the safety-stock method here is the authoritative one), and PRD Section 19 should reference this plan.

## Revision Notes (v1.1)

- Replaced machine-specific absolute file links with repository-relative links.
- Added PostgreSQL Row-Level Security as defense-in-depth for tenant-owned records, including role separation and transaction-local tenant context.
- Added phase exit criteria and made automated testing progressive from Phase 0/1 onward.
- Replaced the ambiguous OCR accuracy claim with separate CER/WER, structured field extraction, line-item, and arithmetic-consistency metrics.
- Reworked safety-stock planning around the demand-during-lead-time distribution, configured service level, and a documented statistical fallback; supplier late-risk is not directly added as inventory units.
- Clarified at-least-once queue delivery, duplicate outbox publication, idempotency, and durable PostgreSQL workflow state.
- Removed assumptions about the developer's current machine and added recommended tooling defaults.
- Clarified that the implementation plan is timeline-free and phase-gate driven.
