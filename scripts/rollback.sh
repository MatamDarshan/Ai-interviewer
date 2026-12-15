#!/usr/bin/env bash
# Roll the application containers back to previously built image tags.
#
# PostgreSQL migrations are forward-only. If the rollback crosses a migration,
# restore the matching database backup from scripts/backup-postgres.sh instead
# of relying on this script.
#
# Before deploying a new release, tag the known-good images so they remain
# available for rollback:
#   docker tag ai-autonomous-interviewer-api:prod ai-autonomous-interviewer-api:known-good
#   docker tag ai-autonomous-interviewer-web:prod ai-autonomous-interviewer-web:known-good
#   docker tag ai-autonomous-interviewer-ai:prod  ai-autonomous-interviewer-ai:known-good
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-${ROOT_DIR}/.env}"
COMPOSE=(
  docker compose --env-file "${ENV_FILE}"
  -f "${ROOT_DIR}/infra/docker-compose.yml"
  -f "${ROOT_DIR}/infra/docker-compose.coding.yml"
  -f "${ROOT_DIR}/infra/docker-compose.prod.yml"
  --profile full
)

usage() {
  cat <<'USAGE'
Usage:
  API_IMAGE=<tag> WEB_IMAGE=<tag> AI_IMAGE=<tag> scripts/rollback.sh [--dry-run]

Required environment overrides:
  API_IMAGE   Previous API image tag
  WEB_IMAGE   Previous web image tag
  AI_IMAGE    Previous AI service image tag
  PUBLIC_HOST, HTTPS_PORT, PUBLIC_BASE_URL, CADDYFILE (same values used at deploy time)

The script never runs Prisma migrations. Restore a matching database backup if
the rollback crosses a migration.
USAGE
}

DRY_RUN=false
if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  usage
  exit 0
fi
if [[ "${1:-}" == "--dry-run" ]]; then
  DRY_RUN=true
  shift
fi
if [[ $# -ne 0 ]]; then
  usage
  exit 1
fi

for name in API_IMAGE WEB_IMAGE AI_IMAGE; do
  if [[ -z "${!name:-}" ]]; then
    echo "${name} is required." >&2
    usage
    exit 1
  fi
done

for image in "${API_IMAGE}" "${WEB_IMAGE}" "${AI_IMAGE}"; do
  if ! docker image inspect "${image}" >/dev/null 2>&1; then
    echo "Image not found locally: ${image}" >&2
    echo "Available project images:" >&2
    docker images --format '  {{.Repository}}:{{.Tag}}' | grep 'ai-autonomous-interviewer' >&2 || true
    exit 1
  fi
done

cat <<EOF
Rolling application containers back to:
  API:  ${API_IMAGE}
  Web:  ${WEB_IMAGE}
  AI:   ${AI_IMAGE}

Migrations are not run. Confirm the database schema is compatible before continuing.
EOF

if [[ "${DRY_RUN}" == "true" ]]; then
  echo "Dry run only. Command would be:"
  printf '  '; printf '%q ' "${COMPOSE[@]}"; echo "up -d --no-deps --no-build api web ai-service caddy"
  exit 0
fi

"${COMPOSE[@]}" up -d --no-deps --no-build api web ai-service caddy

echo "Rollback containers started. Verify /health/ready through the reverse proxy before closing the incident."
