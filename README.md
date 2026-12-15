# AI-Powered Autonomous Technical Interviewer

A contract-driven monorepo implementing resume analysis, company-grounded knowledge retrieval, deterministic question planning, adaptive technical interviews, opt-in coding execution, opt-in voice interviews, and production operations.

- `apps/web` — React + Vite + TypeScript + Tailwind UI
- `apps/api` — Node + Express + TypeScript + Socket.IO + Prisma REST API
- `apps/ai-service` — Python + FastAPI structured LLM bridge (Gemini or deterministic mock)
- `packages/shared-contracts` — Zod schemas shared by Node and Python
- `infra/` — Docker Compose base stack, coding runner, Caddy production overlay, legacy Judge0 harness
- `scripts/` — backup, restore, and rollback helpers
- `.github/workflows/ci.yml` — typecheck/build/unit, pytest, live integration, and Playwright/axe jobs

## Phase status

Phases 1–7 are preserved: infrastructure/auth, resume analysis, KB foundation and hybrid retrieval, company intelligence, autonomous text interviews, coding sandbox, and voice interviews. Phase 8 adds production readiness: log redaction, replay-safe HMAC, production env validation, health/readiness/metrics, retention purge, a deterministic offline LLM mode, browser/a11y tests, CI, TLS reverse proxy, resource limits, and backup/restore/rollback tooling.

## Quick start (local development)

```bash
cp .env.example .env
chmod 600 .env
# Replace placeholders; provide GEMINI_API_KEY for real AI analysis.
npm ci
npm run build --workspace=@interviewer/shared-contracts
npm run db:generate
npm run db:migrate:deploy --workspace=@interviewer/api

cd apps/ai-service
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
cd ../..

docker compose --env-file .env -f infra/docker-compose.yml up -d --wait
```

Run services in three terminals:

```bash
# AI service: http://127.0.0.1:8100
cd apps/ai-service && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8100

# API: http://127.0.0.1:4000
npm run dev --workspace=@interviewer/api

# Web: http://localhost:5173
npm run dev --workspace=@interviewer/web
```

Optional demo data (non-production only):

```bash
npm run demo:seed
```

Credentials: `admin@demo.local` / `AdminDemo!2345`, `candidate@demo.local` / `CandidateDemo!2345`; company `demo-acme-cloud` / `backend-engineer`.

## AI provider modes

- `LLM_PRIMARY_PROVIDER=gemini` with `GEMINI_API_KEY` — real structured generation via `gemini-4-hydrogen`.
- `LLM_PRIMARY_PROVIDER=mock` — deterministic offline outputs labelled `provider=mock`, `model=deterministic-mock-v1`. Intended for demos, browser tests, and CI; disabled when `APP_ENV=production`.

Never interpret mock results as a real Gemini assessment. The application fails closed when Gemini is configured but missing credentials or repeatedly unavailable.

## Verification

See `docs/operations/staging-verification.md` for the full matrix. Summary of the completed local verification:

| Check | Result |
| :-- | :-- |
| Node typecheck + build | pass |
| Node unit tests | 39 passed (shared 6, API 28, web 5) |
| Python pytest | 34 passed |
| Prisma migrations | applied / in sync |
| Live integration with code runner | 12 passed / 0 skipped |
| Playwright + axe browser tests (local) | 5 passed |
| Playwright + axe against production-parity staging | 5 passed |
| Code-runner sandbox smoke | all assertions pass |
| Production Compose config + Caddy TLS configs | valid |

Run them yourself:

```bash
npm run typecheck
npm run build
npm test
(cd apps/ai-service && .venv/bin/pytest -q)
TEST_CODE_RUNNER_URL=http://127.0.0.1:8200 npm run test:integration --workspace=@interviewer/api
npm run test:e2e --workspace=@interviewer/web
```

CI runs the same categories in `.github/workflows/ci.yml`.

## Deployment and operations

- `docs/operations/production-deployment.md` — local staging and public production Compose commands, Caddy TLS, secrets, health checks, release/rollback.
- `docs/operations/backup-restore.md` — PostgreSQL and encrypted-storage backup/restore, optional Qdrant snapshot.
- `docs/operations/staging-verification.md` — commands and expected counts.
- `docs/security.md` — auth/RBAC, redaction, HMAC replay protection, sandbox, browser security.
- `docs/retention.md` — retention windows, scheduled purge, admin endpoint.
- `docs/phase8-readiness.md` — final audit and limitations.
- `docs/api/phase*.md` — REST references for phases 2–7.

## Important constraints

- Never commit `.env`, keys, tokens, or backup archives.
- Wildcard CORS and placeholder secrets are rejected in production.
- Qdrant requires `nofile=65536:65536`; low limits caused 502s during repeated indexing.
- The code-runner broker uses the Docker socket; isolate it in production.

## Historical Judge0 harness

`infra/docker-compose.judge0.yml` is a legacy cgroup compatibility experiment only. It is not used by the active application; Phase 6 uses the dedicated `apps/code-runner` sandbox. If you run the legacy harness, supply `JUDGE0_*` variables yourself; they are intentionally absent from `.env.example`.
