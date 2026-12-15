#!/usr/bin/env bash
# Restore a PostgreSQL custom-format dump created by scripts/backup-postgres.sh.
#
# Safety: restoring into an existing database destroys its current contents.
# Pass --yes to confirm. The recommended production flow is to restore into a
# new database, verify it, then point DATABASE_URL at it.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-${ROOT_DIR}/.env}"
COMPOSE=(docker compose --env-file "${ENV_FILE}" -f "${ROOT_DIR}/infra/docker-compose.yml")

usage() {
  cat <<'USAGE'
Usage:
  scripts/restore-postgres.sh [--yes] [--storage <api-storage.tar.gz>] <postgres.dump> [target_database]

Examples:
  scripts/restore-postgres.sh --yes backups/postgres-20261213T120000Z.dump
  scripts/restore-postgres.sh --yes --storage backups/api-storage-20261213T120000Z.tar.gz \
    backups/postgres-20261213T120000Z.dump autonomous_interviewer_restore
USAGE
}

CONFIRM=false
STORAGE_ARCHIVE=""
POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --yes)
      CONFIRM=true
      shift
      ;;
    --storage)
      if [[ $# -lt 2 ]]; then
        echo "--storage requires a file path" >&2
        usage
        exit 1
      fi
      STORAGE_ARCHIVE="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

if [[ ${#POSITIONAL[@]} -lt 1 || ${#POSITIONAL[@]} -gt 2 ]]; then
  usage
  exit 1
fi

DUMP_FILE="${POSITIONAL[0]}"
TARGET_DB="${POSITIONAL[1]:-}"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing environment file: ${ENV_FILE}" >&2
  exit 1
fi
if [[ ! -s "${DUMP_FILE}" ]]; then
  echo "Dump file not found or empty: ${DUMP_FILE}" >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a
source "${ENV_FILE}"
set +a

TARGET_DB="${TARGET_DB:-${POSTGRES_DB}}"
if [[ ! "${TARGET_DB}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
  echo "Invalid target database name: ${TARGET_DB}" >&2
  exit 1
fi

if ! "${COMPOSE[@]}" ps --status running --services | grep -qx 'postgres'; then
  echo "PostgreSQL container is not running for this Compose project." >&2
  exit 1
fi

DB_EXISTS="$("${COMPOSE[@]}" exec -T postgres \
  psql -U "${POSTGRES_USER}" -d postgres -tAc \
  "SELECT 1 FROM pg_database WHERE datname = '${TARGET_DB}'" | tr -d '[:space:]')"

if [[ "${DB_EXISTS}" == "1" && "${CONFIRM}" != "true" ]]; then
  echo "Target database '${TARGET_DB}' already exists." >&2
  echo "Re-run with --yes after taking a backup of the current database." >&2
  exit 1
fi

if [[ "${DB_EXISTS}" != "1" ]]; then
  echo "Creating database ${TARGET_DB}"
  "${COMPOSE[@]}" exec -T postgres \
    psql -U "${POSTGRES_USER}" -d postgres -v ON_ERROR_STOP=1 \
    -c "CREATE DATABASE \"${TARGET_DB}\""
else
  echo "Terminating existing connections to ${TARGET_DB}"
  "${COMPOSE[@]}" exec -T postgres \
    psql -U "${POSTGRES_USER}" -d postgres -v ON_ERROR_STOP=1 \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TARGET_DB}' AND pid <> pg_backend_pid()" \
    >/dev/null
fi

echo "Restoring ${DUMP_FILE} into ${TARGET_DB}"
"${COMPOSE[@]}" exec -T postgres \
  pg_restore -U "${POSTGRES_USER}" -d "${TARGET_DB}" \
  --clean --if-exists --no-owner --no-privileges --exit-on-error < "${DUMP_FILE}"

if [[ -n "${STORAGE_ARCHIVE}" ]]; then
  if [[ ! -s "${STORAGE_ARCHIVE}" ]]; then
    echo "Storage archive not found or empty: ${STORAGE_ARCHIVE}" >&2
    exit 1
  fi
  echo "Restoring encrypted storage archive ${STORAGE_ARCHIVE}"
  echo "Stop the api service before doing this in a live environment."
  STORAGE_DIR="$(cd "$(dirname "${STORAGE_ARCHIVE}")" && pwd)"
  STORAGE_NAME="$(basename "${STORAGE_ARCHIVE}")"
  PROJECT_NAME="$(sed -n 's/^name:[[:space:]]*//p' "${ROOT_DIR}/infra/docker-compose.yml" | head -1)"
  STORAGE_VOLUME="${PROJECT_NAME}_api_storage"
  docker run --rm \
    -v "${STORAGE_VOLUME}:/data" \
    -v "${STORAGE_DIR}:/backup:ro" \
    alpine:3.20 sh -c "tar xzf '/backup/${STORAGE_NAME}' -C /data"
fi

TABLE_COUNT="$("${COMPOSE[@]}" exec -T postgres \
  psql -U "${POSTGRES_USER}" -d "${TARGET_DB}" -tAc \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'" | tr -d '[:space:]')"

echo "Restore complete. Public table count in ${TARGET_DB}: ${TABLE_COUNT}"
echo "Verify application readiness, then update DATABASE_URL to target ${TARGET_DB} if required."
