# SupplySense Architecture Decisions

This document records the foundational tooling, architectural, and repository decisions made prior to and during Phase 0, aligned with [`PRD.md`](../PRD.md) and [`SupplySense_Implementation_Plan_v1_2.md`](../SupplySense_Implementation_Plan_v1_2.md).

## ADR-001: Monorepo & JavaScript Package Manager
- **Decision:** Use **pnpm workspaces** (`pnpm@10.12.1` pinned via `packageManager` in root `package.json`) with Node.js 22 LTS and a shared `tsconfig.base.json` (`strict: true`).
- **Workspace packages:** `apps/web`, `apps/api`, and `packages/contracts`.
- **Rationale:** Deterministic dependency hoisting, fast workspace installs, and strict separation between application packages and shared contracts.

## ADR-002: Frontend Stack (`apps/web`)
- **Decision:** **Vite + React + React Router + TypeScript + Tailwind CSS**.
- **Rationale:** Client-rendered SPA tailored for authenticated B2B operational dashboards without SSR operational overhead. The frontend communicates exclusively with the NestJS API (`/api/v1`) and never connects directly to Redis, PostgreSQL, or Python AI services.

## ADR-003: Primary Backend (`apps/api`)
- **Decision:** **NestJS modular monolith** in TypeScript (`strict: true`), startup environment validation via `@nestjs/config` + `zod`, and OpenAPI/Swagger documentation served at `/docs`.
- **API Versioning:** All public endpoints are served under `/api/v1`.
- **Ownership boundary:** NestJS owns authentication, RBAC, tenant isolation, PostgreSQL writes, BullMQ orchestration, and presigned S3/MinIO URL generation.

## ADR-004: Python AI Services (`ai-services`)
- **Decision:** **Python 3.12** managed with **`uv`** (`pyproject.toml` + `uv.lock`), **FastAPI**, **Pydantic**, **Ruff**, and **pytest**.
- **Security boundary:** Exposed only on the private internal network. Every operational endpoint requires a valid `X-Service-Token` header verified using constant-time comparison (`hmac.compare_digest`). `/health` and `/ready` remain available for container health and readiness probes.
- **Database boundary:** Python services never mutate business tables and never consume BullMQ directly.

## ADR-005: Node–Python OpenAPI Contract Pipeline (`packages/contracts`)
- **Decision:** FastAPI's OpenAPI specification is the single source of truth for the internal Node-to-Python boundary.
- **Mechanism:** `scripts/generate-ai-client.sh` exports `packages/contracts/openapi/ai-services.openapi.json` directly from the FastAPI app and generates typed TypeScript definitions (`openapi-typescript`) plus a typed client wrapper (`openapi-fetch`) in `packages/contracts/src/ai-client/`, re-exported to `apps/api/src/integrations/ai-client/`.
- **Drift protection:** `scripts/check-ai-client.sh` regenerates into a temporary location and fails CI if the checked-in schema or TypeScript client is out of date.

## ADR-006: Local Backing Services (`docker-compose.yml`)
- **Decision:** Local infrastructure uses Docker Compose with:
  - `postgres`: `pgvector/pgvector:pg16` with persistent volume and `pg_isready` healthcheck.
  - `redis`: `redis:7-alpine` configured with `--appendonly yes --maxmemory-policy noeviction` as required by BullMQ.
  - `s3` + `s3-init`: **RustFS** (`rustfs/rustfs:latest`, Apache-2.0 S3-compatible server on ports `9000`/`9001`) + `amazon/aws-cli` bucket initializer provisioning the private `supplysense-documents` bucket (selected instead of `minio/minio` because MinIO removed its free Docker Hub container images).
- **Containerized app profile:** Application services (`ai-services`, `api`, `web`) also have Dockerfiles under `infrastructure/docker/` and compose definitions under the `app` profile so the full stack can run either locally (hot reload) or fully containerized.

## ADR-007: LLM Provider Strategy
- **Decision:** Use a **provider-agnostic LLM adapter** configured via `LLM_PROVIDER` (and `LLM_API_KEY` / provider-specific env vars) so extraction, explanation, and assistant workflows are never locked into a single vendor.
- **Testing & Fallbacks:** Automated tests always run against deterministic fixtures/mocks (`LLM_PROVIDER=mock`), and extraction retains rule-based/spaCy fallbacks for structured fields.
