# Security and Privacy Controls

## Authentication and authorization

- JWT access/refresh tokens with separate secrets and configurable TTLs.
- Refresh-token rotation with replay detection; `AUTH_TOKEN_RETENTION_DAYS` bounds stored token history.
- RBAC enforces `ADMIN`, `REVIEWER`, and `CANDIDATE` boundaries. Admin-only endpoints include user management, audit logs, retention purge, and AI ping.
- Ownership checks prevent candidates from reading or mutating another candidate's resumes, sessions, reports, or consents.

## Logging and error handling

- `apps/api/src/lib/logger.ts` redacts cookies, `set-cookie`, authorization, access/refresh tokens, nonce, API keys, secrets, and password-like fields from structured logs.
- pino-http serializers avoid dumping full request/response bodies.
- Production `500` responses return a generic message; raw exception text is never sent to clients.
- The AI provider logs only error type and attempt count; prompts and responses are never logged on failure.

## Internal service bridge

- Node → Python internal calls use HMAC-SHA256 over `timestamp.nonce.METHOD.path.body`.
- Python validates timestamp freshness and keeps an in-memory nonce replay cache.
- Shared contract includes `x-internal-nonce`; a replay test proves a second identical request is rejected.
- `/api/v1/system/ai-ping` is admin-authenticated rather than public.

## Uploads and storage

- ClamAV scans every uploaded resume; infected files are quarantined. If ClamAV is unavailable the upload fails closed (503), never bypasses scanning.
- Clean files are encrypted at rest with `FILE_ENCRYPTION_KEY` (AES-256) and stored under `storage/` / `api_storage`.
- File type, size, and MIME checks are enforced; untrusted resume text is delimited before being sent to the LLM.

## Coding sandbox

- Dedicated broker with bearer token, request size limits, bounded slots, timeouts, and output caps.
- Sandbox containers run with `--network=none`, `--ipc=none`, `--read-only`, `no-new-privileges`, seccomp builtin, all capabilities dropped, non-root UID 65532, PID/CPU/memory limits, and tiny tmpfs mounts.
- Supported languages are executed via the same isolated image; smoke tests cover all five.
- In production the broker should be isolated on a dedicated runner host because it requires access to the Docker socket.

## Transport and browser

- Caddy terminates TLS with HSTS, `nosniff`, `X-Frame-Options: DENY`, referrer/permissions policies, and a restrictive CSP for the web UI.
- CORS is driven by `PUBLIC_BASE_URL` in production; wildcard origins are rejected by production env validation.
- Playwright + axe checks landing, mobile layout, auth, profile/consent, resumes, audit console, and interview journey for serious/critical WCAG A/AA violations. Skip link, labelled form controls, keyboard-reachable scroll regions, and contrast fixes were applied.

## Production validation

`apps/api/src/config/env.ts` rejects placeholder secrets and wildcard CORS when `APP_ENV=production`. The AI service refuses `LLM_PRIMARY_PROVIDER=mock` in production and requires a non-empty `GEMINI_API_KEY` for real analysis. Health, readiness, and Prometheus metrics expose dependency state without exposing secrets.

## Limitations

- Real Gemini generation was not verifiable in this workspace because `GEMINI_API_KEY` was not supplied; no successful AI result was fabricated or asserted.
- Browser E2E and CI integration use the deterministic mock provider, clearly labelled `provider=mock`, `model=deterministic-mock-v1`.
- The local code-runner broker shares the Docker daemon with the Compose stack; production guidance is to isolate it.
