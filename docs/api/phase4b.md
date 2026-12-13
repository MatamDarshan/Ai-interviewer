# Phase 4B API Documentation — Company-Specific Interview Intelligence

All Phase 4B endpoints are mounted at `/api/v1/interview-intelligence`, require `Authorization: Bearer <accessToken>`, enforce Express rate limiting (`40 req / 60s` per IP), and enforce candidate ownership (`CANDIDATE` can only access their own resumes and question sets).

---

## Multi-Source Integration & Deterministic Planning

`POST /api/v1/interview-intelligence/question-sets/generate` integrates:
1. **Phase 2B Resume Intelligence:** Active, analyzed resume (`ResumeAnalysis` + explicit `ResumeClaim`s with verbatim `evidenceExcerpt`).
2. **Phase 4A Company Intelligence:** Target `Company`, `JobRole`, `CompanyJobDescription`, `CompanyInterviewRound` (`focusAreas`, `kbDomainHints`), and `CompanyReportedQuestion` (excluding `AI_GENERATED_SUGGESTION`).
3. **Phase 3B CSE Knowledge Base:** `intelligentRetrieve` hybrid retrieval + prerequisite-aware `structuredConcepts` + rubric-backed `KbQuestion` bank.
4. **Python Orchestrator (`POST /internal/v1/company/questions/generate`):** Ranks genuine reported questions first (`REPORTED_COMPANY_QUESTION`), synthesizes resume claim/project deep-dives (`RESUME_PROJECT_QUESTION`), builds company-adapted probes (`ADAPTED_COMPANY_QUESTION`), transparently falls back to CSE KB role standards when company evidence is sparse (`STANDARD_ROLE_FALLBACK`, setting `usedFallbackStrategy: true` + `fallbackReason`), and optionally uses Gemini via `StructuredLLMProvider` (`AI_GENERATED_SUGGESTION`, strictly tagged `UNVERIFIED` with null URLs/dates).

Question types span `CONCEPTUAL`, `CODING`, `DEBUGGING`, `OUTPUT_BASED`, `SCENARIO`, `ARCHITECTURE`, `COMPARISON`, and `PROJECT_BASED`, each carrying `expectedAnswer`, weighted `evaluationRubric`, `evidenceRequirements`, and `adaptiveFollowUps`.

---

## Endpoints (`/api/v1/interview-intelligence`)

| Method | Path | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/interview-intelligence/question-sets/generate` | Owner / `ADMIN` / `REVIEWER` | Generate and persist a deduplicated `CompanyQuestionSet` and ordered `CompanyQuestionSetItem` records (`201`). Writes `INTERVIEW_QUESTION_SET_GENERATE` audit log. |
| `GET` | `/api/v1/interview-intelligence/question-sets` | Auth | List question sets (scoped to caller for `CANDIDATE`) (`200`). |
| `GET` | `/api/v1/interview-intelligence/question-sets/:id` | Owner / `ADMIN` / `REVIEWER` | Fetch full question set, rubrics, sources, and coverage metadata (`200`). |
| `POST` | `/api/v1/interview-intelligence/question-sets/:id/next-question` | Owner / `ADMIN` / `REVIEWER` | Deterministic state-progression selector (`NEXT_QUESTION`, `FOLLOW_UP_RECOMMENDED`, or `PLAN_COMPLETED`). Never skips `mandatoryTopics` and dynamically sets `budgetExtendedForMandatoryCoverage: true` if elapsed duration reaches the target while mandatory topics remain uncovered (`200`). |

---

## Internal Python AI Service Endpoint

- `POST /internal/v1/company/questions/generate` (HMAC-SHA256 authenticated): Runs Phase 4B question synthesis/ranking pipeline outside session control logic.
