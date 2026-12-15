# Production / Staging Deployment

This project ships a reproducible Compose stack. There are two supported modes:

1. **Local production-parity staging** — same containers and health checks as production, with Caddy's internal CA on `https://localhost:8443`.
2. **Public production** — same stack with Caddy automatic ACME TLS on `https://<public-host>`.

No remote staging host is assumed. The code-runner broker uses the host Docker socket for sandbox containers; for a hardened multi-host deployment, run the broker on a dedicated runner host and point `CODE_RUNNER_URL` at it.

## 1. Secrets and required configuration

Start from `.env.example`:

```bash
cp .env.example .env
chmod 600 .env
```

Replace **every** placeholder in `.env` before exposing the stack:

| Variable | Requirement |
| :-- | :-- |
| `POSTGRES_PASSWORD` | Strong unique password |
| `INTERNAL_SERVICE_HMAC_SECRET` | >= 16 chars, shared by API and AI service |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | >= 16 chars, distinct |
| `FILE_ENCRYPTION_KEY` | 64 hex chars (AES-256) |
| `CODE_RUNNER_TOKEN` | >= 32 chars, shared by API and broker |
| `GEMINI_API_KEY` | Required for real AI analysis; leave empty only for offline mock demos |
| `CORS_ORIGIN` | In production overlay this is overridden by `PUBLIC_BASE_URL` |
| `PUBLIC_BASE_URL` | Exact HTTPS origin, e.g. `https://interview.example.com` |
| `ACME_EMAIL` | Required for `Caddyfile.production` |

Production validation rejects placeholder secrets and wildcard CORS. The deterministic mock provider is **disabled** when `APP_ENV=production`; never deploy with `LLM_PRIMARY_PROVIDER=mock` to a real environment.

Generate a key:

```bash
openssl rand -hex 32   # FILE_ENCRYPTION_KEY
openssl rand -hex 32   # JWT_ACCESS_SECRET
openssl rand -hex 32   # JWT_REFRESH_SECRET
openssl rand -hex 32   # INTERNAL_SERVICE_HMAC_SECRET
openssl rand -hex 32   # CODE_RUNNER_TOKEN
```

## 2. Local production-parity staging

```bash
PUBLIC_HOST=localhost \
HTTPS_PORT=8443 \
HTTP_PORT=80 \
PUBLIC_BASE_URL=https://localhost:8443 \
CADDYFILE=Caddyfile.staging \
STAGING_LLM_PROVIDER=mock \
docker compose --env-file .env \
  -f infra/docker-compose.yml \
  -f infra/docker-compose.coding.yml \
  -f infra/docker-compose.prod.yml \
  -f infra/docker-compose.staging.yml \
  --profile full up -d --build
```

`infra/docker-compose.staging.yml` sets `APP_ENV=staging` and defaults `STAGING_LLM_PROVIDER=mock`. Staging mode is the only mode that permits the deterministic mock provider; it is for offline demos and CI only. To exercise real AI in staging, set `STAGING_LLM_PROVIDER=gemini` and a real `GEMINI_API_KEY`. The production command in section 3 does **not** include the staging overlay and hardcodes `APP_ENV=production`, where mock mode is rejected.

The overlay removes host ports from internal services. Only Caddy publishes `8443` (and `80` for redirect handling). Database admin access is via `docker compose exec`.

The AI image pre-downloads the configured embedding model at build time. If you change `EMBEDDING_MODEL`, rebuild the `ai-service` image so the first interview request does not spend its timeout downloading model files.

Trust Caddy's local CA in the browser if you want an untrusted-warning-free session:

```bash
docker compose --env-file .env \
  -f infra/docker-compose.yml \
  -f infra/docker-compose.coding.yml \
  -f infra/docker-compose.prod.yml \
  -f infra/docker-compose.staging.yml \
  cp caddy:/data/caddy/pki/authorities/local/root.crt /tmp/caddy-staging-root.crt
# Install/import /tmp/caddy-staging-root.crt in your OS/browser trust store.
```

For smoke tests only, `curl -k` is acceptable. Do not disable TLS verification in application code.

Seed demo data (non-production credentials) after the stack is healthy:

```bash
docker compose --env-file .env \
  -f infra/docker-compose.yml \
  -f infra/docker-compose.coding.yml \
  -f infra/docker-compose.prod.yml \
  -f infra/docker-compose.staging.yml \
  --profile full exec api npm run demo:seed:prod
```

Credentials: `admin@demo.local` / `AdminDemo!2345`, `candidate@demo.local` / `CandidateDemo!2345`.

## 3. Public production

```bash
PUBLIC_HOST=interview.example.com \
HTTPS_PORT=443 \
HTTP_PORT=80 \
PUBLIC_BASE_URL=https://interview.example.com \
CADDYFILE=Caddyfile.production \
ACME_EMAIL=ops@example.com \
docker compose --env-file .env \
  -f infra/docker-compose.yml \
  -f infra/docker-compose.coding.yml \
  -f infra/docker-compose.prod.yml \
  --profile full up -d --build
```

DNS must point at the host and ports 80/443 must be reachable for ACME. Caddy templates are in `infra/caddy/`:

- `Caddyfile.staging` — `tls internal`, local CA, HTTPS on `${HTTPS_PORT}`.
- `Caddyfile.production` — automatic HTTPS, ACME account email `${ACME_EMAIL}`.

Both enforce HSTS, `nosniff`, `X-Frame-Options: DENY`, referrer/permissions policies, a web CSP, and reverse-proxy `/api/*`, `/health*`, `/metrics`, and `/socket.io/*` to the API.

## 4. Verification after deploy

```bash
BASE=https://localhost:8443   # staging; use public URL in production
curl -k -fsS "$BASE/health"
curl -k -fsS "$BASE/health/ready"
curl -k -fsS "$BASE/metrics" | head -20
```

`/health/ready` must report healthy `postgres`, `redis`, `qdrant`, `aiService`, `codeRunner`, and `clamav`. Then sign in through the browser and confirm the System Diagnostics tab shows all healthy rows.

Run browser and accessibility tests against staging by setting `PLAYWRIGHT_BASE_URL` and `E2E_*` credentials (the built web bundle must use the same `VITE_API_BASE_URL` origin, so rebuild with `PUBLIC_BASE_URL` for that check).

## 5. Release, rollback, and migrations

Prisma migrations run automatically via the one-shot `migrate` service (`migrate deploy`) before the API starts.

Before deploying a new release, keep the last known-good images:

```bash
docker tag ai-autonomous-interviewer-api:prod ai-autonomous-interviewer-api:known-good
docker tag ai-autonomous-interviewer-web:prod ai-autonomous-interviewer-web:known-good
docker tag ai-autonomous-interviewer-ai:prod  ai-autonomous-interviewer-ai:known-good
```

Roll back application containers without running migrations:

```bash
API_IMAGE=ai-autonomous-interviewer-api:known-good \
WEB_IMAGE=ai-autonomous-interviewer-web:known-good \
AI_IMAGE=ai-autonomous-interviewer-ai:known-good \
PUBLIC_HOST=localhost HTTPS_PORT=8443 PUBLIC_BASE_URL=https://localhost:8443 \
scripts/rollback.sh --dry-run   # remove --dry-run to apply
```

If the rollback crosses a migration, restore the matching PostgreSQL backup first (see `docs/operations/backup-restore.md`). Migrations are forward-only.

## 6. Operational limits and notes

- `qdrant` runs with `nofile=65536:65536`; low file-descriptor limits caused `Too many open files` and 5-second Qdrant timeouts during repeated indexing. Keep this ulimit.
- Resource limits are set in the overlay: API 512 MiB, AI 1.5 GiB, Qdrant 1 GiB, ClamAV 2 GiB, broker 256 MiB, web/Caddy 128 MiB.
- Logs are json-file capped at 10 MiB x 3 per container. Ship them to a central sink for production.
- Encrypted resume/quarantine files live in the `api_storage` volume; back it up with PostgreSQL (next guide).
- Redis is a cache/lock store and is not part of the critical backup set.
