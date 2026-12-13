# Phase 6 coding interviews

Primary coding turns can include a curated stdin/stdout exercise alongside the existing interview question. Candidates submit a complete program in Python, C, C++, Java, or JavaScript. Java programs use a `Main` class. Each turn has four server-generated hidden cases. The interview history and report show aggregate outcomes alongside the original interview rubric.

## Local setup

Use Docker Desktop in Linux-container mode or a Linux Docker Engine with cgroup v2. Generate a private random `CODE_RUNNER_TOKEN` of at least 32 characters and store it in `.env`. PowerShell can generate one with `[guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')`.

```powershell
docker build --target sandbox -t interviewer-code-sandbox:phase6 apps/code-runner
npm run infra:up
npm run db:migrate:deploy
npm run db:generate
docker compose --env-file .env -f infra/docker-compose.yml -f infra/docker-compose.coding.yml up -d --build --wait code-runner
```

For a host-run API, set `CODE_RUNNER_URL=http://127.0.0.1:8200` in `.env` and restart the API. For a Compose-run API, use both Compose files with `--profile full up -d --build --wait`. The overlay wires the API to the broker on a dedicated network. The base Compose file and an empty `CODE_RUNNER_URL` keep the text interview flow available by itself.

## Submission and reporting

- Session details include `codingChallenge` with the exercise description and one example. The existing answer endpoint accepts the active `turnId`, `codeLanguage`, and `codeSnippet` with the candidate's text answer and idempotency key.
- The grading service compares stdout with expected output after normalizing whitespace. Each case gets a fresh filesystem. The client receives pass counts and outcome categories, including compile error, runtime error, incorrect output, and time, output, or memory limits.
- `codeEvaluation` appears on the stored turn and the report question assessment. If execution is unavailable, the answer remains eligible for the normal text evaluation and the coding result shows execution unavailable. Replaying a completed submission returns its stored result.

## Verification and deployment boundary

Run `python apps/code-runner/smoke_test.py` with `CODE_RUNNER_TOKEN` exported in the test shell and `CODE_RUNNER_URL` set if using a nondefault port. The smoke test runs real programs in all five languages and checks unauthenticated requests, failure categories, outbound network access, read-only root, absent Docker socket, and cgroup limits. To exercise the HTTP interview and report path, also export `TEST_CODE_RUNNER_URL=http://127.0.0.1:8200` and run `npm run test:integration --workspace=@interviewer/api` with the base services and AI service running.

The trusted broker has Docker daemon access. Candidate containers run with an unprivileged UID, no capabilities, Docker's default seccomp rules, no external network or host mounts, a read-only root, and bounded temporary storage. Limits are one CPU, 256 MiB RAM with no additional swap, 48 processes, six seconds per case, and 16 KiB of stdout per case. The broker runs at most two evaluations concurrently. Use a dedicated runner host or VM for public submissions. `CODE_SANDBOX_RUNTIME` selects an installed Docker runtime, and the selected deployment runtime needs its own verification. [Docker Engine security](https://docs.docker.com/engine/security/)
