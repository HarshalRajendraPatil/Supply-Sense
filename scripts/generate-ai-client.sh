#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OPENAPI_OUT="${ROOT_DIR}/packages/contracts/openapi/ai-services.openapi.json"
TS_SCHEMA_OUT="${ROOT_DIR}/packages/contracts/src/ai-client/schema.d.ts"

echo "Exporting FastAPI OpenAPI specification..."
(
  cd "${ROOT_DIR}/ai-services"
  uv run python -m app.export_openapi "${OPENAPI_OUT}"
)

echo "Generating TypeScript AI client definitions..."
pnpm --filter @supplysense/contracts exec openapi-typescript "${OPENAPI_OUT}" -o "${TS_SCHEMA_OUT}"

echo "Building @supplysense/contracts..."
pnpm --filter @supplysense/contracts build

echo "AI contract generation complete."
