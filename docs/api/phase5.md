# Phase 5 API Documentation — Autonomous Interview Engine & Session Orchestration

All Phase 5 session orchestration endpoints are mounted under `/api/v1/interviews`, require `Authorization: Bearer <accessToken>`, enforce Express rate limiting (`60 req / 60s`), and strictly check candidate ownership (`CANDIDATE` can only access their own sessions; `ADMIN`/`REVIEWER` have oversight).

---

## Deterministic State Machine & Controller Rules

Valid lifecycle states: `CREATED → READY → IN_PROGRESS ↔ PAUSED → COMPLETED | INCOMPLETE | CANCELLED | FAILED` (with `INTERRUPTED → IN_PROGRESS | INCOMPLETE | CANCELLED` recovery).

The deterministic Node backend—never the LLM—controls:
- **Mandatory topic coverage:** Time expiration dynamically adds `extensionSec` (`EXTEND_BUDGET_FOR_MANDATORY_TOPICS` event) rather than skipping uncovered mandatory topics. Finishing early with uncovered mandatory topics forces `status = "INCOMPLETE"` (never `COMPLETED`).
- **Idempotency & optimistic concurrency:** Duplicate `POST /answers` calls sharing the same `idempotencyKey` return `{ duplicateIgnored: true }` without creating duplicate turns; conflicting concurrent transitions fail cleanly with `409 Conflict`.
- **Resilience to AI provider failures:** Submitted answers are persisted (`RECORDED`) in PostgreSQL before AI evaluation runs. If evaluation times out or fails, the turn is preserved as `EVALUATION_DEGRADED` (`score: null`) without losing the answer.
- **Coding sandbox hook:** Coding/debugging answers persist `submittedCodeSnippet` with `codeSandboxStatus: "PENDING_SANDBOX_PHASE6"` for Phase 6 isolated execution.

---

## Endpoints (`/api/v1/interviews`)

| Method | Path | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/interviews/sessions` | Owner / `ADMIN` / `REVIEWER` | Create & prepare session (`CREATED → READY`), reusing Phase 4B question generation (`201`). |
| `GET` | `/api/v1/interviews/sessions` | Auth | List candidate sessions (or all for `ADMIN`/`REVIEWER`) (`200`). |
| `GET` | `/api/v1/interviews/sessions/:id` | Owner / `ADMIN` / `REVIEWER` | Recover full session snapshot (timer, turns, rubric scores, mandatory topic status, report) (`200`). |
| `POST` | `/api/v1/interviews/sessions/:id/start` | Owner / `ADMIN` / `REVIEWER` | Transition `READY → IN_PROGRESS` and open Turn #1 (`200`). |
| `POST` | `/api/v1/interviews/sessions/:id/pause` | Owner / `ADMIN` / `REVIEWER` | Transition `IN_PROGRESS → PAUSED` (`200`). |
| `POST` | `/api/v1/interviews/sessions/:id/resume` | Owner / `ADMIN` / `REVIEWER` | Transition `PAUSED \| INTERRUPTED → IN_PROGRESS` (`200`). |
| `POST` | `/api/v1/interviews/sessions/:id/cancel` | Owner / `ADMIN` / `REVIEWER` | Cancel active/paused session (`CANCELLED`) (`200`). |
| `POST` | `/api/v1/interviews/sessions/:id/complete` | Owner / `ADMIN` / `REVIEWER` | Finish session (`COMPLETED` iff all mandatory topics covered, else `INCOMPLETE`) and build report (`200`). |
| `POST` | `/api/v1/interviews/sessions/:id/answers` | Owner / `ADMIN` / `REVIEWER` | Idempotent text/code answer or hint/clarification submission + evaluation + deterministic progression (`200`). |
| `GET` | `/api/v1/interviews/sessions/:id/report` | Owner / `ADMIN` / `REVIEWER` | Fetch or build `InterviewReport` separating `observedStrengths` from `aiFeedbackInsights` (`200`). |

---

## Internal Python AI Service Endpoints (HMAC-SHA256 Protected)

- `POST /internal/v1/interview/phrase-question`
- `POST /internal/v1/interview/evaluate-answer`
- `POST /internal/v1/interview/generate-report`
