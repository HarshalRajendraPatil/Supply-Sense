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
  Svc --> DB["MongoDB Atlas\n(34 Mongoose Models)"]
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

## Extension Seams for Next Phases
- **Storage:** Replace `LocalStorageAdapter` in `apps/api/src/services/storage/storageAdapter.js` with S3/MinIO.
- **Queues:** Attach an outbox dispatcher reading `outboxEvents` to push BullMQ jobs (`apps/worker/`).
- **Python AI/ML:** Implement private FastAPI services (`ai-services/`) and call them from Node.js BullMQ workers; persist validated outputs into existing MongoDB collections (`demandForecasts`, `priceAnomalies`, `supplierRiskPredictions`, `simulationRuns`, `modelVersions`).
