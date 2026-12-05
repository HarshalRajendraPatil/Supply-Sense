# SupplySense

AI-powered B2B procurement and supplier risk intelligence platform.

## Architecture Overview

- **`apps/web`** — React + TypeScript + Vite + Tailwind CSS presentation layer. Communicates exclusively with `apps/api`.
- **`apps/api`** — NestJS modular monolith owning public REST APIs (`/api/v1`), Swagger docs (`/docs`), auth/RBAC, tenant isolation, PostgreSQL writes, and BullMQ orchestration.
- **`ai-services`** — Private Python 3.12 FastAPI services (`uv`) executing OCR, NLP, embeddings, forecasting, anomaly detection, supplier risk, and OR-Tools optimization behind `X-Service-Token` authentication.
- **`packages/contracts`** — OpenAPI specification exported from FastAPI and the generated TypeScript client (`openapi-typescript` + `openapi-fetch`) consumed by `apps/api`.
- **`docker-compose.yml`** — Local backing services: PostgreSQL (`pgvector/pgvector:pg16`), Redis (`redis:7-alpine` with AOF and `noeviction`), and RustFS (`rustfs/rustfs:latest` S3-compatible storage with private bucket initialization).

## Prerequisites

- **Node.js** `>= 22`
- **pnpm** `10.12.1` (pinned in `package.json`)
- **uv** (manages Python 3.12 automatically from `ai-services/.python-version`)
- **Docker** with Docker Compose v2

## Quick Start (Local Development)

1. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

2. **Start backing infrastructure (PostgreSQL/pgvector, Redis, RustFS S3):**

   ```bash
   pnpm dev:infra
   ```

3. **Install JavaScript and Python dependencies:**

   ```bash
   pnpm install
   cd ai-services && uv sync && cd ..
   ```

4. **Generate/verify the Node–Python OpenAPI client:**

   ```bash
   pnpm contracts:generate
   pnpm contracts:check
   ```

5. **Start the applications (in separate terminals):**

   ```bash
   pnpm dev:ai     # FastAPI on http://localhost:8000 (/health, /ready)
   pnpm dev:api    # NestJS API on http://localhost:3000/api/v1 (Swagger: /docs)
   pnpm dev:web    # React Web app on http://localhost:5173
   ```

   Alternatively, build and run the entire containerized stack:

   ```bash
   docker compose --profile app up --build -d
   ```

## Verification & Quality Gates

```bash
pnpm format:check
pnpm lint
pnpm contracts:check
pnpm build
pnpm typecheck
pnpm test
pnpm --filter @supplysense/api test:e2e
docker compose config --quiet
```

## Documentation

- [`docs/architecture-decisions.md`](./docs/architecture-decisions.md)
- [`PRD.md`](./PRD.md)
- [`SupplySense_Implementation_Plan_v1_2.md`](./SupplySense_Implementation_Plan_v1_2.md)
