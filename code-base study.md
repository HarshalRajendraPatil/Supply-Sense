# SupplySense — Complete File-by-File Codebase Study Roadmap

> **Purpose:** You just cloned this repo and want to know **exact reading order**—which file to open first, which next, what each file contains at a glance, what to look for while reading it, and how it connects to the next file—covering **all 234 git-tracked files** in the repository.
>
> **How to use this guide:** Do **not** read every file like a novel or memorize line-by-line logic. Instead, open files in the exact order below, spend 1–5 minutes per file checking its **exports, imports, shapes, and boundaries**, and tick the checkboxes as you go. Every file is linked directly so you can click straight into it.

---

## High-Level Study Map (The Order of Layers)

Reading a monorepo **bottom-up** (shared pure code → backend core → data models → services → modules → worker → frontend shell → frontend features → tests) prevents constant jumping back and forth because every file you open only imports from files you have already seen.

```mermaid
flowchart TD
  P0["Phase 0: Root & Docs (8 files)"] --> P1["Phase 1: packages/utils (8 files)"]
  P1 --> P2["Phase 2: packages/contracts (15 files)"]
  P2 --> P3["Phase 3: packages/storage, email, queue (23 files)"]
  P3 --> P4["Phase 4: API Boot, Config, Utils & Middleware (24 files)"]
  P4 --> P5["Phase 5: Mongoose Models - 35 collections (36 files)"]
  P5 --> P6["Phase 6: API Shared Services (8 files)"]
  P6 --> P7["Phase 7: API Domain Modules (31 files)"]
  P7 --> P8["Phase 8: API Scripts & Tests (7 files)"]
  P8 --> P9["Phase 9: Background Worker (12 files)"]
  P9 --> P10["Phase 10: Web Shell, API Client, Context & UI (21 files)"]
  P10 --> P11["Phase 11: Web Feature Pages & Modals (38 files)"]
  P11 --> P12["Phase 12: Web Tests & E2E Suite (3 files)"]
  P12 --> P13["Phase 13: End-to-End Data-Flow Tracing Drills"]
```

> [!TIP]
> **Watch out for 4 places where docs slightly lag behind the live code** (good to know before you start):
> 1. `README.md` says there are `34` Mongoose models, but `apps/api/src/database/models/` actually has **35 models** (`quotation.model.js` was added later) + `index.js` = 36 files.
> 2. `apps/api/src/services/storage/localStorageAdapter.js` is now just a 2-line compatibility re-export from `@supplysense/storage`.
> 3. `apps/worker/src/worker.js` does **not** statically import `@supplysense/api/*` at the top of the file—it loads env first and uses dynamic `import(...)` via the `exports` map in `apps/api/package.json`.
> 4. Only `auth`, `documents`, and `dashboard` use the full `routes → controller → service` split; other API modules use `routes → service` or query Mongoose models directly in `*.routes.js`.

---

## Suggested Study Schedule (Optional Pacing)

- **Day 1 — Foundations:** Phases 0, 1, 2, 3 (repo layout, domain rules, contracts, infra packages)
- **Day 2 — Backend Skeleton & Schema:** Phases 4, 5, 6 (Express pipeline, 35 models, shared services)
- **Day 3 — Backend Workflows & Worker:** Phases 7, 8, 9 (all API modules, scripts, tests, BullMQ worker)
- **Day 4 — Frontend & End-to-End Flows:** Phases 10, 11, 12, 13 (React app, modals, tests, E2E, tracing drills)

---

## Phase 0 — Orientation & Repository Map (8 files)

Start at the repository root before opening any source file. Goal: understand what workspaces exist, what commands run them, and the business vocabulary used everywhere in code.

- [ ] **1.** [.nvmrc](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/.nvmrc) *(1 line)* — Tells you the Node.js major version the repo targets (`22`).
- [ ] **2.** [.gitignore](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/.gitignore) *(16 lines)* — Shows which folders are generated/local-only (`.env` files, `apps/api/storage/`, `e2e/artifacts/`). Knowing this stops you from hunting for missing files.
- [ ] **3.** [package.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/package.json) *(38 lines)* — **Critical map.** Look at `workspaces` (`packages/*`, `apps/*`), `type: "module"` (ESM everywhere), and every `scripts` entry (`dev`, `dev:all`, `seed`, `db:indexes`, `test:*`, `lint`).
- [ ] **4.** [package-lock.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/package-lock.json) — *Skip reading.* Just note it's the single npm-workspace lockfile at the root.
- [ ] **5.** [README.md](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/README.md) *(226 lines)* — Read the Progress Tracker, Folder Structure, Local Setup, and Demo Accounts table to learn what is **built** vs. **Phase C planned** (honest AI stubs).
- [ ] **6.** [overview.md](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/overview.md) *(323 lines)* — Plain-English owner's manual & business glossary (SKU, canonical product, pack quantity, ATP, reorder point, minor units). Read this before touching domain files so variable names immediately make sense.
- [ ] **7.** [docs/architecture.md](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/docs/architecture.md) *(65 lines)* — Bookmark this page. Study the Mermaid request/data-flow diagram and the sections on core guarantees, BullMQ/outbox, storage, email, caching, and SSE.
- [ ] **8.** [SupplySense_PRD_v1_4_MERN_Python_AI.md](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/SupplySense_PRD_v1_4_MERN_Python_AI.md) *(3,632 lines)* — **Do not read cover-to-cover.** Scan the Table of Contents and Version 1.4 summary only; treat it as a reference spec when you wonder *why* a schema or future Python seam exists.

---

## Phase 1 — Zero-Dependency Domain Math & Rules (`packages/utils`, 8 files)

Read this package first because **API, Worker, and Web all import it**, and it has zero external dependencies.

- [ ] **9.** [packages/utils/package.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/utils/package.json) — Confirm package name (`@supplysense/utils`) and single entry point (`src/index.js`).
- [ ] **10.** [packages/utils/src/index.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/utils/src/index.js) *(7 lines)* — Barrel file listing the 6 modules below.
- [ ] **11.** [packages/utils/src/money.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/utils/src/money.js) *(94 lines)* — **Read carefully.** Establishes the repo's `*Minor` integer-money convention (`getCurrencyDecimals`, `toMinorUnits`, `fromMinorUnits`, `calculateLineTotalMinor`, `formatMoney`).
- [ ] **12.** [packages/utils/src/normalize.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/utils/src/normalize.js) *(53 lines)* — Check how SKUs, invoice/PO/quotation identifiers, emails, regex input, and pack-adjusted unit prices are normalized for deduplication and matching.
- [ ] **13.** [packages/utils/src/dates.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/utils/src/dates.js) *(57 lines)* — Check the UTC day helpers and delivery timeliness check (`evaluateDeliveryTimeliness`).
- [ ] **14.** [packages/utils/src/inventory.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/utils/src/inventory.js) *(109 lines)* — Read the exported names/signatures for inventory position, ATP, stock status classification, reorder point, safety stock, and MOQ/pack rounding.
- [ ] **15.** [packages/utils/src/procurement.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/utils/src/procurement.js) *(271 lines)* — Contains `computeInvoicePoComparison`; note its input/output contract because both API and Web modals consume it for variance checks.
- [ ] **16.** [packages/utils/src/audit.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/utils/src/audit.js) *(152 lines)* — Contains `computeAuditChanges` and `formatAuditValue`; note how diffs are formatted for audit logs and the Settings UI.

---

## Phase 2 — Shared Contracts, Enums, RBAC & Zod Schemas (`packages/contracts`, 15 files)

This is the **single source of truth** for allowed values, permissions, and request payload shapes shared between backend validation and frontend dropdowns/checks.

- [ ] **17.** [packages/contracts/package.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/package.json) — Note its only dependency is `zod`.
- [ ] **18.** [packages/contracts/src/index.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/index.js) *(14 lines)* — Barrel re-exporting enums, RBAC, pagination, and all 10 schema files.
- [ ] **19.** [packages/contracts/src/enums.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/enums.js) *(155 lines)* — **Scan every constant.** This gives you the entire state machine vocabulary (`ROLES`, `MOVEMENT_TYPES`, `PO_STATUSES`, `QUOTATION_STATUSES`, `INVOICE_APPROVAL_STATUSES`, `DELIVERY_STATUSES`, `DOCUMENT_PROCESSING_STATUSES`, `RECOMMENDATION_STATUSES`, `RISK_CATEGORIES`, etc.).
- [ ] **20.** [packages/contracts/src/rbac.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/rbac.js) *(154 lines)* — Inspect `PERMISSIONS` and `ROLE_PERMISSIONS`. Bookmark this: both Express `requirePermission(...)` and React UI hiding read from here.
- [ ] **21.** [packages/contracts/src/pagination.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/pagination.js) *(17 lines)* — Inspect `objectIdSchema` and `paginationQuerySchema` (note `.passthrough()` so domain filters aren't stripped).
- [ ] **22.** [packages/contracts/src/schemas/auth.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/auth.js) *(59 lines)* — Shapes for register, login, forgot/reset/change password, profile update, and org switching.
- [ ] **23.** [packages/contracts/src/schemas/organizations.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/organizations.js) *(38 lines)* — Org settings update, member invite, member update.
- [ ] **24.** [packages/contracts/src/schemas/warehouses.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/warehouses.js) *(20 lines)* — Create/update warehouse payloads.
- [ ] **25.** [packages/contracts/src/schemas/products.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/products.js) *(79 lines)* — Canonical product, supplier-product offer, match query, match confirm, and merge payloads.
- [ ] **26.** [packages/contracts/src/schemas/suppliers.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/suppliers.js) *(21 lines)* — Create/update supplier payloads.
- [ ] **27.** [packages/contracts/src/schemas/procurement.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/procurement.js) *(128 lines)* — Read before inventory because `inventory.js` imports from it. Covers `lineItemSchema`, PO, invoice, delivery create/update, recommendation generate/modify/decide, and simulation schemas.
- [ ] **28.** [packages/contracts/src/schemas/inventory.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/inventory.js) *(35 lines)* — Stock movement, threshold update, and sales entry payloads.
- [ ] **29.** [packages/contracts/src/schemas/documents.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/documents.js) *(85 lines)* — Allowed MIME types, upload initiate/complete, extraction update, approve, and reject payloads.
- [ ] **30.** [packages/contracts/src/schemas/intelligence.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/intelligence.js) *(26 lines)* — Forecast trigger, anomaly review, assistant chat, and typed `listJobsQuerySchema`.
- [ ] **31.** [packages/contracts/src/schemas/notifications.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/contracts/src/schemas/notifications.js) *(11 lines)* — Query filter schema for notifications.

---

## Phase 3 — Shared Infrastructure Packages (23 files)

These three packages isolate external systems (disk/S3, email/SMTP, Redis/BullMQ) behind clean factories so both `apps/api` and `apps/worker` share identical contracts.

### 3A. Object Storage (`packages/storage`, 8 files)
- [ ] **32.** [packages/storage/package.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/storage/package.json) — Note AWS SDK v3 dependencies and `node --test` script.
- [ ] **33.** [packages/storage/src/index.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/storage/src/index.js) *(13 lines)* — Barrel export.
- [ ] **34.** [packages/storage/src/errors.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/storage/src/errors.js) *(21 lines)* — `StorageError` and `isNotFoundError`.
- [ ] **35.** [packages/storage/src/utils.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/storage/src/utils.js) *(141 lines)* — Note exported helpers: safe storage key checks, stream inspection (SHA-256/size/magic-byte peek), S3 config normalization, driver resolution, `Content-Disposition` builder.
- [ ] **36.** [packages/storage/src/storageService.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/storage/src/storageService.js) *(26 lines)* — Factory `createStorageAdapter` choosing local vs. S3.
- [ ] **37.** [packages/storage/src/providers/localStorageProvider.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/storage/src/providers/localStorageProvider.js) *(155 lines)* — Notice the adapter interface (methods it exposes) for local disk + HMAC-signed upload URLs.
- [ ] **38.** [packages/storage/src/providers/s3StorageProvider.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/storage/src/providers/s3StorageProvider.js) *(251 lines)* — Compare its method list against `localStorageProvider.js` (same interface, presigned PUT/GET for S3/R2/B2/MinIO).
- [ ] **39.** [packages/storage/tests/storage.test.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/storage/tests/storage.test.js) *(346 lines)* — Skim test names to see all guaranteed storage behaviors and edge cases.

### 3B. Email Delivery (`packages/email`, 7 files)
- [ ] **40.** [packages/email/package.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/email/package.json) — Note `nodemailer` dependency.
- [ ] **41.** [packages/email/src/index.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/email/src/index.js) *(11 lines)* — Barrel export.
- [ ] **42.** [packages/email/src/templates.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/email/src/templates.js) *(213 lines)* — Check which template types exist (`password_reset`, `org_invite`, `alert`) and their input fields.
- [ ] **43.** [packages/email/src/providers/consoleProvider.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/email/src/providers/consoleProvider.js) *(31 lines)* — Dev-mode provider contract.
- [ ] **44.** [packages/email/src/providers/smtpProvider.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/email/src/providers/smtpProvider.js) *(75 lines)* — Production SMTP provider contract.
- [ ] **45.** [packages/email/src/emailService.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/email/src/emailService.js) *(54 lines)* — `resolveEmailDriver` and `createEmailService` factory.
- [ ] **46.** [packages/email/tests/email.test.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/email/tests/email.test.js) *(171 lines)* — Skim test names to confirm template escaping and provider behavior.

### 3C. Redis, Queues, Cache & Events (`packages/queue`, 8 files)
- [ ] **47.** [packages/queue/package.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/queue/package.json) — Note `bullmq` and `ioredis`.
- [ ] **48.** [packages/queue/src/index.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/queue/src/index.js) *(34 lines)* — Barrel export.
- [ ] **49.** [packages/queue/src/constants.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/queue/src/constants.js) *(118 lines)* — **Critical map.** Bookmark `QUEUES` (all 11 queues), `OUTBOX_STATUSES`, `OUTBOX_EVENT_TYPES`, `OUTBOX_EVENT_TO_QUEUE`, retry defaults, and concurrency map.
- [ ] **50.** [packages/queue/src/redis.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/queue/src/redis.js) *(86 lines)* — `sanitizeRedisUrlForLog`, `parseRedisOptions`, and `createRedisConnection`.
- [ ] **51.** [packages/queue/src/jobs.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/queue/src/jobs.js) *(96 lines)* — `buildBullmqJobId`, `resolveOutboxTarget`, `getQueue`, `enqueueQueueJob`, `closeAllQueues`.
- [ ] **52.** [packages/queue/src/cache.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/queue/src/cache.js) *(64 lines)* — `CACHE_TTL_SECONDS`, `buildDashboardCacheKey`, `createCacheClient`.
- [ ] **53.** [packages/queue/src/events.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/queue/src/events.js) *(53 lines)* — Channel naming (`buildJobEventsChannel`, `extractOrgIdFromJobChannel`) and Pub/Sub payload helpers for SSE.
- [ ] **54.** [packages/queue/tests/queue.test.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/packages/queue/tests/queue.test.js) *(159 lines)* — Skim test names for routing/key/sanitization guarantees.

---

## Phase 4 — Backend Entrypoint, Config, Utilities & Middleware (`apps/api`, 24 files)

Now open `apps/api`. Read the skeleton first so you see the exact lifecycle of every HTTP request before looking at any business logic.

### 4A. Manifest, Config, DB Connection & Boot Pipeline (9 files)
- [ ] **55.** [apps/api/package.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/package.json) *(54 lines)* — **Pay close attention to `exports`!** Those subpath exports (`./db`, `./models`, `./services/*`) are the exact seam used by `apps/worker`. Also note scripts (`seed`, `db:indexes`, `db:dedupe-deliveries`, `test`).
- [ ] **56.** [apps/api/jest.config.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/jest.config.js) *(8 lines)* — Note ESM mode, `testMatch`, timeout, and `forceExit`.
- [ ] **57.** [apps/api/src/config/env.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/config/env.js) *(106 lines)* — Every environment variable the API accepts, defaults, production guards, and derived flags (`queueConfigured`, `storageConfigured`, `frontendOrigins`, `allowDevResetToken`).
- [ ] **58.** [apps/api/src/config/logger.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/config/logger.js) *(34 lines)* — Pino logger setup and secret redaction paths.
- [ ] **59.** [apps/api/src/database/connection.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/connection.js) *(53 lines)* — Check `connectDatabase`, `disconnectDatabase`, and **`withTransaction`** (used across almost every write flow).
- [ ] **60.** [apps/api/src/server.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/server.js) *(47 lines)* — Startup sequence (DB → warm Redis → `createApp()` → listen) and graceful shutdown order.
- [ ] **61.** [apps/api/src/app.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/app.js) *(87 lines)* — **Read top-to-bottom.** Exact middleware chain: correlationId → requestLogger → Helmet CSP → CORS → cookies/JSON → sanitize → rate limit → Swagger → `/api/v1` → 404 → error handler.
- [ ] **62.** [apps/api/src/config/swagger.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/config/swagger.js) *(195 lines)* — Skim the endpoint map backing `/api/docs` and `/api/openapi.json`.
- [ ] **63.** [apps/api/src/routes/v1.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/routes/v1.js) *(92 lines)* — **Critical directory.** Lists every `/api/v1/*` mount point and shows which routes attach `invalidateDashboardOnWrite`.

### 4B. API Utilities (7 files)
- [ ] **64.** [apps/api/src/utils/AppError.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/utils/AppError.js) *(39 lines)* — Standard error class and HTTP helper constructors (`badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict`, `serviceUnavailable`).
- [ ] **65.** [apps/api/src/utils/asyncHandler.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/utils/asyncHandler.js) *(9 lines)* — Express async error forwarder.
- [ ] **66.** [apps/api/src/utils/tokens.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/utils/tokens.js) *(68 lines)* — Access JWT signing/verification, opaque refresh/reset token generation, hashing, and cookie options.
- [ ] **67.** [apps/api/src/utils/pagination.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/utils/pagination.js) *(38 lines)* — Standard paginated response shape (`buildPaginatedResponse`) and sort resolver (`resolveSort`).
- [ ] **68.** [apps/api/src/utils/serialize.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/utils/serialize.js) *(70 lines)* — Response formatters (`toPublicDoc`, `toPublicList`, `formatPopulatedRef`, `toPublicUser`, `toPublicOrganization`).
- [ ] **69.** [apps/api/src/utils/tenantGuards.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/utils/tenantGuards.js) *(70 lines)* — **Important security helper:** `assertObjectId`, `findTenantEntityOrThrow`, `assertAllExistInOrg`.
- [ ] **70.** [apps/api/src/utils/fileValidation.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/utils/fileValidation.js) *(97 lines)* — Magic-byte check, filename sanitization, safe extension lookup.

### 4C. Express Middleware (8 files — read in execution order from `app.js`)
- [ ] **71.** [apps/api/src/middleware/correlationId.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/middleware/correlationId.js) *(15 lines)* — Attaches/echoes `X-Correlation-Id`.
- [ ] **72.** [apps/api/src/middleware/requestLogger.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/middleware/requestLogger.js) *(27 lines)* — HTTP request logging tied to correlation ID.
- [ ] **73.** [apps/api/src/middleware/rateLimiter.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/middleware/rateLimiter.js) *(138 lines)* — Notice the 3 separate limiters: `apiLimiter`, `authLimiter`, and `refreshLimiter`.
- [ ] **74.** [apps/api/src/middleware/validate.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/middleware/validate.js) *(67 lines)* — `sanitizeRequest` (NoSQL operator blocking), `validate` (Zod), and `validateObjectIdParam`.
- [ ] **75.** [apps/api/src/middleware/auth.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/middleware/auth.js) *(76 lines)* — **Key security boundary.** Note what `authenticate` attaches to `req` (user + active org + membership role).
- [ ] **76.** [apps/api/src/middleware/rbac.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/middleware/rbac.js) *(37 lines)* — `requirePermission` and `requireRole` backed by `@supplysense/contracts`.
- [ ] **77.** [apps/api/src/middleware/cacheInvalidation.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/middleware/cacheInvalidation.js) *(21 lines)* — Triggers dashboard cache invalidation after successful mutating requests.
- [ ] **78.** [apps/api/src/middleware/errorHandler.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/middleware/errorHandler.js) *(117 lines)* — `notFoundHandler` and centralized `errorHandler` mapping `AppError`, Zod, Mongoose, and duplicate-key errors into consistent JSON responses.

---

## Phase 5 — MongoDB / Mongoose Data Model Layer (36 files)

Now map out the **entire database schema**. For each `.model.js` file, only note 4 things: **(1) collection name, (2) foreign key `ref` links, (3) unique/compound indexes (especially `organizationId`), and (4) status/money fields**.

- [ ] **79.** [apps/api/src/database/models/index.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/index.js) *(36 lines)* — Master list of all **35** exported models.

### 5A. Identity & Multi-Tenancy (5 models)
- [ ] **80.** [organization.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/organization.model.js) *(24 lines)* — Root tenant entity (`organizations`): currency, timezone, risk/grace settings.
- [ ] **81.** [user.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/user.model.js) *(25 lines)* — User account (`users`): email, password hash, notification preferences.
- [ ] **82.** [organizationMember.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/organizationMember.model.js) *(24 lines)* — Join table linking `User` ↔ `Organization` with role & status (`organizationMembers`).
- [ ] **83.** [refreshToken.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/refreshToken.model.js) *(24 lines)* — Session rotation/revocation records (`refreshTokens`).
- [ ] **84.** [passwordResetToken.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/passwordResetToken.model.js) *(14 lines)* — Hashed password reset tokens (`passwordResetTokens`).

### 5B. Master Catalog, Warehouses & Suppliers (6 models)
- [ ] **85.** [warehouse.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/warehouse.model.js) *(26 lines)* — Storage locations (`warehouses`).
- [ ] **86.** [product.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/product.model.js) *(38 lines)* — Canonical SKUs (`products`).
- [ ] **87.** [supplier.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/supplier.model.js) *(32 lines)* — Vendor records (`suppliers`).
- [ ] **88.** [supplierProduct.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/supplierProduct.model.js) *(33 lines)* — Links `Supplier` ↔ canonical `Product` with pack qty, MOQ, lead time, and normalized price (`supplierProducts`).
- [ ] **89.** [productMatchCandidate.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/productMatchCandidate.model.js) *(39 lines)* — Match suggestions & human confirmation feedback (`productMatchCandidates`).
- [ ] **90.** [supplierMetric.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/supplierMetric.model.js) *(30 lines)* — Computed reliability stats per supplier (`supplierMetrics`).

### 5C. Inventory & Demand History (3 models)
- [ ] **91.** [inventoryBalance.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/inventoryBalance.model.js) *(29 lines)* — Current snapshot per `(org, warehouse, product)` + thresholds (`inventoryBalances`).
- [ ] **92.** [inventoryMovement.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/inventoryMovement.model.js) *(40 lines)* — Append-only stock ledger with idempotency key (`inventoryMovements`).
- [ ] **93.** [salesHistory.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/salesHistory.model.js) *(32 lines)* — Daily/period demand records with availability status (`salesHistory`).

### 5D. Procurement Lifecycle & Documents (5 models)
- [ ] **94.** [document.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/document.model.js) *(79 lines)* — Uploaded file metadata, storage driver (`local`/`s3`), SHA-256 hash, extraction fields, and target linkage (`documents`).
- [ ] **95.** [quotation.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/quotation.model.js) *(55 lines)* — Supplier quotes (`quotations`), line items, validity, and `convertedPoId`.
- [ ] **96.** [purchaseOrder.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/purchaseOrder.model.js) *(62 lines)* — POs (`purchaseOrders`), embedded line items with `receivedQuantity`, minor-unit totals, and status.
- [ ] **97.** [delivery.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/delivery.model.js) *(77 lines)* — One canonical delivery per PO with revision history, timeliness, and received lines (`deliveries`).
- [ ] **98.** [invoice.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/invoice.model.js) *(66 lines)* — Supplier invoices (`invoices`), linked PO/document, duplicate-prevention index, and approval status.

### 5E. Recommendations, Governance & Notifications (4 models)
- [ ] **99.** [procurementRecommendation.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/procurementRecommendation.model.js) *(57 lines)* — Generated reorder suggestions (`procurementRecommendations`).
- [ ] **100.** [recommendationApproval.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/recommendationApproval.model.js) *(32 lines)* — Human decision trail for recommendations (`recommendationApprovals`).
- [ ] **101.** [auditLog.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/auditLog.model.js) *(26 lines)* — Append-only org audit trail (`auditLogs`).
- [ ] **102.** [notification.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/notification.model.js) *(41 lines)* — Deduplicated in-app alerts (`notifications`).

### 5F. Async Jobs, Workflows & Transactional Outbox (4 models)
- [ ] **103.** [processingJob.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/processingJob.model.js) *(37 lines)* — Public job status/progress records exposed by `/api/v1/jobs` (`processingJobs`).
- [ ] **104.** [outboxEvent.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/outboxEvent.model.js) *(37 lines)* — **Crucial async bridge.** Check lock/claim/attempt fields linking Mongo transactions to `apps/worker` (`outboxEvents`).
- [ ] **105.** [workflowRun.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/workflowRun.model.js) *(25 lines)* — Multi-step workflow execution parent record (`workflowRuns`).
- [ ] **106.** [workflowStep.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/workflowStep.model.js) *(31 lines)* — Step records belonging to a workflow run (`workflowSteps`).

### 5G. AI/ML-Ready Persistence Schemas (8 models — Phase C targets)
- [ ] **107.** [modelVersion.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/modelVersion.model.js) *(25 lines)* — Model registry entries (`modelVersions`).
- [ ] **108.** [modelRun.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/modelRun.model.js) *(23 lines)* — Training/inference run metadata (`modelRuns`).
- [ ] **109.** [modelPerformanceSnapshot.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/modelPerformanceSnapshot.model.js) *(25 lines)* — Forecast-vs-actual / accuracy snapshots (`modelPerformanceSnapshots`).
- [ ] **110.** [demandForecast.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/demandForecast.model.js) *(31 lines)* — Quantile demand forecasts (`demandForecasts`).
- [ ] **111.** [priceAnomaly.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/priceAnomaly.model.js) *(38 lines)* — Flagged price anomalies + review states (`priceAnomalies`).
- [ ] **112.** [supplierRiskPrediction.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/supplierRiskPrediction.model.js) *(29 lines)* — ML delivery-risk predictions (`supplierRiskPredictions`).
- [ ] **113.** [simulationRun.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/simulationRun.model.js) *(29 lines)* — Policy backtest runs (`simulationRuns`).
- [ ] **114.** [assistantConversation.model.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/database/models/assistantConversation.model.js) *(32 lines)* — Grounded AI chat history (`assistantConversations`).

---

## Phase 6 — Backend Shared Services (`apps/api/src/services/`, 8 files)

These are the infrastructure adapters domain modules call—read them before `modules/` so every service call in the routes makes immediate sense.

- [ ] **115.** [apps/api/src/services/storage/localStorageAdapter.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/services/storage/localStorageAdapter.js) *(3 lines)* — Compatibility re-export of `LocalStorageAdapter` from `@supplysense/storage`.
- [ ] **116.** [apps/api/src/services/storage/storageAdapter.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/services/storage/storageAdapter.js) *(69 lines)* — Singleton/per-driver cache (`getStorageAdapter`, `getStorageAdapterForDriver`, `closeStorageAdapters`) enabling legacy `local` docs to stay readable even after switching to `s3`.
- [ ] **117.** [apps/api/src/services/audit.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/services/audit.service.js) *(45 lines)* — Single entry point `recordAuditLog` used across mutations.
- [ ] **118.** [apps/api/src/services/cache.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/services/cache.service.js) *(80 lines)* — Dashboard summary caching (`getCachedDashboardSummary`, `invalidateDashboardCache`) and Redis client lifecycle.
- [ ] **119.** [apps/api/src/services/jobStream.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/services/jobStream.service.js) *(115 lines)* — SSE Pub/Sub fanout per org (`subscribeToOrgJobs`, `emitJobEvent`) with in-process fallback when Redis is off.
- [ ] **120.** [apps/api/src/services/queue.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/services/queue.service.js) *(144 lines)* — **Critical bridge.** `enqueueJobWithOutbox` and `enqueueRetryOutbox` write `ProcessingJob` + `OutboxEvent` inside MongoDB transactions.
- [ ] **121.** [apps/api/src/services/notification.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/services/notification.service.js) *(151 lines)* — Creates/resolves in-app notifications and queues transactional/alert emails via `queue.service.js`.
- [ ] **122.** [apps/api/src/services/csvParser.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/services/csvParser.service.js) *(80 lines)* — `parseTabularBuffer` supporting CSV/XLSX imports in inventory/sales.

---

## Phase 7 — Backend Domain Modules (`apps/api/src/modules/`, 31 files)

Read in **business-workflow order**, not alphabetical order. For modules with a `.service.js`, read the service **first** (or controller → service for layered modules) to understand transactions and side effects, then skim the `.routes.js` file to map HTTP endpoints → middleware → service calls.

### 7A. Identity, Tenancy & Warehouses (6 files)
- [ ] **123.** [auth.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/auth/auth.routes.js) *(30 lines)* — All `/api/v1/auth` endpoints and rate limiters.
- [ ] **124.** [auth.controller.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/auth/auth.controller.js) *(117 lines)* — Thin HTTP/cookie layer delegating to `auth.service.js`.
- [ ] **125.** [auth.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/auth/auth.service.js) *(469 lines)* — Org registration, login, refresh rotation, org switching, invitation accept/decline, and password reset.
- [ ] **126.** [organizations.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/organizations/organizations.routes.js) *(301 lines)* — Org settings and member management endpoints (triggers invites/emails).
- [ ] **127.** [users.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/users/users.routes.js) *(69 lines)* — Current-user profile/preferences and password change.
- [ ] **128.** [warehouses.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/warehouses/warehouses.routes.js) *(218 lines)* — Warehouse CRUD, default flag, soft-archive.

### 7B. Catalog & Suppliers (4 files)
- [ ] **129.** [products.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/products/products.service.js) *(338 lines)* — Deterministic product matching (`findAndStoreMatchCandidates`), transactional merge (`mergeCanonicalProducts`), and tenant check helper.
- [ ] **130.** [products.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/products/products.routes.js) *(464 lines)* — Canonical SKU CRUD, supplier-product offers, matching, confirm, and merge routes.
- [ ] **131.** [suppliers.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/suppliers/suppliers.service.js) *(146 lines)* — `recomputeSupplierMetrics` and `getSupplierRiskSummary` (also imported directly by `apps/worker`!).
- [ ] **132.** [suppliers.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/suppliers/suppliers.routes.js) *(325 lines)* — Supplier CRUD, SKU comparison, metrics, async refresh job queue, and risk summary routes.

### 7C. Inventory & Sales History (2 files)
- [ ] **133.** [inventory.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/inventory/inventory.service.js) *(364 lines)* — **Read before procurement deliveries** because deliveries reuse `applyStockMovementInSession`. Also contains `getIncomingStockMap`, `recordInventoryMovement`, and `enrichBalances`.
- [ ] **134.** [inventory.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/inventory/inventory.routes.js) *(808 lines)* — Balances, alerts, movements, threshold updates, CSV/XLSX bulk import, sales history CRUD/import, and per-SKU detail.

### 7D. Procurement Lifecycle (8 files — follow the real money/goods flow)
- [ ] **135.** [procurement.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/procurement/procurement.service.js) *(324 lines)* — Line-item totals, rule-based recommendation generation (also called by `apps/worker`!), and Draft PO creation from recommendations.
- [ ] **136.** [recommendations.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/procurement/recommendations.routes.js) *(455 lines)* — List, generate (sync or `async: true` via queue), modify, approve/reject/defer/decision endpoints.
- [ ] **137.** [quotations.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/procurement/quotations.routes.js) *(370 lines)* — Supplier quotation CRUD, status transitions, and `POST /:id/convert-to-po`.
- [ ] **138.** [purchaseOrders.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/procurement/purchaseOrders.routes.js) *(506 lines)* — PO creation, detail, enforced status transitions, archive, and restore.
- [ ] **139.** [deliveries.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/procurement/deliveries.service.js) *(849 lines)* — Largest transactional core: `recordDeliveryInSession` and `updateDeliveryInSession` (revision history, PO received qty updates, optional inventory receipts, supplier metric recompute, notifications).
- [ ] **140.** [deliveries.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/procurement/deliveries.routes.js) *(219 lines)* — `GET`, `GET /:id`, `POST /`, and `PATCH /:id` (revision edits).
- [ ] **141.** [invoices.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/procurement/invoices.routes.js) *(315 lines)* — Invoice list, creation with duplicate detection, detail (linked PO/doc/comparison), and approval/rejection.
- [ ] **142.** [simulations.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/procurement/simulations.routes.js) *(114 lines)* — Policy simulation listing, detail, and queueing (`202 Accepted` outbox job).

### 7E. Documents Ingestion & Approval (3 files)
- [ ] **143.** [documents.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/documents/documents.routes.js) *(43 lines)* — Signed binary upload route + 10 authenticated endpoints (initiate, complete, download, extraction, approve, reject).
- [ ] **144.** [documents.controller.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/documents/documents.controller.js) *(225 lines)* — Thin HTTP/streaming handler mapping requests to `documents.service.js`.
- [ ] **145.** [documents.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/documents/documents.service.js) *(961 lines)* — **End-to-end document pipeline:** initiate → binary/presigned upload → complete (single-pass stream check + auto-cleanup + outbox job) → extraction edit → **`approveDocumentToTarget`** (routes to Invoice/Quotation/etc.) → reject review.

### 7F. Dashboard, Jobs, Notifications & Audit (5 files)
- [ ] **146.** [dashboard.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/dashboard/dashboard.routes.js) *(28 lines)* — Single `GET /summary` endpoint (note cache HIT/MISS/BYPASS seam).
- [ ] **147.** [dashboard.service.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/dashboard/dashboard.service.js) *(204 lines)* — Aggregations powering KPIs, charts, alerts, and activity feed.
- [ ] **148.** [jobs.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/jobs/jobs.routes.js) *(266 lines)* — `GET /stream` (SSE), list with filters, detail, `POST /:id/retry`, and `POST /:id/cancel`.
- [ ] **149.** [notifications.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/notifications/notifications.routes.js) *(122 lines)* — List notifications, mark one read, mark all read.
- [ ] **150.** [audit.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/audit/audit.routes.js) *(151 lines)* — Filterable append-only audit log query API.

### 7G. AI/ML-Ready Endpoints (3 files — Honest Phase C Stubs)
- [ ] **151.** [forecasts.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/forecasts/forecasts.routes.js) *(202 lines)* — Notice it exports **two routers** (default + `forecastModelsRouter` mounted at `/models/forecasting`).
- [ ] **152.** [anomalies.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/anomalies/anomalies.routes.js) *(141 lines)* — List, scan (queues job), detail, review/dismiss.
- [ ] **153.** [assistant.routes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/src/modules/assistant/assistant.routes.js) *(60 lines)* — Conversations list/detail + `POST /chat` returning honest `503` while LLM service isn't wired.

---

## Phase 8 — Backend Scripts & Tests (7 files)

Reading scripts and tests right after the modules cements the invariants and shows how data is initialized and verified.

### 8A. Maintenance & Seed Scripts (3 files)
- [ ] **154.** [apps/api/scripts/sync-indexes.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/scripts/sync-indexes.js) *(25 lines)* — Connects DB and syncs Mongoose indexes for all 35 models.
- [ ] **155.** [apps/api/scripts/seed.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/scripts/seed.js) *(508 lines)* — **Great realistic dataset reference.** Skim to see what demo entities, roles, SKUs, suppliers, POs, deliveries, and documents `npm run seed` creates.
- [ ] **156.** [apps/api/scripts/dedupe-deliveries.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/scripts/dedupe-deliveries.js) *(110 lines)* — One-off idempotent migration merging legacy duplicate deliveries per PO (`--apply`, `--create-index`).

### 8B. Backend Test Suite (4 files)
- [ ] **157.** [apps/api/tests/dbHelper.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/tests/dbHelper.js) *(52 lines)* — Opt-in `MongoMemoryReplSet` helper (why pure unit tests run fast without MongoDB).
- [ ] **158.** [apps/api/tests/utils.test.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/tests/utils.test.js) *(81 lines)* — Unit tests for `@supplysense/utils` & `@supplysense/contracts`.
- [ ] **159.** [apps/api/tests/auth-tenant.test.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/tests/auth-tenant.test.js) *(114 lines)* — Integration tests for RBAC, token rotation/replay, cross-tenant isolation, and NoSQL sanitization.
- [ ] **160.** [apps/api/tests/workflows.test.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/api/tests/workflows.test.js) *(1,692 lines)* — **Treat this as living spec documentation.** Scan the `test(...)` / `it(...)` titles to see every business workflow and regression guard in the entire backend (even covers outbox dispatch!).

---

## Phase 9 — Background Worker Process (`apps/worker`, 12 files)

Now follow the **other side** of the `OutboxEvent` collection you saw in Phases 5, 6, and 7.

- [ ] **161.** [apps/worker/package.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/package.json) *(25 lines)* — Note dependencies (`@supplysense/api`, `bullmq`, `ioredis`, `@supplysense/email`, `@supplysense/queue`).
- [ ] **162.** [apps/worker/src/config/env.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/config/env.js) *(77 lines)* — Notice how it loads `apps/worker/.env` then root `.env`, and requires both `MONGODB_URI` and `REDIS_URL`.
- [ ] **163.** [apps/worker/src/config/logger.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/config/logger.js) *(27 lines)* — Worker Pino logger factory.
- [ ] **164.** [apps/worker/src/outbox/outboxDispatcher.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/outbox/outboxDispatcher.js) *(257 lines)* — **Core async reliability piece.** Look at its polling loop, atomic lock/claim, stale-lock recovery, exponential backoff, dead-lettering, and `job.retry.requested` handling.
- [ ] **165.** [apps/worker/src/processors/shared.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/processors/shared.js) *(150 lines)* — `runJobLifecycle`: wraps every BullMQ job for progress sync, cancellation checks, terminal cache invalidation, SSE event emission, and retry/dead-letter audit logging.
- [ ] **166.** [apps/worker/src/processors/handlers/document.processor.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/processors/handlers/document.processor.js) *(97 lines)* — Handles `document-processing` queue (resolves storage driver per document).
- [ ] **167.** [apps/worker/src/processors/handlers/procurement.processor.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/processors/handlers/procurement.processor.js) *(104 lines)* — Handles `procurement-optimization` and `supplier-risk` queues by calling reused API services.
- [ ] **168.** [apps/worker/src/processors/handlers/operations.processor.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/processors/handlers/operations.processor.js) *(218 lines)* — Handles `notifications` (email fan-out honoring user preferences) and `data-import`.
- [ ] **169.** [apps/worker/src/processors/handlers/aiPending.processor.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/processors/handlers/aiPending.processor.js) *(47 lines)* — Honest handlers for the 6 Phase C Python AI queues (`pending_ai_phase`).
- [ ] **170.** [apps/worker/src/processors/index.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/processors/index.js) *(60 lines)* — **Master map** connecting all 11 `QUEUES` constants to the 4 handler files above.
- [ ] **171.** [apps/worker/src/worker.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/src/worker.js) *(209 lines)* — Process bootstrap: loads env → sets `SUPPLYSENSE_SERVICE='worker'` → **dynamically imports** `@supplysense/api/*` → connects DB/Redis/storage/email → registers 11 BullMQ workers + outbox dispatcher + optional health server + graceful shutdown.
- [ ] **172.** [apps/worker/tests/worker.test.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/worker/tests/worker.test.js) *(464 lines)* — Skim test names to verify dispatcher locking/retry and processor lifecycle expectations.

---

## Phase 10 — Frontend Shell, API Layer, Contexts & Shared UI (`apps/web`, 21 files)

Now switch to the browser app. Read the foundation files before any page so you immediately recognize every hook, context, API call, and UI primitive used inside `features/`.

### 10A. Build, Entry & Design Tokens (5 files)
- [ ] **173.** [apps/web/package.json](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/package.json) *(33 lines)* — React 19, Vite 6, Tailwind v4, React Router 7, Recharts, Lucide, Vitest.
- [ ] **174.** [apps/web/vite.config.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/vite.config.js) *(34 lines)* — **Notice the `/api` dev proxy** forwarding to `http://localhost:4000`, manual build chunks, and Vitest `jsdom` config.
- [ ] **175.** [apps/web/index.html](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/index.html) *(28 lines)* — Notice `<meta name="color-scheme" content="light dark">` and the zero-FOUC inline theme script.
- [ ] **176.** [apps/web/src/index.css](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/index.css) *(616 lines)* — Skim the CSS custom properties / `light-dark()` tokens, print styles, and `.ss-*` utility classes.
- [ ] **177.** [apps/web/src/main.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/main.jsx) *(11 lines)* — Mounts `<App />` into `#root`.

### 10B. API Client & Centralized Endpoints (2 files)
- [ ] **178.** [apps/web/src/api/client.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/api/client.js) *(273 lines)* — **Single network gateway.** Check token storage/session generation, `apiRequest`, `apiDownload`, silent refresh (`attemptRefresh`), `ApiError`, and **`apiEventStream`** (SSE fetch client).
- [ ] **179.** [apps/web/src/api/endpoints.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/api/endpoints.js) *(225 lines)* — **Critical mirror of `apps/api/src/routes/v1.js`.** Scan all 14 grouped API objects (`authApi`, `orgApi`, `usersApi`, `warehousesApi`, `productsApi`, `suppliersApi`, `inventoryApi`, `procurementApi`, `documentsApi`, `dashboardApi`, `intelligenceApi`, `jobsApi`, `notificationsApi`, `auditApi`).

### 10C. Web Utilities & Reusable Hooks (4 files)
- [ ] **180.** [apps/web/src/utils/format.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/utils/format.js) *(57 lines)* — Display helpers wrapping `@supplysense/utils` (`formatCurrency`, `formatDate`, `formatDateTime`, `humanizeLabel`, `formatFileSize`).
- [ ] **181.** [apps/web/src/hooks/useDocumentTitle.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/hooks/useDocumentTitle.js) *(8 lines)* — Sets per-page browser tab title.
- [ ] **182.** [apps/web/src/hooks/useDebounce.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/hooks/useDebounce.js) *(11 lines)* — Debounces search inputs.
- [ ] **183.** [apps/web/src/hooks/useAsyncResource.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/hooks/useAsyncResource.js) *(43 lines)* — Reusable loading/error/data/reload hook.

### 10D. Global React Contexts (3 files)
- [ ] **184.** [apps/web/src/context/ThemeContext.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/context/ThemeContext.jsx) *(101 lines)* — 3-state (`system` / `light` / `dark`) theme sync with `localStorage` and `<meta name="color-scheme">`.
- [ ] **185.** [apps/web/src/context/ToastContext.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/context/ToastContext.jsx) *(110 lines)* — `aria-live` toast notification queue.
- [ ] **186.** [apps/web/src/context/AuthContext.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/context/AuthContext.jsx) *(155 lines)* — Current user/org/memberships/permissions (`can(...)`), login/register/logout/switchOrg, and unread notification badge state.

### 10E. Router & App Layout Shell (3 files)
- [ ] **187.** [apps/web/src/App.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/App.jsx) *(106 lines)* — **Complete route table.** Provider nesting order + error boundary + public auth routes vs. protected `AppShell` routes.
- [ ] **188.** [apps/web/src/components/layout/ProtectedRoute.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/components/layout/ProtectedRoute.jsx) *(26 lines)* — Auth gate redirecting unauthenticated visitors to `/login`.
- [ ] **189.** [apps/web/src/components/layout/AppShell.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/components/layout/AppShell.jsx) *(339 lines)* — Sidebar navigation, org switcher, theme toggle, notification bell badge, skip link, and `<Outlet />`.

### 10F. Shared UI Primitives & Line-Items Editor (4 files)
- [ ] **190.** [apps/web/src/components/ui/index.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/components/ui/index.js) *(19 lines)* — Barrel file for all UI primitives.
- [ ] **191.** [apps/web/src/components/ui/primitives.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/components/ui/primitives.jsx) *(512 lines)* — Scan exported components (`Button`, `Field`, `Input`, `Select`, `Textarea`, `Card`, `PageHeader`, `StatCard`, `Badge`, `StatusBadge`, `EmptyState`, `Skeleton`, `Pagination`, `Tabs`, native `<dialog>` `Modal`).
- [ ] **192.** [apps/web/src/components/ui/DataTable.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/components/ui/DataTable.jsx) *(479 lines)* — Accessible `@container` responsive table component props/features.
- [ ] **193.** [apps/web/src/components/LineItemsEditor.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/components/LineItemsEditor.jsx) *(280 lines)* — **Crucial shared domain component** reused across PO creation, Invoice creation, and Document Review (`hydrateLineItems`, `computePreviewLine`, `buildLineItemsPayload`).

---

## Phase 11 — Frontend Domain Features (`apps/web/src/features/`, 38 files)

Read each domain folder in the **same order as Phase 7**. For every feature: open the `*Page.jsx` first to see tabs, filters, state, and which modals it opens, then inspect each modal/tab file it imports.

### 11A. Auth & Overview (2 files)
- [ ] **194.** [auth/AuthPages.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/auth/AuthPages.jsx) *(475 lines)* — Exports `LoginPage`, `RegisterPage`, `ForgotPasswordPage`, `ResetPasswordPage`.
- [ ] **195.** [dashboard/OverviewPage.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/dashboard/OverviewPage.jsx) *(398 lines)* — KPI cards, Recharts visualizations, clickable alerts, failed jobs card, activity feed.

### 11B. Settings (7 files)
- [ ] **196.** [settings/SettingsPage.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/settings/SettingsPage.jsx) *(78 lines)* — Tab shell routing to the 6 tab components below.
- [ ] **197.** [settings/AppearanceTab.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/settings/AppearanceTab.jsx) *(61 lines)* — 3-state theme selector.
- [ ] **198.** [settings/AccountTab.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/settings/AccountTab.jsx) *(126 lines)* — Profile name, email preferences, password change.
- [ ] **199.** [settings/OrganizationTab.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/settings/OrganizationTab.jsx) *(117 lines)* — Currency, timezone, grace period, budget, risk thresholds.
- [ ] **200.** [settings/WarehousesTab.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/settings/WarehousesTab.jsx) *(149 lines)* — Warehouse CRUD/archive/restore/default.
- [ ] **201.** [settings/MembersTab.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/settings/MembersTab.jsx) *(127 lines)* — Invite members, manage roles/statuses, self-demote guards.
- [ ] **202.** [settings/AuditLogsTab.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/settings/AuditLogsTab.jsx) *(420 lines)* — Filterable audit log table + diff viewer consuming `@supplysense/utils` audit helpers.

### 11C. Products (5 files)
- [ ] **203.** [products/ProductsPage.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/products/ProductsPage.jsx) *(313 lines)* — Catalog & match-candidate tabs, archive toggle, modal triggers.
- [ ] **204.** [products/ProductFormModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/products/ProductFormModal.jsx) *(359 lines)* — Create/edit/restore canonical SKU.
- [ ] **205.** [products/ProductDetailModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/products/ProductDetailModal.jsx) *(354 lines)* — Balances + supplier offers editor (price/pack/MOQ/lead time/preferred/unlink).
- [ ] **206.** [products/MatchDescriptionModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/products/MatchDescriptionModal.jsx) *(49 lines)* — Calls `POST /products/match` for ad-hoc text matching.
- [ ] **207.** [products/MergeProductsModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/products/MergeProductsModal.jsx) *(83 lines)* — Transactional duplicate-SKU merge modal.

### 11D. Suppliers (2 files)
- [ ] **208.** [suppliers/SuppliersPage.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/suppliers/SuppliersPage.jsx) *(591 lines)* — Handles both `/suppliers` and `/suppliers/:id` detail view (metrics, risk, SKU compare, recent POs/deliveries, metric refresh).
- [ ] **209.** [suppliers/SupplierFormModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/suppliers/SupplierFormModal.jsx) *(146 lines)* — Create/edit supplier + status management.

### 11E. Inventory (5 files)
- [ ] **210.** [inventory/InventoryPage.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/inventory/InventoryPage.jsx) *(356 lines)* — Balances, alerts, movements, and sales tabs with URL query sync.
- [ ] **211.** [inventory/RecordMovementModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/inventory/RecordMovementModal.jsx) *(98 lines)* — Posts atomic/idempotent stock movements.
- [ ] **212.** [inventory/EditThresholdsModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/inventory/EditThresholdsModal.jsx) *(66 lines)* — Edits per-warehouse ROP, safety stock, max stock.
- [ ] **213.** [inventory/RecordSalesModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/inventory/RecordSalesModal.jsx) *(120 lines)* — Manual sales entry (incl. `available`/`stockout`/`unknown` and auto-deduct).
- [ ] **214.** [inventory/ImportDataModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/inventory/ImportDataModal.jsx) *(82 lines)* — CSV/XLSX bulk import with per-row error feedback.

### 11F. Procurement (11 files — read in lifecycle order)
- [ ] **215.** [procurement/ProcurementPage.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/ProcurementPage.jsx) *(837 lines)* — Main hub with tabs for Recommendations, Quotations, Purchase Orders, Deliveries, and Invoices.
- [ ] **216.** [procurement/RecommendationReviewModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/RecommendationReviewModal.jsx) *(196 lines)* — Modify/approve/defer/reject recommendation (can create Draft PO).
- [ ] **217.** [procurement/QuotationDetailModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/QuotationDetailModal.jsx) *(193 lines)* — Quotation view, status updates, and convert-to-PO flow.
- [ ] **218.** [procurement/CreatePoModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/CreatePoModal.jsx) *(151 lines)* — Multi-line PO creation reusing `LineItemsEditor`.
- [ ] **219.** [procurement/PurchaseOrderDetailModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/PurchaseOrderDetailModal.jsx) *(257 lines)* — PO lines, received progress, status transitions, linked revisions, and print trigger.
- [ ] **220.** [procurement/PrintablePurchaseOrder.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/PrintablePurchaseOrder.jsx) *(467 lines)* — Print/PDF-ready PO layout (works from both light and dark UI modes).
- [ ] **221.** [procurement/RecordDeliveryModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/RecordDeliveryModal.jsx) *(549 lines)* — Records new deliveries or edits existing ones (revisions).
- [ ] **222.** [procurement/DeliveryRevisionsPanel.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/DeliveryRevisionsPanel.jsx) *(197 lines)* — Exports `DeliveryRevisionsPanel` and `DeliveryRevisionsModal` showing delivery edit history.
- [ ] **223.** [procurement/InvoicePoComparisonCard.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/InvoicePoComparisonCard.jsx) *(176 lines)* — Renders variance output from `computeInvoicePoComparison` (reused in Create Invoice, Invoice Detail, and Document Review).
- [ ] **224.** [procurement/CreateInvoiceModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/CreateInvoiceModal.jsx) *(237 lines)* — Multi-line invoice entry reusing `LineItemsEditor` and `InvoicePoComparisonCard`.
- [ ] **225.** [procurement/InvoiceDetailModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/procurement/InvoiceDetailModal.jsx) *(147 lines)* — Full invoice detail, linked PO/doc, variance card, inline Approve/Reject actions.

### 11G. Documents (2 files)
- [ ] **226.** [documents/DocumentsPage.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/documents/DocumentsPage.jsx) *(312 lines)* — 2-step upload UI (initiate → binary/presigned PUT → complete), storage driver badges, download/view/review actions.
- [ ] **227.** [documents/DocumentReviewModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/documents/DocumentReviewModal.jsx) *(586 lines)* — Extracted fields editor reusing `LineItemsEditor` & `InvoicePoComparisonCard`, Approve-to-target (Invoice/Quotation), Reject, and read-only view.

### 11H. Jobs, Notifications & Intelligence Pages (4 files)
- [ ] **228.** [jobs/JobsPage.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/jobs/JobsPage.jsx) *(381 lines)* — **Live SSE consumer** using `apiEventStream`, status/type filter bar, progress bars, retry/cancel actions.
- [ ] **229.** [jobs/JobDetailModal.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/jobs/JobDetailModal.jsx) *(186 lines)* — Live-synced job inspector modal with metadata, correlation ID, error code, entity deep-link.
- [ ] **230.** [notifications/NotificationsPage.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/notifications/NotificationsPage.jsx) *(139 lines)* — Notification inbox syncing unread bell count back into `AuthContext`.
- [ ] **231.** [intelligence/IntelligencePages.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/features/intelligence/IntelligencePages.jsx) *(401 lines)* — Exports `ForecastingPage`, `PriceIntelligencePage`, `SimulationsPage`, and `AssistantPage`.

---

## Phase 12 — Frontend Tests & Full-Stack E2E Suite (3 files)

Finish by checking how the UI and full running stack are tested end-to-end.

- [ ] **232.** [apps/web/src/__tests__/setup.js](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/__tests__/setup.js) *(2 lines)* — Vitest setup (`@testing-library/jest-dom`).
- [ ] **233.** [apps/web/src/__tests__/core.test.jsx](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/apps/web/src/__tests__/core.test.jsx) *(733 lines)* — Component/utility tests covering theme, tables, formatting, `LineItemsEditor`, PO/Invoice/Delivery/Product/Audit/Document/Job modals.
- [ ] **234.** [e2e/qa-suite.mjs](file:///Users/harshalpatil/Desktop/Projects/Supply%20Sense/e2e/qa-suite.mjs) *(1,124 lines)* — **Best "whole-app tour" file in the repo.** Scan its check list to see real browser flows across Light/Dark/Mobile, RBAC hiding, multi-line procurement, delivery revisions, PO printing, document review/reject, and live SSE jobs.

---

## Phase 13 — Complete Data-Flow Tracing Drills (Connect Every Dot)

Once you have inspected all 234 files once, **do these 7 vertical traces**. Open only the files listed in each chain side-by-side and follow a single payload from click → database → worker → browser update.

### Trace 1 — Login, Token Refresh & Tenant Isolation
`AuthPages.jsx` → `AuthContext.jsx` → `api/endpoints.js` (`authApi`) → `api/client.js` → `routes/v1.js` → `auth.routes.js` → `auth.controller.js` → `auth.service.js` → `utils/tokens.js` → `refreshToken.model.js` → `middleware/auth.js` → `middleware/rbac.js` → `utils/tenantGuards.js`

### Trace 2 — Dashboard Read + Redis Cache + Auto-Invalidation
`OverviewPage.jsx` → `dashboardApi` → `dashboard.routes.js` → `dashboard.service.js` → `cache.service.js` → `packages/queue/src/cache.js` ↔ `middleware/cacheInvalidation.js` (on any write route in `routes/v1.js`)

### Trace 3 — Recommendation → Draft PO → Delivery → Inventory Ledger → Supplier Metrics
`RecommendationReviewModal.jsx` → `recommendations.routes.js` → `procurement.service.js` → `purchaseOrder.model.js` → `RecordDeliveryModal.jsx` → `deliveries.routes.js` → `deliveries.service.js` → `inventory.service.js` (`inventoryBalance` + `inventoryMovement`) → `suppliers.service.js` (`supplierMetric`) → `notification.service.js` → `audit.service.js`

### Trace 4 — Document Upload (Local or S3) → Async Job → Review → Invoice / Quotation
`DocumentsPage.jsx` → `documents.routes.js` → `documents.controller.js` → `documents.service.js` → `services/storage/storageAdapter.js` → `packages/storage/src/providers/*` → `queue.service.js` (`processingJob` + `outboxEvent`) → `outboxDispatcher.js` → `packages/queue/src/constants.js` → `document.processor.js` → `DocumentReviewModal.jsx` → `approveDocumentToTarget` → `invoice.model.js` / `quotation.model.js`

### Trace 5 — Real-Time Job Progress (SSE) + Retry / Cancel
`JobsPage.jsx` → `api/client.js` (`apiEventStream`) → `jobs.routes.js` (`GET /stream`, `POST /:id/retry`, `POST /:id/cancel`) → `jobStream.service.js` → `packages/queue/src/events.js` ↔ `apps/worker/src/processors/shared.js` (`runJobLifecycle`) → `JobDetailModal.jsx`

### Trace 6 — Transactional & Alert Email Delivery
`auth.service.js` / `organizations.routes.js` / `deliveries.service.js` → `notification.service.js` → `queue.service.js` (`outboxEvent`) → `outboxDispatcher.js` → `operations.processor.js` (`notifications` queue) → `packages/email/src/emailService.js` → `templates.js` → `consoleProvider.js` / `smtpProvider.js`

### Trace 7 — Future Python AI/ML Seam (Where Phase C Plugs In)
`IntelligencePages.jsx` → `forecasts.routes.js` / `anomalies.routes.js` / `simulations.routes.js` / `assistant.routes.js` → `queue.service.js` → `outboxDispatcher.js` → `apps/worker/src/processors/handlers/aiPending.processor.js` → writes into the 8 models in Phase 5G.

---

## Quick-Reference: "Where Do I Edit When I Want to Change X?"

| Task | Exact files to touch (in order) |
|---|---|
| **Add a new enum value or status** | `packages/contracts/src/enums.js` → relevant `packages/contracts/src/schemas/*.js` → relevant `apps/api/src/database/models/*.model.js` → API route/service → Web UI modal/page |
| **Add a new permission / role rule** | `packages/contracts/src/rbac.js` → Express `requirePermission(...)` → Web `can(...)` checks |
| **Add a new field to an entity** | Zod schema in `packages/contracts/src/schemas/` → Mongoose model → API route/service + serializer (`utils/serialize.js` if shared) → `apps/web/src/features/<domain>/` → tests |
| **Add a new API endpoint** | Zod schema (`packages/contracts`) → API service/controller/route → mount in `apps/api/src/routes/v1.js` → document in `apps/api/src/config/swagger.js` → add method in `apps/web/src/api/endpoints.js` → call from feature UI |
| **Add a new background job / queue** | `packages/queue/src/constants.js` → producer calls `enqueueJobWithOutbox` in API → add handler in `apps/worker/src/processors/handlers/` → register in `apps/worker/src/processors/index.js` → verify in `apps/worker/tests/worker.test.js` |
| **Add a new email template** | `packages/email/src/templates.js` → `packages/email/tests/email.test.js` → call via `notification.service.js` / `operations.processor.js` |
| **Add a new frontend page or tab** | Feature component in `apps/web/src/features/` → route in `apps/web/src/App.jsx` → nav link in `apps/web/src/components/layout/AppShell.jsx` → API method in `apps/web/src/api/endpoints.js` |
| **Change money/inventory/variance math** | `packages/utils/src/` first (so API + Worker + Web stay identical) → add unit test in `apps/api/tests/utils.test.js` / `apps/web/src/__tests__/core.test.jsx` |

---

## Verification Checklist Before Making Your First Change

- Run `npm run lint` to confirm syntax checks across all packages/apps.
- Run `npm run test` to run email, storage, queue, worker, API, and web suites (no manual Redis/Mongo needed for most; API spins up `mongodb-memory-server`).
- Keep `npm run test:e2e` in mind after major UI/workflow edits.
- Check `npm run db:indexes` whenever you add or edit a Mongoose index.
