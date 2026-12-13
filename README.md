# AI-Powered Autonomous Technical Interviewer (Phase 1A Foundation)

A modular, contract-driven monorepo designed for reproducible two-developer collaboration across separate machines using GitHub and Docker Compose.

- **`apps/web`** — React + Vite + TypeScript + Tailwind CSS frontend
- **`apps/api`** — Node.js + Express + TypeScript + Socket.IO + Prisma main backend
- **`apps/ai-service`** — Python + FastAPI + Pydantic v2 AI service
- **`packages/shared-contracts`** — Shared Zod schemas, enums, and internal service contracts
- **`infra/`** — Reproducible Docker Compose stack (`postgres`, `redis`, `qdrant`, optional `full` app profile, and isolated Judge0 smoke-test compose)

> Phases 1–5 implement infrastructure, authentication, resume analysis, hybrid knowledge-base retrieval, company intelligence, question generation, and the **autonomous text interview engine**. Phase 6 adds opt-in coding execution and deterministic grading. Phase 7 adds opt-in voice interviews on supported browsers.

---

## Prerequisites (Any Developer Machine)

- **Git**
- **Docker** + **Docker Compose** (`docker compose`)
- **Node.js** `>=20.0.0` + `npm`
- **Python** `>=3.10` + `pip` / `venv`

No pre-installed local databases or host-specific tools are required—all backing services run via Docker Compose.

---

## Fresh-Clone Setup (Run Independently on Any Machine)

### 1. Clone and Configure Environment

```bash
git clone <your-github-repo-url>
cd ai-autonomous-interviewer
```

Copy `.env.example` to `.env` (never commit `.env`):

```powershell
# PowerShell (Windows)
Copy-Item .env.example .env
```

```bash
# macOS / Linux
cp .env.example .env
```

Update placeholder secrets in `.env` (`POSTGRES_PASSWORD`, `INTERNAL_SERVICE_HMAC_SECRET`, `JWT_*`) for local development if desired.

### 2. Start Backing Infrastructure (PostgreSQL, Redis, Qdrant)

```bash
docker compose --env-file .env -f infra/docker-compose.yml up -d --wait
```

*(Optional: run the entire stack—including `api`, `ai-service`, and `web`—inside Docker containers via `docker compose --env-file .env -f infra/docker-compose.yml --profile full up -d --build`.)*

### 3. Install Dependencies & Apply Database Migrations

#### Node / TypeScript Workspaces
```bash
npm install
npm run build --workspace=@interviewer/shared-contracts
npm run db:generate
npm run db:migrate:deploy --workspace=@interviewer/api
```

#### Python AI Service

Windows (PowerShell):
```powershell
cd apps/ai-service
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
```

macOS / Linux:
```bash
cd apps/ai-service
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
```

---

## Running Services Locally (Fast Hot-Reload Mode)

Ensure Docker backing services are running, then start each service in a separate terminal from the repo root:

1. **Python AI Service (`http://127.0.0.1:8100`)**
   ```powershell
   # Windows
   cd apps/ai-service
   .\.venv\Scripts\uvicorn app.main:app --host 127.0.0.1 --port 8100 --reload
   ```
   ```bash
   # macOS / Linux
   cd apps/ai-service
   ./.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8100 --reload
   ```

2. **Node.js Main Backend (`http://127.0.0.1:4000`)**
   ```bash
   npm run dev --workspace=@interviewer/api
   ```

3. **React/Vite Frontend (`http://localhost:5173`)**
   ```bash
   npm run dev --workspace=@interviewer/web
   ```

---

## Start & Stop Commands Reference

| Action | Command |
| :--- | :--- |
| Start core infra (PG, Redis, Qdrant) | `docker compose --env-file .env -f infra/docker-compose.yml up -d --wait` |
| Start full containerized stack | `docker compose --env-file .env -f infra/docker-compose.yml --profile full up -d --build` |
| Check running containers | `docker compose --env-file .env -f infra/docker-compose.yml ps` |
| Stop containers (keep DB volumes) | `docker compose --env-file .env -f infra/docker-compose.yml --profile full down` |
| Stop & wipe local DB volumes | `docker compose --env-file .env -f infra/docker-compose.yml --profile full down -v` |

---

## Testing & Verification

```bash
# Typecheck, build, and run unit tests
npm run typecheck
npm run build
npm test

# Seed core 8 CSE Knowledge Base domains
npm run kb:seed --workspace=@interviewer/api

# Run live integration tests (requires Docker Postgres, Redis, ClamAV, Qdrant, and Python ai-service)
npm run test:integration --workspace=@interviewer/api
```

### Bootstrap First Admin User (Optional, Local/Dev)

Set `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` in `.env`, then run:

```bash
npm run admin:bootstrap --workspace=@interviewer/api
```

See [docs/api/phase2a.md](docs/api/phase2a.md), [docs/api/phase2b.md](docs/api/phase2b.md), [docs/api/phase3a.md](docs/api/phase3a.md), [docs/api/phase3b.md](docs/api/phase3b.md), [docs/api/phase4a.md](docs/api/phase4a.md), [docs/api/phase4b.md](docs/api/phase4b.md), and [docs/api/phase5.md](docs/api/phase5.md) for REST API references.

```powershell
# Python AI service tests (Windows)
cd apps/ai-service
.\.venv\Scripts\pytest.exe -v
```

```bash
# Python AI service tests (macOS / Linux)
cd apps/ai-service
./.venv/bin/pytest -v
```

---

## Two-Developer Collaboration & Database Synchronization

See [CONTRIBUTING.md](CONTRIBUTING.md) for the complete GitHub workflow, including:
- Feature branch & pull request rules
- Contract-first updates across `packages/shared-contracts`, `apps/web`, `apps/api`, and `apps/ai-service`
- Creating, applying, and synchronizing Prisma migrations (`db:migrate` vs `db:migrate:deploy`) without conflicts

---

## Phase 6 Coding Interviews

See the [coding runner setup and verification guide](docs/api/phase6.md) for Docker Compose setup, supported languages, and the interview submission and report fields.

## Phase 7 Voice Interviews

See the [voice interview guide](docs/api/phase7.md) for microphone and transcript consent, browser requirements, and how voice answers advance the interview.

## Historical Judge0 Cgroup Compatibility Smoke Test

Start the isolated Judge0 stack:
```bash
docker compose --env-file .env -f infra/docker-compose.judge0.yml up -d
```

Stop and clean up Judge0:
```bash
docker compose --env-file .env -f infra/docker-compose.judge0.yml down -v
```

> `judge0/judge0:1.13.1` failed execution on the project's cgroup v2 Docker Desktop host with `Failed to create control group /sys/fs/cgroup/memory/box-0/`. Phase 6 uses the dedicated coding runner described above.
