# Phase 8 Production Readiness Audit

Date: 2026-12-14

Scope: production readiness for the existing Phase 1–7 system. No Phase 9 features were started. The work covers security, observability, retention, offline AI determinism, browser/accessibility verification, CI, TLS deployment, backups, and release/rollback.

## Verdict

| Environment | Verdict | Basis |
| :-- | :-- | :-- |
| Local development / demo | **Go** | Full local stack and demo seed verified. |
| Local production-parity staging | **Go** | Compose + Caddy TLS stack deployed on `https://localhost:9443`; all dependencies healthy; 5/5 browser/axe tests passed. Staging used the deterministic mock AI provider. |
| Public production | **Conditional** | Local checks cover deployment mechanics, migrations, TLS configuration, health checks, backup and recovery, and live Gemini with synthetic inputs. The target deployment and its CI results still require verification. |

Production is **not** claimed as fully verified on the basis of builds or mocked AI output.

## Verification evidence

All commands were run from the repository root unless noted.

| Check | Command | Actual result |
| :-- | :-- | :-- |
| Node typecheck | `npm run typecheck` | exit 0 |
| Node build | `npm run build` | exit 0 |
| Node unit tests | `npm test` | **39 passed** (shared 6, API 28, web 5) |
| Python tests | `apps/ai-service/.venv/bin/pytest -q` | **34 passed**, 2 warnings |
| Prisma migrations | `prisma migrate status` | 9 migrations, database schema up to date |
| Live integration | `TEST_CODE_RUNNER_URL=http://127.0.0.1:8200 npm run test:integration --workspace=@interviewer/api` | **12 passed / 0 skipped** |
| Browser + axe, local preview | `npm run test:e2e --workspace=@interviewer/web` | **5 passed** |
| Browser + axe, staging TLS | `PLAYWRIGHT_BASE_URL=https://localhost:9443 PLAYWRIGHT_IGNORE_HTTPS_ERRORS=true PLAYWRIGHT_SKIP_WEB_SERVER=true npx playwright test` | **5 passed** |
| Sandbox smoke | `CODE_RUNNER_URL=http://127.0.0.1:8200 python3 apps/code-runner/smoke_test.py` | exit 0; Python, JavaScript, C, C++, Java plus wrong-answer, compile, runtime, time, output, and resource-limit checks |
| Production Compose config | `docker compose ... --profile full config` | exit 0 |
| Caddy staging config | `caddy validate` | valid |
| Caddy production config | `caddy validate` | valid |
| Staging readiness | `curl -k https://localhost:9443/health/ready` | all of `postgres`, `redis`, `qdrant`, `aiService`, `codeRunner`, `clamav` healthy |
| Staging web/metrics | `curl -k https://localhost:9443/` and `/metrics` | web 200; Prometheus metrics returned |
| Admin AI bridge | `POST /api/v1/system/ai-ping` with admin bearer token | 200; AI service echoed the message |
| Retention endpoint | `POST /api/v1/admin/retention/purge` with admin bearer token | 200; zero expired rows in the current database |
| PostgreSQL backup/restore | `scripts/backup-postgres.sh` and `scripts/restore-postgres.sh` | dump validated; restored to a clean test database with 31 public tables and the expected `users` rows; test database dropped |
| Rollback | `scripts/rollback.sh --dry-run` | known-good image-tag path validated |

The integration, browser, and staging runs above used `LLM_PRIMARY_PROVIDER=mock` (`provider=mock`, `model=deterministic-mock-v1`). This is explicitly not evidence of real Gemini quality or availability.

## Production-parity staging deployment

- Compose project: `interviewer-staging` (isolated from the development project).
- Public entry point: `https://localhost:9443` through Caddy with its local CA.
- Overlay: `infra/docker-compose.prod.yml`, base `infra/docker-compose.yml`, coding overlay `infra/docker-compose.coding.yml`.
- AI mode: the additive `infra/docker-compose.staging.yml` overlay sets `APP_ENV=staging` and `LLM_PRIMARY_PROVIDER=mock` because no Gemini key was available. The production overlay hardcodes `APP_ENV=production` and never includes the staging overlay.
- Migration job: `migrate` ran `prisma migrate deploy`; all 9 migrations applied successfully.
- Demo seed: `npm run demo:seed:prod` inside the API container created the admin, candidate, company/role, resume, and verified demo claims.
- Browser result: 5/5 passed, including the candidate interview session, answer submission, turn history, and axe checks.

## Defects fixed in Phase 8

| Area | Defect / gap | Fix |
| :-- | :-- | :-- |
| Test isolation | Vitest collected the Playwright spec and failed the unit suite. | Added `apps/web/vitest.config.ts` restricting Vitest to `src/**/*.test.{ts,tsx}`. |
| Staging cold start | First interview request downloaded the embedding model and exceeded the 10 s client wait. | Bake the embedding model into the AI image at build time. |
| Qdrant indexing | Repeated KB indexing returned 502s because Qdrant exhausted file descriptors. | Added `nofile=65536:65536` for PostgreSQL, Redis, and Qdrant. |
| Multi-project deployment | Hardcoded `container_name` values prevented an isolated staging project. | Removed hardcoded names from the active Compose files and updated docs to use Compose service names. |
| External Playwright runs | Playwright tried to start the local preview server and rejected Caddy's local CA. | Added `PLAYWRIGHT_SKIP_WEB_SERVER` and `PLAYWRIGHT_IGNORE_HTTPS_ERRORS`. |
| Production demo seed | The runtime API image did not contain the TypeScript seed source. | Added compiled `demo:seed:prod` and `admin:bootstrap:prod` scripts. |
| Logging | Cookies, tokens, nonces, API keys, and secrets could reach structured logs. | Expanded logger redaction and safe pino-http serializers. |
| Error leakage | Production 500 responses could expose raw exception text. | Generic production error payload; details remain server-side. |
| Internal bridge | HMAC requests could be replayed. | Added `x-internal-nonce`, freshness checks, and a Python replay cache with a regression test. |
| Production configuration | Placeholder secrets and wildcard CORS were accepted. | Production env validation now rejects them. |
| LLM resilience | Provider calls had no bounded timeout/retry. | Added `LLM_REQUEST_TIMEOUT_SECONDS`, `LLM_MAX_RETRIES`, backoff, and typed provider errors. |
| Privacy retention | Expired transcripts, reports, resumes, and tokens were not purged on a schedule. | Added retention purge service, 6-hour scheduler, admin endpoint, and audit logging. |
| Health/metrics | Readiness did not include the code runner or ClamAV; no Prometheus endpoint. | Added dependency checks and `/metrics`. |
| Accessibility | Form labels, status roles, nav semantics, contrast, and keyboard scroll regions had gaps. | Added labels, roles, skip link, focus styles, contrast fixes, and axe coverage. |

## Changed files and areas

The Phase 8 baseline is on `chore/project-import` in commit `188c26b`.

- Shared contracts: `packages/shared-contracts/src/ai-service.ts`, `packages/shared-contracts/src/health.ts`.
- API: `app.ts`, `config/env.ts`, `lib/hmac.ts`, `lib/hmac.test.ts`, `lib/logger.ts`, `lib/dependencyHealth.ts` (new), `lib/metrics.ts` (new), `middleware/errorHandler.ts`, `modules/admin/admin.router.ts`, `modules/health/health.router.ts`, `modules/interview-sessions/interviewSession.service.ts`, `server.ts`, `scripts/seedDemo.ts` (new), `package.json`, and the Phase 5 integration test.
- AI service: `app/core/config.py`, `app/core/llm_provider.py`, `app/core/security.py`, `tests/test_llm_provider.py` (new), and related security/resume tests; `Dockerfile`.
- Web: `App.tsx`, `index.css`, interview/company/resume feature components, `e2e/app.spec.ts`, `playwright.config.ts`, `vitest.config.ts`, and `package.json`.
- Infra/ops: `infra/docker-compose.yml`, `infra/docker-compose.prod.yml` (new), `infra/caddy/Caddyfile.staging` and `Caddyfile.production` (new), `apps/code-runner/broker.py` health endpoint, `.github/workflows/ci.yml` (new), `scripts/backup-postgres.sh`, `restore-postgres.sh`, and `rollback.sh` (new).
- Docs and configuration: `README.md`, `.env.example`, `.gitignore`, root `package.json`/lockfile, `docs/security.md`, `docs/retention.md`, and `docs/operations/*.md` (new).

## Remaining limitations

1. **Live Gemini validation is local.** A subsequent run returned Gemini results for synthetic resume analysis, question generation, and answer evaluation using the configured provider. Repeat those checks with the target environment's credentials and model before release.
2. **Remote CI needs a green run for the updated code.** The run for `c1ebdcc` passed the Node, Python, and live integration jobs. Playwright/axe flagged the interview timer's text contrast, which the current workspace fixes. [GitHub Actions browser job](https://github.com/MatamDarshan/Ai-interviewer/actions/runs/50344452938/job/155305276693)
3. **No remote staging host.** Staging is a local production-parity Compose stack. Public DNS, ACME certificates, firewall rules, and an external TLS host were not exercised.
4. **Code runner isolation.** The broker needs the host Docker socket. It should run on a dedicated runner host in production; the local stack shares the daemon.
5. **No load, soak, or penetration testing.** Resource limits, timeouts, and rate limits are configured, but capacity and adversarial testing remain open.
6. **Physical microphone validation.** The Chromium browser suite covers voice playback, transcription, auto-submission, progression, and cancellation through simulated browser speech and the running interview API. Physical microphone checks remain open for browsers intended for deployment.
7. **Provider version warning.** The Qdrant Python client reports a compatibility warning against the deployed Qdrant server version; it did not affect the verified flows, but versions should be aligned before long-term production use.
8. **Backups are local and unencrypted at rest by default.** Copy them off-host and encrypt them as part of operations.
9. **Migrations are forward-only.** A rollback that crosses a schema change requires restoring a matching PostgreSQL backup.

## Production go-live checklist

1. Set `APP_ENV=production`, `LLM_PRIMARY_PROVIDER=gemini`, and a real `GEMINI_API_KEY`; run a live resume analysis, question generation, and answer evaluation, then inspect the returned provenance. Do not accept mock output as evidence.
2. Run `.github/workflows/ci.yml` on the target commit and require all jobs green.
3. Deploy the production Compose overlay on the real host with DNS and ACME; verify `/health/ready`, `/metrics`, browser login, and the candidate journey over the public certificate.
4. Move the code-runner broker to a dedicated host or enforce an equivalent isolation boundary.
5. Configure off-host encrypted backups, retention-aware backup deletion, and a tested restore drill.
6. Align the Qdrant client/server versions and load-test repeated KB indexing with the `nofile` limit in place.
7. Confirm secret rotation, CORS, TLS, and log shipping in the target environment.

## Bottom line

Phase 8 delivers tooling for local demos, production-parity staging, backup, restore, rollback, migrations, and TLS. Public production readiness depends on verification in the target environment, including CI, deployment, and provider credentials.
