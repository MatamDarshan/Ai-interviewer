# Backup, Restore, and Disaster Recovery

## What is backed up

- PostgreSQL: full custom-format dump (`pg_dump -Fc`) of the application database, including Prisma migration history.
- `api_storage` volume: encrypted resume files and quarantine artifacts (optional when the API container is running).
- Qdrant: derived retrieval index. It can be rebuilt from PostgreSQL/source documents, so it is not in the critical backup set. A snapshot recipe is provided below.
- Redis: cache/session-lock data; not part of the critical backup set.

All backups are written to `backups/` (gitignored) with a UTC timestamp and SHA256 checksums. Copy them off-host and encrypt at rest.

## Create a backup

```bash
./scripts/backup-postgres.sh
```

The script:

1. Verifies the Compose PostgreSQL container is running.
2. Writes `backups/postgres-<timestamp>.dump`.
3. Validates the archive with `pg_restore -l`.
4. Backs up `/app/storage` from the API container when it is running.
5. Writes `SHA256SUMS-<timestamp>.txt`.

Verified locally: the dump restored to a clean database and produced the expected 31 public tables.

## Restore to a separate verification database

```bash
./scripts/restore-postgres.sh backups/postgres-<timestamp>.dump autonomous_interviewer_restore_test
```

Then inspect it and drop it:

```bash
docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres \
  psql -U "$POSTGRES_USER" -d autonomous_interviewer_restore_test -tAc \
  'SELECT count(*) FROM users'

docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres \
  psql -U "$POSTGRES_USER" -d postgres -c 'DROP DATABASE autonomous_interviewer_restore_test'
```

## Restore over a live database

**Destructive.** Take a fresh backup first, stop the API/AI workers, and require explicit confirmation:

```bash
./scripts/restore-postgres.sh --yes \
  --storage backups/api-storage-<timestamp>.tar.gz \
  backups/postgres-<timestamp>.dump autonomous_interviewer
```

The script terminates existing connections, restores with `pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error`, optionally extracts the encrypted storage archive, and prints the public table count.

For production, prefer restoring into a new database, verifying it, and then updating `DATABASE_URL` to point at it. This avoids serving partially restored data.

## Optional Qdrant snapshot

Run from a host with the production Compose environment loaded:

```bash
docker compose --env-file .env \
  -f infra/docker-compose.yml \
  -f infra/docker-compose.coding.yml \
  -f infra/docker-compose.prod.yml \
  --profile full exec -T ai-service python - <<'PY'
import json, os, urllib.request
base = os.environ["QDRANT_URL"].rstrip("/")
collection = os.environ.get("KB_QDRANT_COLLECTION", "cse_kb_v1_minilm_384")
key = os.environ.get("QDRANT_API_KEY", "")
headers = {"Content-Type": "application/json"}
if key:
    headers["api-key"] = key

def request(path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(base + path, data=body, headers=headers,
                                 method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=60) as res:
        return res.read()

created = json.loads(request(f"/collections/{collection}/snapshots"))
name = created["result"]["name"]
with open(f"/tmp/{name}", "wb") as fh:
    fh.write(request(f"/collections/{collection}/snapshots/{name}"))
print(f"/tmp/{name}")
PY

docker compose --env-file .env \
  -f infra/docker-compose.yml \
  -f infra/docker-compose.coding.yml \
  -f infra/docker-compose.prod.yml \
  --profile full cp ai-service:/tmp/<snapshot-name> backups/
```

Restore via Qdrant's collection snapshot API after bringing up an empty `qdrant` container, then re-run `npm run kb:seed` if domains/topics were not included.

## Recovery checklist

1. Confirm secrets and `DATABASE_URL` point at the restored database.
2. Run `npm run db:migrate:deploy` only if the restored dump predates the current schema.
3. Verify `/health/ready` reports all dependencies healthy.
4. Verify resume download/decryption for a known candidate.
5. Verify KB retrieval returns evidence for a seeded domain.
6. Rebuild Qdrant from the snapshot (or source corpus) before enabling interviews.
