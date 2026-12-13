# Two-Developer Collaboration & GitHub Workflow

This repository is structured for independent, parallel development across two separate machines using GitHub.

## 1. Module Boundaries & Ownership

| Workspace | Responsibility | Contract Boundary |
| :--- | :--- | :--- |
| `packages/shared-contracts` | Shared Zod schemas, DTOs, enums, internal header constants | Single source of truth between `web` and `api`; mirrored by Pydantic schemas in `apps/ai-service/app/schemas/` |
| `apps/web` | React + Vite + TypeScript UI | Consumes `@interviewer/shared-contracts` and Node API REST/Socket.IO endpoints only |
| `apps/api` | Node.js + Express + Prisma backend & deterministic interview state | Owns PostgreSQL schema/migrations, Redis locks, and HMAC-signed calls to `ai-service` |
| `apps/ai-service` | Python + FastAPI AI service | Exposes stateless `/internal/v1/*` endpoints authenticated via HMAC-SHA256 |

### Contract-First Rule
When adding or changing an endpoint or payload:
1. Update `packages/shared-contracts` (and matching Pydantic schema in `apps/ai-service/app/schemas/` if internal).
2. Run `npm run build --workspace=@interviewer/shared-contracts` and verify both `apps/api` and `apps/web` typecheck before pushing.
3. If Qdrant indexing or vector configuration changes (`KB_QDRANT_COLLECTION`, `${KB_QDRANT_COLLECTION}_sparse`, or `KB_RERANKER_MODE`), document defaults in `.env.example` and keep dense + sparse Qdrant re-indexing synchronized via `POST /api/v1/kb/reindex`.
4. Never commit real company search API keys (`COMPANY_SEARCH_API_KEY`) or Gemini keys (`GEMINI_API_KEY`); leave `COMPANY_SEARCH_PROVIDER=none` in `.env.example` and verify Phase 4A–5 using synthetic fixtures. Remember to run `npm run db:migrate:deploy --workspace=@interviewer/api` and `npm run db:generate` after pulling migrations (`CompanyQuestionSet`, `InterviewTurn`, `InterviewStateEvent`, `InterviewReport`).

---

## 2. Branching & Pull Request Workflow

- **`main` is always deployable.** Never push directly to `main`.
- Create short-lived feature branches from an up-to-date `main`:
  - `feat/<area>-<short-description>` (e.g., `feat/api-auth-module`, `feat/web-resume-upload`)
  - `fix/<area>-<short-description>`
  - `chore/<area>-<short-description>`
- Keep each PR scoped to one module or cohesive vertical slice.
- **Pre-PR Verification Checklist (required before requesting review):**
  ```powershell
  npm run typecheck
  npm run build
  npm test
  ```
  And for Python changes:
  ```powershell
  cd apps/ai-service
  .\.venv\Scripts\pytest.exe -v
  ```
- Require at least **1 peer review approval** from the other developer before merging into `main`.

---

## 3. Database Migration & Synchronization Procedure (Prisma)

PostgreSQL schemas and migrations live in `apps/api/prisma/schema.prisma` and `apps/api/prisma/migrations/` and **must always be committed together**.

### When Developer A Changes the Schema
1. Ensure local containers are running (`npm run infra:up`).
2. Edit `apps/api/prisma/schema.prisma`.
3. Create and apply a named migration:
   ```powershell
   npm run db:migrate -- --name <descriptive_change_name>
   ```
4. Commit both `apps/api/prisma/schema.prisma` and the generated `apps/api/prisma/migrations/<timestamp>_<name>/migration.sql`.
5. Never edit a `migration.sql` file that has already been merged to `main`.

### When Developer B Pulls Changes from `main`
1. Pull latest `main`:
   ```powershell
   git checkout main
   git pull origin main
   ```
2. Apply any new committed migrations without creating a new migration file:
   ```powershell
   npm run db:migrate:deploy --workspace=@interviewer/api
   npm run db:generate
   ```
3. Rebuild `@interviewer/shared-contracts` if contracts also changed:
   ```powershell
   npm run build --workspace=@interviewer/shared-contracts
   ```

### Resolving Concurrent Migration Conflicts
If both developers created migrations on separate branches before merging:
1. Rebase the second branch onto updated `main`.
2. Delete the unmerged local migration folder from the feature branch (`apps/api/prisma/migrations/<local_timestamp>_...`).
3. If your local database already applied the discarded migration, reset local dev DB state:
   ```powershell
   npm run infra:down -- -v
   npm run infra:up
   npm run db:migrate:deploy --workspace=@interviewer/api
   ```
4. Re-generate a clean migration against the rebased `main` (`npm run db:migrate -- --name <name>`) and commit.

---

## 4. Machine Independence Rules

- Never commit `.env` or personal credential files.
- Never reference machine-specific file paths, local system databases, or pre-existing local containers.
- All configuration changes must be documented in `.env.example` with safe placeholder values.
