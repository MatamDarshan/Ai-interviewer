# Phase 4A API Documentation — Company Intelligence Foundation

All company intelligence endpoints live under `/api/v1/companies`, require `Authorization: Bearer <accessToken>`, enforce Express rate limiting (`60 req / 60s` per IP via Redis or test store), and run prompt-injection detection (`sanitizeUntrustedText`) on untrusted external content.

Write/ingestion endpoints (`POST /`, `PUT /:slug/roles`, `POST /:slug/job-descriptions`, `POST /:slug/rounds`, `POST /:slug/sources/ingest`, `POST /:slug/experiences/ingest`, `POST /:slug/discover`) require `ADMIN` or `REVIEWER` and record entries in PostgreSQL `AuditLog`.

---

## Provenance Separation & Anti-Fabrication Guarantees

Every record distinguishes one of four `CompanyIntelligenceOrigin` values:
1. `OFFICIAL_COMPANY_INFO` — requires valid public `sourceUrl` & `sourceTitle` (baseline `HIGH` / `0.9` confidence)
2. `THIRD_PARTY_ARTICLE` — requires valid public `sourceUrl` & `sourceTitle` (baseline `MEDIUM` / `0.7` confidence)
3. `CANDIDATE_REPORTED` — requires valid public `sourceUrl` & `sourceTitle` (baseline `LOW` / `0.55` confidence)
4. `AI_GENERATED_SUGGESTION` — **forbids** `sourceUrl`, `sourceTitle`, `publisher`, `publicationDate`, and `reportedInterviewDate`; always labeled `reliabilityTier: "UNVERIFIED"` and excluded from `/retrieve` unless `includeAiSuggestions: true`.

Public source discovery (`POST /api/v1/companies/:slug/discover`) delegates through a replaceable Python `PublicSearchProvider` interface (`COMPANY_SEARCH_PROVIDER=none|tavily|brave`, defaulting fail-closed to `none` with HTTP `503`), never scrapes auth-gated/restricted pages, and validates every returned URL against private/loopback IPs and `.local`/`.onion`/auth paths.

Company tables (`companies`, `job_roles`, `company_sources`, `company_job_descriptions`, `company_interview_rounds`, `company_interview_experiences`, `company_reported_questions`) remain cleanly separated from CSE Knowledge Base (`kb_*`) tables and Qdrant collections, while exposing `kbBridgeHints.suggestedDomainSlugs` for future Phase 4B integration.

---

## Endpoints (`/api/v1/companies`)

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/companies` | Any auth | Search companies by `query`, `roleQuery`, `includeSynthetic`, `limit` (`200`). |
| `POST` | `/api/v1/companies` | `ADMIN` / `REVIEWER` | Create or update company profile and `isSynthetic` flag (`201`). |
| `GET` | `/api/v1/companies/:slug` | Any auth | Get company profile, roles, rounds, and provenance counts (`200`). |
| `PUT` | `/api/v1/companies/:slug/roles` | `ADMIN` / `REVIEWER` | Create or update a company-specific `JobRole` (`200`). |
| `POST` | `/api/v1/companies/:slug/job-descriptions` | `ADMIN` / `REVIEWER` | Ingest and deduplicate (`contentHash`) a role job description with sanitization (`201` new, `200` duplicate). |
| `POST` | `/api/v1/companies/:slug/rounds` | `ADMIN` / `REVIEWER` | Upsert an interview round (`roundType`, `focusAreas`, `kbDomainHints`) (`200`). |
| `POST` | `/api/v1/companies/:slug/sources/ingest` | `ADMIN` / `REVIEWER` | Ingest a source document with URL canonicalization, `urlHash`/`contentHash` deduplication, and provenance scoring (`201` new, `200` duplicate). |
| `POST` | `/api/v1/companies/:slug/experiences/ingest` | `ADMIN` / `REVIEWER` | Ingest an interview experience and normalized `reportedQuestions` (`201` new, `200` duplicate). |
| `POST` | `/api/v1/companies/:slug/discover` | `ADMIN` / `REVIEWER` | Run configured `PublicSearchProvider` discovery and ingest deduplicated public hits (`200`, or `503` if unconfigured). |
| `POST` | `/api/v1/companies/retrieve` | Any auth | Filter and retrieve provenance-separated `officialCompanyInfo`, `candidateReported`, `thirdPartyArticles`, `aiGeneratedSuggestions`, and `kbBridgeHints` (`200`). |
