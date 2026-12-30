# SupplySense MERN Architecture & Data Flow

This document explains how requests and data flow through the refactored SupplySense MERN codebase and where BullMQ, Redis caching, S3/MinIO, and Python AI/ML services plug in later.

## End-to-End Request & Data Flow

```mermaid
flowchart LR
  UI["React Feature Page\n(apps/web/src/features/*)"] --> API["Centralized API Map\n(apps/web/src/api/endpoints.js)"]
  API --> Client["Auth Fetch Client\n(auto refresh + Bearer JWT)"]
  Client --> Router["Express v1 Router\n(apps/api/src/routes/v1.js)"]
  Router --> MW["Middleware Chain\n(correlationId → auth → rbac → Zod validate)"]
  MW --> Routes["Domain Routes\n(*.routes.js)"]
  Routes --> Ctrl["Controller\n(*.controller.js)"]
  Ctrl --> Svc["Domain Service\n(*.service.js + withTransaction)"]
  Svc --> DB["MongoDB Atlas\n(34 Mongoose Models + outboxEvents)"]
  DB --> Dispatch["Outbox Dispatcher\n(apps/worker/src/outbox)"]
  Dispatch --> Redis["Redis / BullMQ\n(11 Canonical Queues)"]
  Redis --> Workers["BullMQ Workers\n(apps/worker/src/processors)"]
  Workers --> DB
```

## Module Structure

### Backend (`apps/api/src/`)
- **`app.js`**: Middleware pipeline only (security headers, CORS, JSON parser, NoSQL key sanitizer, Swagger UI, `/api/v1` mount, centralized error handler).
- **`routes/v1.js`**: Single table of all `/api/v1` resource mounts.
- **`utils/serialize.js`**: Shared `toPublicDoc`, `toPublicList`, `formatPopulatedRef`, `toPublicUser`, `toPublicOrganization`.
- **`utils/tenantGuards.js`**: Shared `assertObjectId`, `findTenantEntityOrThrow`, `assertAllExistInOrg` guaranteeing tenant isolation.
- **`middleware/validate.js`**: Zod body/query/params validator, `validateObjectIdParam`, and recursive MongoDB `$`/`.` operator rejection.
- **`modules/<domain>/`**:
  - Major transactional modules (`auth`, `documents`, `dashboard`) follow strict `routes → controller → service` layering.
  - Reusable domain services (`inventory.service.js`, `procurement.service.js`, `products.service.js`, `suppliers.service.js`) encapsulate all business logic, calculations, and MongoDB multi-document transactions.
- **`tests/dbHelper.js`**: Opt-in `MongoMemoryReplSet` fixture so pure unit tests (`utils.test.js`) run in milliseconds without starting MongoDB.

### Frontend (`apps/web/src/`)
- **`api/endpoints.js`**: Single readable directory of every API call grouped by domain (`authApi`, `productsApi`, `inventoryApi`, `procurementApi`, `documentsApi`, etc.).
- **`components/ui/index.js`**: Shared accessible UI primitives barrel (`Button`, `Card`, `DataTable`, `Modal`, `StatusBadge`, `Tabs`, `Field`, etc.).
- **`hooks/useAsyncResource.js`**: Reusable async state/error/reload hook.
- **`features/<domain>/`**: Focused pages paired with extracted modal/tab components (`RecordMovementModal`, `ImportDataModal`, `RecommendationReviewModal`, `CreatePoModal`, `RecordDeliveryModal`, `AppearanceTab`, `OrganizationTab`, `WarehousesTab`, `MembersTab`, `AccountTab`).

## Core Guarantees
1. **Tenant Isolation:** `authenticate` verifies the JWT **and** resolves the active `OrganizationMember` from MongoDB. Client-supplied `organizationId` is never trusted.
2. **Monetary Precision:** Authoritative money values use integer minor units (`*Minor`) + ISO 4217 `currency`.
3. **Transactions:** `withTransaction` wraps org registration, inventory movements, deliveries, document approval, recommendation decisions, and product merges.
4. **Equal-Intent Light & Dark Themes:** `<meta name="color-scheme" content="light dark">` + CSS `light-dark()` design tokens + 2-state header toggle + 3-state Settings selector.

## Phase B — Queues & Background Worker (`packages/queue`, `apps/worker`)
- **`packages/queue` (`@supplysense/queue`):** Shared registry of all 11 canonical queue names, `OUTBOX_EVENT_TO_QUEUE` routing map, BullMQ-safe `redis://` / `rediss://` (TLS) connection factory (`maxRetriesPerRequest: null`, `enableReadyCheck: false`, credential redaction), colon-safe `buildBullmqJobId`, and idempotent `enqueueQueueJob` / `closeAllQueues`.
- **`apps/api/src/services/queue.service.js`:** Writes `ProcessingJob` + `OutboxEvent` atomically inside MongoDB transactions (`enqueueJobWithOutbox`, `enqueueRetryOutbox` — preserving original outbox payload parameters on retry) across documents, forecasts, anomalies, simulations, async recommendations (`async: true`), supplier metrics refresh (`POST /suppliers/:id/metrics/refresh`), job retries (`POST /jobs/:id/retry`), and manual cancellations (`POST /jobs/:id/cancel` with `PERMISSIONS.JOBS_CANCEL`).
- **`apps/api/src/modules/jobs/` & `apps/web/src/features/jobs/`:** `GET /api/v1/jobs` validates typed `status` & `jobType` filters (`listJobsQuerySchema`); `JobsPage.jsx` pairs filter controls and live SSE progress streaming with `JobDetailModal.jsx` (full metadata, duration, correlation ID, error code, entity deep-link, live SSE sync, Retry/Cancel actions).
- **`apps/worker/src/outbox/outboxDispatcher.js`:** Multi-worker-safe atomic claim loop (`status: pending | processing | published | dead_letter`), stale-lock recovery, exponential retry backoff (2s → 60s cap), dead-letter handling (`OUTBOX_DISPATCH_EXHAUSTED`), and dynamic `job.retry.requested` routing.
- **`apps/worker/src/processors/`:** Shared `runJobLifecycle` wrapper (progress sync, cancellation skip, retry vs final dead-letter audit log, credential redaction) + real MERN processors (`document-processing`, `procurement-optimization`, `supplier-risk`, `notifications`, `data-import`) + honest `pending_ai_phase` handlers for Phase C queues (`product-matching`, `forecasting`, `price-anomaly-detection`, `llm-report-generation`, `simulation`, `model-monitoring`).

## Extension Seams for Next Phases
- **Object Storage (`@supplysense/storage`):** Dual-driver architecture supporting `LocalStorageAdapter` (HMAC-signed upload tokens) and `S3StorageAdapter` (AWS SDK v3 presigned `PUT`/`GET` with `WHEN_REQUIRED` checksum settings for R2, B2, MinIO, and AWS S3 compatibility).
  - **Per-Document Driver Resolution:** Both API (`apps/api/src/services/storage/storageAdapter.js` via `getStorageAdapterForDriver(doc.storageDriver)`) and Worker (`apps/worker/src/worker.js` via `getStorageForDriver`) cache adapters by driver so pre-existing `local` documents remain readable after switching `STORAGE_DRIVER=s3`.
  - **Upload Integrity & Auto-Cleanup:** On `POST /api/v1/documents/:id/upload/complete`, the server performs a single-pass stream inspection (`inspectUploadedObject`) to compute exact byte size, SHA-256 checksum, and first-4 KB magic bytes; oversized or spoofed S3 objects are auto-deleted and marked `processingStatus: 'failed'`.
  - **Download Modes:** `GET /api/v1/documents/:id/download` streams safely with `nosniff` by default, or returns a short-lived presigned S3 URL JSON payload with `?mode=url` (falling back to `{ mode: 'stream' }` on `local`).
- **Email Delivery:** `packages/email` (`@supplysense/email`) provides branded XSS-safe HTML + plain-text templates (`password_reset`, `org_invite`, `alert`) with pluggable `console` (dev) and `smtp` (Nodemailer) providers. Driven asynchronously by the `notifications` BullMQ queue (`apps/worker/src/processors/handlers/operations.processor.js`); password resets & org invites always deliver, while operational alerts fan out strictly after transaction commit to active members opted into `notificationPreferences.email` and the matching category toggle.
- **Python AI/ML:** Implement private FastAPI services (`ai-services/`) and call them from the existing Node.js BullMQ workers in `apps/worker/src/processors/handlers/`; persist validated outputs into existing MongoDB collections (`demandForecasts`, `priceAnomalies`, `supplierRiskPredictions`, `simulationRuns`, `modelVersions`).

## Caching & Real-Time SSE Streaming
- **Redis Caching:** `packages/queue/src/cache.js` + `apps/api/src/services/cache.service.js` cache `/api/v1/dashboard/summary` per tenant (`ss:cache:org:<orgId>:dashboard:summary`, `45s` TTL, `X-Cache` header), failing open to MongoDB on errors and auto-invalidating via `invalidateDashboardOnWrite` middleware + worker completion hooks.
- **SSE Live Jobs:** `GET /api/v1/jobs/stream` uses a single shared Redis Pub/Sub subscriber (`apps/api/src/services/jobStream.service.js`) subscribing lazily to `ss:events:jobs:org:<orgId>`. The frontend (`apiEventStream` in `apps/web/src/api/client.js`) streams via `fetch()` with Bearer JWT + silent refresh + exponential reconnect.

## Phase C — Standalone Python AI/ML Modules (`ai-services/`, `datasets/`)
Per the standalone-first strategy, Phase C models are built, benchmarked, and verified outside `apps/api` and `apps/worker` before wiring FastAPI + BullMQ HTTP calls:
- **Python Environment:** `ai-services/` managed by `uv` pinned to **Python 3.12** (compatible across macOS Apple Silicon and Linux Docker) with optional extras (`data`, `ocr`, `tesseract`, `paddle` on Linux, `dev`).
- **No Direct DB / Queue Access:** Python modules remain stateless/library-first; Express/Node retains sole ownership of MongoDB, tenant isolation, and BullMQ orchestration.
- **Chunks 1 & 2 Complete & Connected:**
  - `datasets/generator/`: deterministic multi-year synthetic procurement dataset & multi-layout sample document generator — see [docs/data-generation.md](./data-generation.md).
  - **Chunk 1 (OCR & Layout):** `ai-services/app/document_ai/` + FastAPI (`POST /api/v1/document-ai/ocr`, `X-Service-Token`, auto-loads `rapidocr_en_ppocrv4_onnx` when installed under `ai-services/.models/rapidocr/`) — see [docs/ai-pipeline.md](./ai-pipeline.md).
  - **Chunk 2 (Structured NLP + Auto-Fill + Gap Fixes):** `ai-services/app/document_ai/extraction/` + FastAPI (`POST /api/v1/document-ai/extract`, `POST /api/v1/document-ai/ocr-and-extract`) + Node tenant-scoped resolver (`apps/api/src/services/documentEntityResolver.service.js`, incl. candidate suggestions & `poMatch` diagnostics) + `POST /api/v1/documents/:id/extraction/auto-fill`.
  - Wired end-to-end via `@supplysense/contracts`, `apps/api/src/services/aiClient.service.js`, `Document.ocr` (separate from `Document.extraction`), `apps/worker/src/processors/handlers/document.processor.js`, live SSE updates on `DocumentsPage.jsx`, and `DocumentReviewModal.jsx` + `QuickCreateCards.jsx` (inline RBAC-gated Quick-Add Supplier/Product, "Did you mean?" pills, Delivery Receipt Challan # input, override persistence, and `OcrResultsPanel.jsx`).
- **Completed AI Chunks:** Document OCR & Layout (`rapidocr_en_ppocrv4_onnx` + PyMuPDF + openpyxl), Structured NLP Entity Extraction + Tenant-Scoped Auto-Fill, and Hybrid Semantic Product Matching (`all-MiniLM-L6-v2` 384-dim embeddings cached on `Product.embedding`, conflict vetoes incl. `product.specifications`, BullMQ `product-matching` worker, atomic sibling row cleanup on review, per-org active-learning feedback via `ProductMatchFeedback` + stateless `LogisticRegression` weights in `ProductMatchModelState`, closed OCR/NLP feedback loop with `Learned match` + `From Doc` conflict surfacing, threadpool-isolated FastAPI endpoints, atomic `$inc` model versioning, `mergeCanonicalProducts` feedback/candidate consolidation, and non-clobbering live SSE modal refresh) — see [docs/ai-pipeline.md](./ai-pipeline.md).
- **Upcoming Chunks:** Demand Forecasting (`XGBoost` quantiles) → Price Anomaly Detection (`IsolationForest`) → Supplier Delivery Risk → OR-Tools Optimization → Policy Simulation → LLM Explanations / RAG Assistant.
