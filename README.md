# SupplySense — AI Procurement & Supplier Risk Intelligence Platform

SupplySense is a B2B multi-tenant SaaS procurement intelligence platform built from [SupplySense_PRD_v1_4_MERN_Python_AI.md](./SupplySense_PRD_v1_4_MERN_Python_AI.md).

We are building **MERN-first** (React, Express, Node.js, MongoDB/Mongoose, JavaScript ES modules) and layering on Redis/BullMQ queues, caching, email delivery, S3/MinIO object storage, and private Python FastAPI AI/ML services.

---

## Project Progress Tracker

### ✅ Built (MERN Foundation — Complete)

#### Architecture & Shared Packages
- [x] Active-only monorepo layout using npm workspaces (`apps/api`, `apps/web`, `packages/contracts`, `packages/utils`, `docs/`).
- [x] `@supplysense/utils`: integer minor-unit money math, currency formatting, inventory position (`onHand + incoming - reserved`), available-to-promise, stock status classification, deterministic reorder-point & risk-adjusted safety-stock helpers, MOQ/pack-size rounding, SKU & document identifier normalization, unit price normalization, and UTC late-delivery check with configurable grace days.
- [x] `@supplysense/contracts`: shared Zod request/validation schemas, domain enums, pagination schema, and configurable 4-role RBAC permission matrix (`admin`, `procurement_manager`, `inventory_manager`, `viewer`).

#### Backend (`apps/api` — Express.js + Mongoose + Zod + Swagger)
- [x] Environment validation (`src/config/env.js`), structured Pino logging with secret redaction, request correlation IDs, Helmet security headers, strict CORS, rate limiting, NoSQL injection key sanitization, centralized safe error handler, and OpenAPI/Swagger UI at `/api/docs`.
- [x] Complete PRD v1.4 MongoDB/Mongoose data model layer (`35` collections, including `quotations`) with tenant-scoped compound indexes, unique constraints, append-only ledgers (`inventoryMovements`, `auditLogs`), integer minor-unit money fields, and `scripts/sync-indexes.js`.
- [x] **Auth & Multi-Tenant Security** (`/api/v1/auth`): user registration + atomic organization + Admin membership + default warehouse creation in a MongoDB transaction, bcryptjs password hashing, short-lived Bearer JWT access token, `HttpOnly` refresh token cookie with rotation & replay/reuse revocation, logout, `/auth/me`, forgot/reset password flow (dev token returned only in non-production while email delivery is deferred).
- [x] **Organizations, Users & RBAC** (`/api/v1/organizations`, `/api/v1/users`): org settings (currency, timezone, grace period, risk thresholds), member listing/adding/role updates, profile & notification preferences, password change.
- [x] **Warehouses** (`/api/v1/warehouses`): full CRUD & soft-archive.
- [x] **Products & Matching** (`/api/v1/products`): canonical SKU CRUD & soft-archive, supplier-specific product offers (`supplierProducts`) with normalized unit pricing, deterministic token + structured-attribute product matching, labeled human match confirmation/rejection feedback, and transactional manual product merge with audit trail.
- [x] **Suppliers & Reliability** (`/api/v1/suppliers`): CRUD, server-computed delivery metrics (`onTimeRate`, `lateDeliveryRate`, `averageDelayDays`, `fulfillmentRate`, quality issues), risk summary with transparent `insufficient_data` state (`< 3` deliveries), and multi-supplier comparison per SKU.
- [x] **Inventory & Sales History** (`/api/v1/inventory`): balances with calculated incoming stock (from open confirmed/partial POs), Inventory Position, ATP, stock alerts (`out_of_stock`, `critical`, `low`, `approaching_reorder`, `overstock`), atomic transactional & idempotent stock movements, threshold updates, CSV/XLSX bulk import (`csv-parse` + `exceljs`) with per-row error reporting, and sales history CRUD/import (`available` / `stockout` / `unknown`).
- [x] **Procurement & Approvals** (`/api/v1/purchase-orders`, `/invoices`, `/deliveries`, `/recommendations`, `/simulations`):
  - PO creation with line-item minor-unit totals & enforced status transitions.
  - Invoices with duplicate detection (`org + supplier + normalized invoiceNumber`) & approval workflow.
  - Deliveries recorded transactionally (updates PO received quantities/status, evaluates late flag with grace period, optionally posts atomic inventory receipts, recomputes `supplierMetrics`, and triggers late-delivery notification).
  - Rule-based deterministic procurement recommendations (`source: 'rule_based_mern'`) with full human review/modify/approve/reject/defer workflow, approval audit trail, and optional automatic Draft PO creation inside a MongoDB transaction.
- [x] **Documents** (`/api/v1/documents`): dual-driver object storage (`@supplysense/storage` supporting `LocalStorageAdapter` with HMAC-signed short-lived upload tokens AND `S3StorageAdapter` with AWS SDK v3 presigned PUT/GET URLs for AWS S3, Cloudflare R2, Backblaze B2, and MinIO), path-traversal protection, single-pass SHA-256 + magic-byte validation for PDF/PNG/JPEG/XLSX/CSV (auto-deleting invalid/oversized S3 objects on complete), duplicate hash flagging, authorized streaming + `?mode=url` presigned GET downloads, per-document driver resolution (pre-existing `local` docs stay readable after switching to `s3`), manual extraction editing, and transactional approval creating a verified `Invoice` + `ProcessingJob` + `OutboxEvent`.
- [x] **Dashboard, Notifications, Audit & Jobs**: aggregated KPI/chart/alert/activity summary (`/api/v1/dashboard/summary`), deduplicated in-app notifications, append-only audit log API, and durable public `processingJobs` API (no Redis internals exposed).
- [x] **AI/BullMQ-Ready Endpoints (Honest Stubs)**: `/api/v1/forecasts`, `/api/v1/models/forecasting`, `/api/v1/anomalies`, `/api/v1/simulations`, and `/api/v1/assistant` backed by real MongoDB schemas; live LLM chat returns HTTP `503` (`AI_SERVICE_NOT_CONFIGURED`) and job triggers persist queued MongoDB `processingJobs` records (`202 Accepted`) awaiting BullMQ + Python AI services.
- [x] Idempotent synthetic demo seed script (`npm run seed`) with all 4 roles and realistic industrial data clearly marked as synthetic (fixed duplicate supplier-product modulo collision during Atlas seeding).
- [x] **Live MongoDB Atlas Verification**: synced indexes across all `35` Mongoose models (`npm run db:indexes`), seeded synthetic demo organization (`Meridian Industrial Supply (Synthetic Demo)`), and verified `200 OK` responses across `/health`, `/auth/login`, `/auth/me`, `/dashboard/summary`, `/inventory`, `/inventory/alerts`, `/products`, `/suppliers`, `/purchase-orders`, `/invoices`, `/deliveries`, `/recommendations`, `/documents`, `/notifications`, `/audit`, and `/jobs`.
- [x] **Layered Modular Refactor**:
  - Backend: centralized [routes/v1.js](apps/api/src/routes/v1.js), thin [app.js](apps/api/src/app.js), shared [serialize.js](apps/api/src/utils/serialize.js) & [tenantGuards.js](apps/api/src/utils/tenantGuards.js), `validateObjectIdParam`, clean `routes → controller → service` layering for `auth`, `documents`, and `dashboard`, and opt-in [dbHelper.js](apps/api/tests/dbHelper.js) so unit tests run in ~0.2s without starting MongoDB.
  - Frontend: centralized [endpoints.js](apps/web/src/api/endpoints.js) API map, [components/ui/index.js](apps/web/src/components/ui/index.js) barrel, reusable [useAsyncResource.js](apps/web/src/hooks/useAsyncResource.js) hook, and modular extracted modals/tabs for `Products`, `Suppliers`, `Inventory`, `Procurement`, and `Settings`.
  - Documented end-to-end request/data flow diagram in [architecture.md](docs/architecture.md).
- [x] **Complete MERN UI Controls & Gap-Audit Fixes**:
  - Products: `ProductDetailModal` (balances + **Supplier Offers / Pricing / Pack Qty / MOQ / Lead Time / Preferred editor + unlink**), `ProductFormModal` (Create/Edit + restore archived), `MergeProductsModal` (transactional merge with counts & archived-source guard), `MatchDescriptionModal`.
  - Suppliers: `SupplierFormModal` (Create/Edit + `active`/`inactive`/`archived`), show-archived toggle, Recompute Metrics button inside detail view.
  - Inventory: `EditThresholdsModal` (per-warehouse ROP, Safety Stock, Max Stock), `RecordSalesModal` (manual sales entry with `available`/`stockout`/`unknown`).
  - Procurement: `RecommendationReviewModal` (**Modify Qty/Supplier/Date** + Approve/Defer/Reject), multi-line `CreatePoModal` & `CreateInvoiceModal` (shared reusable `LineItemsEditor` with live subtotal/discount/tax/total preview), `PurchaseOrderDetailModal` (line items + received progress + totals), `InvoiceDetailModal` (`GET /api/v1/invoices/:id` with linked PO, GST/Tax ID, source document, approver name, line items, and inline Approve/Reject actions), full PO status buttons (`Mark Sent`, `Confirm`, `Cancel`), delivery status guard (`confirmed`/`partially_received` only) + cross-tenant product verification.
  - Security & hardening: rotated `JWT_ACCESS_SECRET` and `STORAGE_SIGNING_SECRET` to 384-bit CSPRNG values in local `.env` files, upgraded `multer` to `^2.5.0`, added dedicated `refreshLimiter` (`300 / 15m`) separate from brute-force `authLimiter` (`40 / 15m`) so normal reloads never trigger `429` logouts, and fixed `PageHeader` desktop button wrapping.
  - Documents, labels & auth polish: renamed `New Invoice` / `Create Supplier Invoice` → **`Record Supplier Invoice`**, promoted `LineItemsEditor` to shared [components/LineItemsEditor.jsx](apps/web/src/components/LineItemsEditor.jsx) (with `hydrateLineItems`) reused by PO, Invoice, and extracted [DocumentReviewModal.jsx](apps/web/src/features/documents/DocumentReviewModal.jsx), added transactional `POST /api/v1/documents/:id/reject` with status guards (`ALREADY_APPROVED`, `ALREADY_REJECTED`, `DOCUMENT_REJECTED`), Swagger docs, and UI reject flow, and migrated all remaining raw `apiRequest` calls in `AuthContext.jsx` to `authApi` (`0` raw calls remain outside `api/`).
  - Permanent Playwright E2E suite ([e2e/qa-suite.mjs](e2e/qa-suite.mjs), `npm run test:e2e`, `playwright-core` devDependency, `e2e/artifacts/` gitignored): `39/39` checks passed, `0` page errors, `0` failed requests, `0` horizontal/modal overflows across `1440×900`, `768×1024`, and `390×844` in Light & Dark modes (covering multi-line PO/Invoice/Document flows, Document Reject + read-only View, archive filters, movement/match badges, Supplier Detail PO/delivery tables, Simulation modal, `JobDetailModal` review/filter/cancel, Settings tabs, partial delivery + PO deep-link, and Viewer RBAC hiding).
  - Settings: `WarehousesTab` (Edit/Archive/Restore + default flag), `MembersTab` (inline Role & Status management + self-demote & self-suspend protection), `OrganizationTab` (Monthly Budget + Risk Thresholds), `AccountTab` (Profile Name + Notification Preferences).
  - **Full-Codebase Deep Audit & Bug-Fix Pass (Complete):**
    - Fixed Zod query-filter stripping across 10+ list routes (`paginationQuerySchema.passthrough()` + typed `listJobsQuerySchema`), unbreaking `includeArchived=true`, `status`, `jobType`, `supplierId`, `approvalStatus`, `entityType`, etc.
    - Built **`JobDetailModal.jsx`**, status/job-type filter bar, live SSE sync inside the open modal, and **`POST /api/v1/jobs/:id/cancel`** (`PERMISSIONS.JOBS_CANCEL`) on `JobsPage.jsx`.
    - Fixed `supplier-risk` worker metric alert bug (`metrics.deliveredOrders` instead of non-existent `totalDeliveries`, unified `mediumMax` default `0.5` across API/worker/UI).
    - Fixed `invoices.routes.js` populate typo (`document.processingStatus` instead of `status`), `queue.service.js` retry outbox payload preservation, cross-tenant ID validation on invoice creation & document extraction, finalized-document guard on `completeUpload`, `fulfillmentRate` all-cancelled edge case, `simulations` ID/date-range validation + SSE emit, `recommendations` action Zod validation, `inventory` CSV date & blank sales-qty guards, and `worker` `completed` job skip.
    - Fixed misleading badges (`InventoryPage` movement types & sales `unknown` availability, `ProductsPage` match attributes & `corrected` decision), `RecommendationReviewModal` toast typos (`deferred`/`rejected` + created PO #), `RecordDeliveryModal` remaining qty & reset, `ProductDetailModal` disabled supplier select during edit, `DocumentsPage` read-only `View` modal, `SuppliersPage` recent POs/deliveries + `Queue Refresh` button, `OverviewPage` clickable alerts + failed jobs card + `MERN + BullMQ Active` badge, `InventoryPage` / `AuthPages` `useSearchParams()`, `NotificationsPage` immediate bell badge sync, `IntelligencePages` Simulation modal + Anomaly `Dismiss` + honest Phase C copy, `AccountTab` email copy, `SettingsPage` error toast, and `swagger.js` full route coverage.
  - Updated Swagger spec for `DELETE /products/{id}/supplier-products/{offerId}` and `PATCH /inventory/balances/{id}/thresholds`; migrated last 2 auth forgot/reset calls to `authApi`.
- [x] Backend Jest + Supertest test suite (`20/20` tests across `3/3` suites: unit helpers, RBAC, refresh-token rotation & replay detection, cross-tenant isolation, NoSQL injection defense, idempotent movements, CSV import, PO → Delivery → Metrics, Recommendation approval → Draft PO, signed local + presigned S3 document uploads, magic-byte auto-delete, `?mode=url` presigned GET + streaming download, duplicate SHA-256 + invoice approval, query-filter passthrough, job cancel & retry payload preservation, invoice document populate, simulation guards, and cross-tenant invoice/document checks).

#### Frontend (`apps/web` — React 19 + Vite + React Router + Tailwind v4 + Recharts)
- [x] Equal-intent **Light & Dark themes** powered by `<meta name="color-scheme">`, zero-FOUC inline script, `light-dark()` CSS tokens (with `prefers-color-scheme` fallback), native scrollbar/control theming, 2-state quick toggle in top bar, and 3-state selector (`System` / `Light` / `Dark`) in Settings.
- [x] Accessible UI component library: native `<dialog>` modal with `showModal()`, `closedby="any"` fallback & scroll containment, `@container` responsive semantic `DataTable` with `<caption>` & `scope`, icon+text `StatusBadge`, skip link, keyboard-focus rings, `aria-live` toast notifications, and per-route document titles.
- [x] Complete pages for Overview (KPIs + 4 Recharts charts + alerts + activity), Inventory (Balances/Alerts/Movements/Sales + Movement & CSV Import modals), Products (Catalog + Match Description & Feedback), Suppliers (Directory + Detail modal + SKU Compare), Procurement (Recommendations Review + POs + Invoices + Deliveries), Documents (Signed Upload + Manual Review/Approve + Download), Forecasting / Price Intelligence / Simulations / AI Assistant (honest pending-AI states + job queueing), Jobs, Notifications, Auth (Login/Register/Forgot/Reset), and Settings (Appearance, Organization, Warehouses, Members, Audit Logs, Account).
- [x] Frontend Vitest + React Testing Library tests (`9/9`) for theme switching, accessible `DataTable`, `StatusBadge`, currency formatting, `PurchaseOrderDetailModal`, `InvoiceDetailModal`, `LineItemsEditor`, `hydrateLineItems`, `DocumentReviewModal`, and `JobDetailModal`.

---

### 🔄 In Progress
- [ ] Optional polish: upgrade `recharts` (`v2` → `v3`), address npm audit advisories, initialize Git repository (`git init`), and switch Redis Cloud eviction policy to `noeviction`.

---

### ⏳ Remaining (Planned Later Phases from PRD v1.4)

#### Phase B — Queues, Caching & Object Storage
- [x] **Redis + BullMQ Worker & Transactional Outbox (`packages/queue`, `apps/worker`)**:
  - Shared `@supplysense/queue` package defining all 11 canonical queues (`document-processing`, `product-matching`, `forecasting`, `price-anomaly-detection`, `supplier-risk`, `procurement-optimization`, `llm-report-generation`, `notifications`, `data-import`, `simulation`, `model-monitoring`), `OUTBOX_EVENT_TO_QUEUE` routing, `redis://` + `rediss://` TLS connection factory (Redis Cloud / Upstash ready), colon-safe `buildBullmqJobId`, and credential-redacted logging.
  - Upgraded `outboxEvents` schema with atomic claim locking (`status`: `pending`/`processing`/`published`/`dead_letter`, `lockedAt`, `lockedBy`, `nextAttemptAt`, `maxAttempts`, `lastError`).
  - Built `apps/worker` with dependency-injectable `outboxDispatcher` (atomic multi-worker claims, stale-lock recovery, exponential backoff, dead-lettering), shared `runJobLifecycle` wrapper, real MERN handlers (`document-processing`, `procurement-optimization`, `supplier-risk`, `notifications`, `data-import`), honest `pending_ai_phase` handlers for the 6 ML queues, optional health server (`WORKER_HEALTH_PORT`), and graceful `SIGINT`/`SIGTERM` shutdown.
  - Wired API routes via `apps/api/src/services/queue.service.js`: `documents`, `forecasts`, `anomalies`, `simulations`, `recommendations/generate` (`async: true`), `POST /suppliers/:id/metrics/refresh`, and `POST /jobs/:id/retry` (`job.retry.requested`), plus `/api/v1/health` queue status reporting.
  - Scripts: `npm run dev:worker`, `npm run start:worker`, `npm run dev:all`, `npm run test:queue`, `npm run test:worker`.
  - *To run live against hosted Redis:* add `REDIS_URL=rediss://default:<password>@<host>:<port>` to `.env`, then run `npm run dev:all` (or `npm run dev:worker`).
- [x] **Short-lived Redis caching** (`packages/queue/src/cache.js`, `apps/api/src/services/cache.service.js`, `apps/api/src/middleware/cacheInvalidation.js`): tenant-scoped `45s` TTL cache on `GET /api/v1/dashboard/summary` with `X-Cache: HIT | MISS | BYPASS`, optional `?refresh=true`, fail-open fallback to MongoDB, automatic post-write invalidation on mutating domain routes, and worker invalidation on terminal job states.
- [x] **Server-Sent Events (SSE) for real-time job progress updates** (`packages/queue/src/events.js`, `apps/api/src/services/jobStream.service.js`, `GET /api/v1/jobs/stream`): single shared Redis Pub/Sub subscriber per API process (tenant-scoped channels, in-process fallback when Redis is absent), Bearer-authenticated streaming fetch client with auto-refresh & exponential reconnect (`apiEventStream`), live connection badge + accessible `<progress>` bar on `JobsPage.jsx`, and worker/outbox progress broadcasting.
- [x] **Email delivery service (`packages/email`)**: pluggable `console` dev mode + `smtp` (**Nodemailer**) provider driven by the `notifications` BullMQ queue via transactional outbox. Branded XSS-safe HTML + plain-text templates for **password resets**, **organization invites**, and **critical stock / late-delivery alerts** (strictly honoring each user's `notificationPreferences.email` + category opt-in toggles; `devResetToken` / `temporaryPassword` remain non-production only). Scripts: `npm run test:email`.
- [x] **S3 / MinIO Object Storage (`packages/storage`)**: modular `@supplysense/storage` workspace package (`LocalStorageAdapter` + `S3StorageAdapter` via AWS SDK v3 with `requestChecksumCalculation: 'WHEN_REQUIRED'` and `responseChecksumValidation: 'WHEN_REQUIRED'` for Cloudflare R2, Backblaze B2, MinIO, and AWS S3 compatibility). Supports direct browser presigned PUT uploads, single-pass server-side stream inspection (size, SHA-256, 4 KB magic-byte peek) with automatic S3 cleanup on invalid/oversized files, `?mode=url` presigned GET downloads (falling back to streaming on `local`), `S3` driver badge in Documents UI, credential redaction in API/worker logs, fail-fast env validation, and backward-compatible per-document driver resolution across API and Worker so legacy `local` documents stay readable after switching to `STORAGE_DRIVER=s3`. Scripts: `npm run test:storage`.

#### Phase C — Python AI/ML Services (`ai-services/` — Standalone-First, `uv`, Python 3.12)
- [x] **Python AI Project Skeleton (`ai-services/`)**: pinned Python 3.12 via `uv` (`pyproject.toml` + `uv.lock`), Pydantic Settings (`app/core/`), Decimal `ROUND_HALF_UP` minor-unit math/normalizer/SHA-256 helpers (`app/common/`), and Pydantic v2 OCR/layout contracts (`app/schemas/document_ocr.py`).
- [x] **Synthetic Data & Sample Document Generator (`datasets/generator/`)** — [docs/data-generation.md](docs/data-generation.md): deterministic seeded generator (`smoke`, `model`, `load` profiles). `model` (`seed=42`) emits 250 SKUs, 20 suppliers (incl. cold-start), 584 multi-currency offers, 551,880 daily sales rows (36 months), 3,400 POs / 7,363 PO lines, 3,232 deliveries, 3,032 invoices, 420 quotations, separate anti-leakage `labels/` (244 true price anomalies + 616 hard negatives + stockout uncensored demand), 1,000 labeled product-matching pairs, and 64 multi-layout sample docs (PDF digital/hybrid/mild/heavy, PNG, JPEG, CSV, XLSX + prompt-injection & duplicate SHA-256 fixtures).
- [x] **Document OCR & Layout Extraction (`ai-services/app/document_ai/`)** — [docs/ai-pipeline.md](docs/ai-pipeline.md): standalone hybrid `PyMuPDF` + pluggable OCR (`RapidOCR` PP-OCRv4 ONNX default on macOS/CPU, `PaddleOCR` Linux extra, `pytesseract` fallback) + OpenCV preprocessing (EXIF, upscale, projection-profile deskew, CLAHE, bilateral denoise) + reading-order clustering, semantic region classification, vector/geometry table reconstruction, raw KV pair extraction, native CSV/XLSX reader, magic-byte validation, prompt-injection warning flags, and interactive HTML visual inspector (`ai-services/eval_reports/ocr_inspector.html`).
  - *Measured 64-doc benchmark:* **100.0%** Critical Value / Table Row / Table SKU / KV Key / Prompt-Injection Recall, **0.07%** no-space CER (`2.65%` raw CER due to RapidOCR `ch_PP-OCRv4_rec` Latin spacing), **0.02°–0.03°** skew error, **7× CER reduction** from preprocessing on heavy scans (`32.9% → 4.7%`), `17/17` `pytest`, `ruff` clean, `17/17` Playwright live inspector + Node magic-byte parity checks.
- [ ] **Structured NLP Entity Extraction** (next chunk): typed extraction of all 4 doc types into `documents.extraction` with field-level confidence & page refs.
- [ ] **Product Matching**: `Sentence Transformers` (`all-MiniLM-L6-v2`) embeddings + MongoDB Vector Search (`$vectorSearch`) or tenant-scoped cosine-similarity fallback.
- [ ] **Demand Forecasting**: seasonal-naive, moving-average, exponential-smoothing baselines + global `XGBoost` quantile regression (`P10`/`P50`/`P90`) with quantile-crossing checks & time-based backtesting.
- [ ] **Price Anomaly Detection**: scikit-learn `IsolationForest` + robust IQR/median baselines.
- [ ] **Supplier Delivery Risk**: `XGBoost` classifier vs calibrated `LogisticRegression` baseline with point-in-time features.
- [ ] **Procurement Optimization**: Google OR-Tools LP/MIP/CP solver with independent hard-constraint validation & uncertainty-aware safety stock.
- [ ] **Policy Simulation Engine**: day-by-day no-look-ahead backtest harness (`fixed ROP` / `min-max` vs SupplySense).
- [ ] **LLM Explanations & AI Procurement Assistant**: Python LLM SDK adapter + numeric-grounding verifier + tenant-scoped RAG tools.
- [ ] **Model Monitoring & Retraining**: champion/challenger promotion, MongoDB model registry runs, scheduled forecast-vs-actual snapshots.
- [ ] **FastAPI & BullMQ Integration**: versioned JSON Schema / OpenAPI contract sync (`Node <-> Python`) and resilient authenticated internal `ai-client` once standalone models are verified.

#### Phase D — Production Hardening, Testing & DevOps
- [x] Playwright end-to-end suite (`npm run test:e2e`, `e2e/qa-suite.mjs`).
- [ ] k6 / Locust load tests against Targets (p95 read `< 500ms`, dashboard `< 2s`).
- [ ] Dockerfiles, `docker-compose.yml` (Redis, MinIO, workers, Python AI services), GitHub Actions CI/CD.
- [ ] Prometheus/Grafana metrics & OpenTelemetry distributed tracing.
- [ ] Security audit, automated backup/restore docs, and deployment.

---

## Folder Structure

```text
Supply Sense/
├── package.json                  # npm workspaces root & scripts
├── .nvmrc                        # Node.js 22
├── README.md                     # This progress tracker & setup guide
├── docs/
│   └── architecture.md           # MERN architecture & later BullMQ/AI extension seams
├── packages/
│   ├── utils/                    # @supplysense/utils (money, inventory, dates, normalize)
│   ├── contracts/                # @supplysense/contracts (shared Zod schemas, enums, RBAC)
│   ├── queue/                    # @supplysense/queue (11 BullMQ queues, Redis, cache, SSE events)
│   ├── email/                    # @supplysense/email (console + Nodemailer SMTP, XSS-safe templates)
│   └── storage/                  # @supplysense/storage (local disk + AWS SDK v3 S3/R2/B2/MinIO)
├── e2e/
│   └── qa-suite.mjs              # Permanent Playwright E2E browser suite (39 checks)
└── apps/
    ├── api/                      # @supplysense/api (Express.js, Mongoose, Swagger, Jest)
    │   ├── scripts/              # seed.js, sync-indexes.js
    │   ├── src/
    │   │   ├── config/           # env.js, logger.js, swagger.js
    │   │   ├── database/         # connection.js + 34 Mongoose models
    │   │   ├── middleware/       # auth, rbac, validate, sanitize, rateLimit, cacheInvalidation, errors
    │   │   ├── services/         # storage/, audit, notification, queue, cache, jobStream, csvParser
    │   │   ├── utils/            # AppError, asyncHandler, pagination, serialize, tenantGuards, tokens, fileValidation
    │   │   └── modules/          # auth, organizations, users, warehouses, products,
    │   │                         # suppliers, inventory, procurement, documents, dashboard,
    │   │                         # forecasts, anomalies, assistant, notifications, audit, jobs
    │   └── tests/                # Jest + Supertest + mongodb-memory-server replica set
    ├── worker/                   # @supplysense/worker (outbox dispatcher + 11 BullMQ processors)
    │   ├── src/                  # config, outbox, processors (handlers + shared lifecycle), worker.js
    │   └── tests/                # node:test unit tests (7 tests)
    └── web/                      # @supplysense/web (React 19, Vite, Tailwind v4, Recharts)
        └── src/
            ├── api/              # Fetch client (auto refresh + SSE stream) & endpoints map
            ├── components/       # ui/ (primitives, DataTable, Modal), LineItemsEditor, layout/
            ├── context/          # AuthContext, ThemeContext, ToastContext
            ├── features/         # Domain pages & modals (incl. jobs/JobDetailModal.jsx)
            ├── hooks/            # useAsyncResource, useDocumentTitle, useDebounce
            ├── utils/            # Formatting helpers
            └── __tests__/        # Vitest + React Testing Library tests (9 tests)
```

> Note: `infrastructure/` is intentionally omitted until Phase D begins. `ai-services/` and `datasets/generator/` currently hold verified standalone Phase C Chunk 1 modules; integration with `apps/api` and `apps/worker` happens after standalone model verification.

---

## Local Setup & Running

### Prerequisites
- **Node.js 22 LTS** (or `>= 20`) and **npm**
- **MongoDB Atlas** URI (replica set enabled by default for multi-document transactions)

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment
Create `.env` (worker/root) and `apps/api/.env` with your real credentials (never commit `.env` files):
- `MONGODB_URI` — your MongoDB Atlas connection string
- `JWT_ACCESS_SECRET` — strong random 32+ char string
- `STORAGE_SIGNING_SECRET` — strong random 32+ char string
- `REDIS_URL` — optional hosted Redis URL (`rediss://...`) for BullMQ, caching, and SSE
- `EMAIL_DRIVER` — `console` (default dev) or `smtp` (with `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`)

#### Optional: S3 / Cloudflare R2 / Backblaze B2 / MinIO Object Storage
Leave `STORAGE_DRIVER=local` (default) for local disk storage, or switch both `.env` (worker) and `apps/api/.env` (API) to `s3`:
```env
STORAGE_DRIVER=s3
S3_BUCKET=<your-bucket-name>
S3_REGION=auto
S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
S3_ACCESS_KEY_ID=<your-access-key-id>
S3_SECRET_ACCESS_KEY=<your-secret-access-key>
S3_FORCE_PATH_STYLE=false
S3_PRESIGN_EXPIRES_SECONDS=600
```
- **Cloudflare R2** uses `S3_REGION=auto` (auto-inferred when omitted) and `S3_FORCE_PATH_STYLE=false`.
- **MinIO** (local Docker `http://127.0.0.1:9000`) auto-infers `S3_FORCE_PATH_STYLE=true`.
- **Bucket CORS** (required for browser direct presigned `PUT` uploads from `http://localhost:5173`): allow methods `PUT`, `GET`, `HEAD`, header `Content-Type`, and expose header `ETag`.
- Existing `storageDriver: "local"` documents remain readable/downloadable after switching to `s3`.

### 3. Sync Indexes & Seed Synthetic Demo Data (Optional)
```bash
npm run db:indexes
npm run seed
```
Demo login accounts created by `npm run seed` (password: `Demo@1234`, clearly labeled synthetic data):
| Role | Email |
|---|---|
| Admin | `admin@supplysense.demo` |
| Procurement Manager | `procurement@supplysense.demo` |
| Inventory Manager | `inventory@supplysense.demo` |
| Viewer | `viewer@supplysense.demo` |

### 4. Start API & Frontend Together
```bash
npm run dev
```
- **Web App:** http://localhost:5173
- **API Base:** http://localhost:4000/api/v1
- **Health Check:** http://localhost:4000/api/v1/health
- **Swagger UI:** http://localhost:4000/api/docs

### 5. Run Tests & Production Build
```bash
npm run lint         # Syntax check across email, storage, queue, worker, api, and web
npm run test:email   # Email templates, console & SMTP socket tests (4 tests)
npm run test:storage # Local + S3 adapter unit & real SigV4 HTTP wire tests (5 tests)
npm run test:queue   # BullMQ queue/cache/event helpers (7 tests)
npm run test:worker  # Outbox dispatcher & processor lifecycle tests (7 tests)
npm run test:api     # Jest + Supertest against mongodb-memory-server replica set (20 tests)
npm run test:web     # Vitest + React Testing Library (9 tests)
npm run build        # Vite production build for apps/web
npm run test:e2e     # Playwright headless Chrome E2E suite (39 checks)

# Phase C Standalone Python AI (Chunk 1: Generator + Document OCR & Layout)
uv sync --directory ai-services --extra data --extra ocr --extra dev
ai-services/.venv/bin/python -m datasets.generator --profile model --seed 42
ai-services/.venv/bin/python -m app.document_ai.evaluation.runner --ablation
ai-services/.venv/bin/ruff check --config ai-services/pyproject.toml ai-services/app ai-services/tests datasets/generator
ai-services/.venv/bin/pytest -c ai-services/pyproject.toml ai-services/tests
node e2e/ocr-inspector.mjs  # Playwright live OCR inspector + 64-doc Node magic-byte parity
```
