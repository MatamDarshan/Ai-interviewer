#!/usr/bin/env bash
# Back up the primary PostgreSQL database and the encrypted resume storage volume.
#
# Qdrant is a derived retrieval index and can be rebuilt from PostgreSQL plus the
# knowledge-base source corpus, so it is intentionally not part of the critical
# backup set. See docs/operations/backup-restore.md for a Qdrant snapshot recipe.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-${ROOT_DIR}/.env}"
BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
PG_DUMP="${BACKUP_DIR}/postgres-${STAMP}.dump"
STORAGE_ARCHIVE="${BACKUP_DIR}/api-storage-${STAMP}.tar.gz"
COMPOSE=(docker compose --env-file "${ENV_FILE}" -f "${ROOT_DIR}/infra/docker-compose.yml")

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing environment file: ${ENV_FILE}" >&2
  echo "Copy .env.example to .env and configure it first." >&2
  exit 1
fi

if ! "${COMPOSE[@]}" ps --status running --services | grep -qx 'postgres'; then
  echo "PostgreSQL container is not running for this Compose project." >&2
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
umask 077

echo "Backing up PostgreSQL to ${PG_DUMP}"
"${COMPOSE[@]}" exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "${PG_DUMP}"

if [[ ! -s "${PG_DUMP}" ]]; then
  echo "PostgreSQL backup is empty; aborting." >&2
  rm -f "${PG_DUMP}"
  exit 1
fi

if ! "${COMPOSE[@]}" exec -T postgres pg_restore -l < "${PG_DUMP}" >/dev/null; then
  echo "PostgreSQL backup failed pg_restore validation; aborting." >&2
  rm -f "${PG_DUMP}"
  exit 1
fi

if "${COMPOSE[@]}" ps --status running --services | grep -qx 'api'; then
  echo "Backing up encrypted resume/quarantine storage to ${STORAGE_ARCHIVE}"
  "${COMPOSE[@]}" exec -T api \
    tar czf - -C /app/storage . > "${STORAGE_ARCHIVE}"
else
  echo "API service is not running; skipping encrypted storage backup."
  STORAGE_ARCHIVE=""
fi

(
  cd "${BACKUP_DIR}"
  if [[ -n "${STORAGE_ARCHIVE}" ]]; then
    sha256sum "postgres-${STAMP}.dump" "api-storage-${STAMP}.tar.gz" > "SHA256SUMS-${STAMP}.txt"
  else
    sha256sum "postgres-${STAMP}.dump" > "SHA256SUMS-${STAMP}.txt"
  fi
)

echo "Backup complete:"
echo "  PostgreSQL: ${PG_DUMP}"
if [[ -n "${STORAGE_ARCHIVE}" ]]; then
  echo "  Storage:    ${STORAGE_ARCHIVE}"
fi
echo "  Checksums:  ${BACKUP_DIR}/SHA256SUMS-${STAMP}.txt"
echo "Copy these files off-host and encrypt them before storing in remote object storage."
