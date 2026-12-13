# Phase 3B API Documentation — CSE Knowledge Base Intelligence

All Phase 3B endpoints extend `/api/v1/kb` and require `Authorization: Bearer <accessToken>`. Write endpoints require `ADMIN` or `REVIEWER`.

---

## Hybrid Retrieval, Reranking & Prerequisite Graph

1. **Dense Vector Search:** Uses `sentence-transformers/all-MiniLM-L6-v2` (**384 dimensions**, Cosine distance) in Qdrant collection `cse_kb_v1_minilm_384` (backward-compatible with Phase 3A).
2. **Sparse BM25 Search:** Deterministic `mmh3`-hashed token term-frequency vectors indexed in companion Qdrant sparse collection `{KB_QDRANT_COLLECTION}_sparse` (`bm25` named sparse vector with IDF modifier).
3. **Reciprocal Rank Fusion (RRF):** Combines dense (`0.6`) and sparse (`0.4`) ranked lists using `1 / (k + rank)`.
4. **Configurable Cross-Encoder Reranking:** Controlled via `KB_RERANKER_MODE` (`lexical` default for deterministic offline execution, `cross_encoder` via `fastembed.rerank.cross_encoder.TextCrossEncoder` using `KB_RERANKER_MODEL`, or `none`).
5. **Prerequisite Expansion:** Deterministic BFS traversal over PostgreSQL `KbConceptEdge` (`PREREQUISITE`) returns prerequisite chains ordered deepest-prerequisite-first with cycle detection.

---

## Structured Provenance Guarantees

- `SOURCE_BACKED` structured concepts and questions require non-empty `sourceName` and cannot use `sourceType: "AI_SYNTHESIZED"`.
- `AI_GENERATED` content must use `sourceType: "AI_SYNTHESIZED"` and **cannot** carry `verifiedAt`, `sourceName`, or `sourceUrl`.
- Setting `verifiedOnly: true` enforces `contentOrigin = "SOURCE_BACKED"` and `verifiedAt != null` across chunks, structured concepts, and interview questions.

---

## Phase 3B Endpoints (`/api/v1/kb`)

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `PUT` | `/api/v1/kb/concepts/:slug/structured` | `ADMIN` / `REVIEWER` | Upsert structured concept content (`definition`, `prerequisitesSummary`, `internals`, `algorithms`, `examples`, `applications`, `limitations`, `misconceptions`, `debuggingGuides`, `tradeoffs`), stored separately per `(conceptId, contentOrigin)` (`200`). |
| `GET` | `/api/v1/kb/concepts/:slug` | Any auth | Updated to also return `structuredSourceBacked` and `structuredAiGenerated` alongside Phase 3A fields (`200`). |
| `POST` | `/api/v1/kb/questions/ingest` | `ADMIN` / `REVIEWER` | Ingest deduplicated (`contentHash`) interview questions across `CONCEPTUAL`, `CODING`, `DEBUGGING`, `OUTPUT_BASED`, `SCENARIO`, `ARCHITECTURE`, `COMPARISON` with `expectedAnswer`, deterministic `evaluationRubric`, `evidenceRequirements`, and `adaptiveFollowUps` (`201` new, `200` duplicate). |
| `POST` | `/api/v1/kb/questions/search` | Any auth | Filter interview questions by `domainSlug`, `topicSlug`, `conceptSlug`, `questionTypes`, `contentOrigin`, and `verifiedOnly` (`200`). |
| `POST` | `/api/v1/kb/retrieve` | Any auth | Intelligent hybrid retrieval returning `hits` (dense/sparse/RRF/reranker scores + provenance), `prerequisiteChain`, `structuredConcepts`, `questions`, and `topicCoverage` (`200`). |

---

## Internal Python AI Service Endpoint

- `POST /internal/v1/kb/retrieve-hybrid` (HMAC-SHA256 authenticated): Executes Qdrant dense + BM25 sparse queries, RRF fusion, metadata filtering (`domainSlug`, `topicSlug`, `conceptSlug`, `contentOrigin`, `version`, `verifiedOnly`), and configurable reranking (`useHybrid`, `useReranker`).
