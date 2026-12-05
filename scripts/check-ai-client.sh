#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMMITTED_OPENAPI="${ROOT_DIR}/packages/contracts/openapi/ai-services.openapi.json"
COMMITTED_TS_SCHEMA="${ROOT_DIR}/packages/contracts/src/ai-client/schema.d.ts"

if [[ ! -f "${COMMITTED_OPENAPI}" ]] || [[ ! -f "${COMMITTED_TS_SCHEMA}" ]]; then
  echo "ERROR: Generated contract files are missing. Run 'pnpm contracts:generate'." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

TMP_OPENAPI="${TMP_DIR}/ai-services.openapi.json"
TMP_TS_SCHEMA="${TMP_DIR}/schema.d.ts"

(
  cd "${ROOT_DIR}/ai-services"
  uv run python -m app.export_openapi "${TMP_OPENAPI}"
)

pnpm --filter @supplysense/contracts exec openapi-typescript "${TMP_OPENAPI}" -o "${TMP_TS_SCHEMA}"

if ! diff -u "${COMMITTED_OPENAPI}" "${TMP_OPENAPI}"; then
  echo "ERROR: OpenAPI specification drift detected. Run 'pnpm contracts:generate'." >&2
  exit 1
fi

if ! diff -u "${COMMITTED_TS_SCHEMA}" "${TMP_TS_SCHEMA}"; then
  echo "ERROR: TypeScript AI client drift detected. Run 'pnpm contracts:generate'." >&2
  exit 1
fi

echo "AI OpenAPI and TypeScript contracts are up to date."
