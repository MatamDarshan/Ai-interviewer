# Phase 3A API Documentation — CSE Knowledge Base Foundation

All KB endpoints require `Authorization: Bearer <accessToken>`. Write operations require `ADMIN` or `REVIEWER` (`ADMIN` for domain creation, full re-index, and deletion).

---

## Core CSE Domains (Seeded Idempotently)

1. `dsa` — Data Structures and Algorithms
2. `dbms` — Database Management Systems
3. `os` — Operating Systems
4. `computer-networks` — Computer Networks
5. `oop` — Object-Oriented Programming
6. `software-engineering` — Software Engineering
7. `computer-architecture` — Computer Architecture
8. `programming-languages` — Programming Languages

Additional domains can be created dynamically via `POST /api/v1/kb/domains`.

---

## Provenance & Content Separation

- **`SOURCE_BACKED`**: Requires a non-empty `sourceName` (and optional `sourceUrl`, `verifiedAt`).
- **`AI_GENERATED`**: Must use `sourceType: "AI_SYNTHESIZED"`, stored and filtered separately from source-backed material.
- Embeddings use `sentence-transformers/all-MiniLM-L6-v2` (**384 dimensions**, Cosine distance) in Qdrant collection `cse_kb_v1_minilm_384`.

---

## Endpoints (`/api/v1/kb`)

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/kb/domains` | Any auth | List core and custom CSE domains (`200`). |
| `POST` | `/api/v1/kb/domains` | `ADMIN` | Add a new extensible CSE domain (`201`). |
| `GET` | `/api/v1/kb/topics?domainSlug=` | Any auth | List hierarchical topics (`parentTopicId`) (`200`). |
| `POST` | `/api/v1/kb/topics` | `ADMIN` / `REVIEWER` | Create a topic or sub-topic (`201`). |
| `POST` | `/api/v1/kb/concepts` | `ADMIN` / `REVIEWER` | Create a concept with prerequisite DAG edges and optional `verifiedAt` (`201`). |
| `GET` | `/api/v1/kb/concepts/:slug` | Any auth | Get concept, prerequisites, and separate `sourceBackedDocuments` vs. `aiGeneratedDocuments` (`200`). |
| `POST` | `/api/v1/kb/documents/ingest` | `ADMIN` / `REVIEWER` | Deduplicate (`contentHash`), chunk, embed (`384`-dim), and index into Qdrant + PostgreSQL (`201` new, `200` duplicate skipped or `forceReindex` re-indexed). |
| `POST` | `/api/v1/kb/documents/:id/reindex` | `ADMIN` | Re-chunk, re-embed, and replace Qdrant points for a document, incrementing `version` (`200`). |
| `POST` | `/api/v1/kb/reindex` | `ADMIN` | Re-index all KB documents (optionally filtered by `domainSlug`) (`200`). |
| `DELETE` | `/api/v1/kb/documents/:id` | `ADMIN` | Delete Qdrant vectors and PostgreSQL document/chunks (`204`). |
| `POST` | `/api/v1/kb/search` | Any auth | Semantic search with optional `domainSlug`, `topicSlug`, `conceptSlug`, `contentOrigin`, and `verifiedOnly` filters (`200`). |
