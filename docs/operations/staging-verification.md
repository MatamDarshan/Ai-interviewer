# Staging Verification Matrix

Run these from the repository root. "Staging" here means the local production-parity Compose stack described in `production-deployment.md`; no remote host is assumed.

## Prerequisites

```bash
cp .env.example .env    # then replace secrets
npm ci
npm run build --workspace=@interviewer/shared-contracts
npm run db:generate
npm run db:migrate:deploy --workspace=@interviewer/api

cd apps/ai-service && python3 -m venv .venv && .venv/bin/pip install -e ".[dev]" && cd ../..
docker compose --env-file .env -f infra/docker-compose.yml up -d --wait
```

Start AI service (normal provider) plus API for live integration, or use the mock provider for browser/demo runs:

```bash
# AI service: normal .env provider, http://127.0.0.1:8100
cd apps/ai-service
./.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8100
# or: LLM_PRIMARY_PROVIDER=mock ... (non-production only)

cd ../..
node apps/api/dist/server.js
```

## Commands and expected results

| Check | Command | Expected |
| :-- | :-- | :-- |
| Node typecheck | `npm run typecheck` | exit 0 |
| Node build | `npm run build` | exit 0 |
| Node unit tests | `npm test` | **39 passed** (shared 6, API 28, web 5) |
| Python tests | `apps/ai-service/.venv/bin/pytest -q` (from `apps/ai-service`) | **34 passed** |
| Migration status | `npm run db:migrate:deploy --workspace=@interviewer/api` | all migrations applied; `prisma migrate status` in sync |
| Live integration with code runner | `TEST_CODE_RUNNER_URL=http://127.0.0.1:8200 npm run test:integration --workspace=@interviewer/api` | **12 passed / 0 skipped** |
| Browser + axe (local preview) | `npm run test:e2e --workspace=@interviewer/web` | **5 passed** |
| Browser + axe (staging TLS) | command below | **5 passed** |
| Sandbox smoke | `CODE_RUNNER_URL=http://127.0.0.1:8200 python3 apps/code-runner/smoke_test.py` | all assertions pass |
| Security/HMAC/replay | covered by `npm test` and pytest | no failures |
| Compose config | see production doc command with `--profile full config` | exit 0 |

The integration suite uses the deterministic mock provider when the AI service is started with `LLM_PRIMARY_PROVIDER=mock`. Real Gemini verification requires `GEMINI_API_KEY` and is reported separately in `docs/phase8-readiness.md`.

## Production-parity staging browser run

Start the Compose stack with the staging overlay (`infra/docker-compose.staging.yml`), `STAGING_LLM_PROVIDER=mock`, and `PUBLIC_BASE_URL=https://localhost:9443`, then seed demo data with `npm run demo:seed:prod`. The overlay sets `APP_ENV=staging` for the AI service while the API keeps production settings.

```bash
PUBLIC_HOST=localhost \
HTTPS_PORT=9443 \
HTTP_PORT=8080 \
PUBLIC_BASE_URL=https://localhost:9443 \
CADDYFILE=Caddyfile.staging \
STAGING_LLM_PROVIDER=mock \
docker compose -p interviewer-staging --env-file .env \
  -f infra/docker-compose.yml \
  -f infra/docker-compose.coding.yml \
  -f infra/docker-compose.prod.yml \
  -f infra/docker-compose.staging.yml \
  --profile full up -d --build
```

Run the browser suite against Caddy, not the local preview server:

```bash
cd apps/web
PLAYWRIGHT_BASE_URL=https://localhost:9443 \
PLAYWRIGHT_IGNORE_HTTPS_ERRORS=true \
PLAYWRIGHT_SKIP_WEB_SERVER=true \
npx playwright test
```

`PLAYWRIGHT_SKIP_WEB_SERVER=true` is required so Playwright does not try to start the Vite preview server for an already-running staging URL. `PLAYWRIGHT_IGNORE_HTTPS_ERRORS=true` accepts Caddy's local CA; do not use this in a production browser test — trust the CA or use the public ACME certificate instead.

Verified result: **5 passed** (~6 s) against `https://localhost:9443`, including the candidate interview that creates a session, receives a mock-generated question, submits an answer, and renders the evaluation. The first attempt timed out because the AI container downloaded the embedding model on the first request; the model is now baked into the image, and the rerun passed without changing the test. The run was repeated after moving staging AI settings into `infra/docker-compose.staging.yml` and still passed 5/5.

## Health endpoints

```bash
curl -fsS http://127.0.0.1:4000/health
curl -fsS http://127.0.0.1:4000/health/ready
curl -fsS http://127.0.0.1:4000/metrics | head -20
curl -fsS http://127.0.0.1:8100/health
curl -fsS http://127.0.0.1:8200/health
```

`/health/ready` must include `codeRunner` and `clamav` as healthy in local staging. `/api/v1/system/ai-ping` requires an admin bearer token.

## Known environmental issue fixed

Repeated KB indexing previously returned 502 after ~5 seconds under mock mode. Root cause was Qdrant exhausting file descriptors (`Too many open files` in `qdrant` logs), not the LLM provider. The Compose stack now sets `nofile=65536:65536` for PostgreSQL, Redis, and Qdrant; after recreating the Qdrant container the same suite passes 12/12 in mock mode. Keep this limit in any deployment.
