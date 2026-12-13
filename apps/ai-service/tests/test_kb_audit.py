import json
import os
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from qdrant_client import QdrantClient

os.environ.setdefault(
    "INTERNAL_SERVICE_HMAC_SECRET", "pytest-internal-hmac-secret-123456"
)

from app.core.embeddings import FastEmbedProvider
from app.main import create_app
from app.schemas.contracts import (
    InternalKbChunkIndexRequest,
    InternalKbRetrieveRequest,
)
from app.services.kb_qdrant_store import KbQdrantStore


def test_internal_kb_endpoints_require_hmac_authentication():
    client = TestClient(create_app())

    idx_body = json.dumps(
        {
            "requestId": str(uuid4()),
            "documentId": str(uuid4()),
            "title": "Test",
            "content": "Some sample CSE content for auth check.",
            "domainSlug": "dsa",
            "contentOrigin": "SOURCE_BACKED",
            "sourceName": "Sample",
            "sourceType": "CURATED_SAMPLE",
            "version": 1,
        }
    )
    ret_body = json.dumps({"requestId": str(uuid4()), "query": "binary search"})

    assert client.post("/internal/v1/kb/index", content=idx_body).status_code == 401
    assert (
        client.post(
            "/internal/v1/kb/index",
            content=idx_body,
            headers={"x-internal-timestamp": "9999999999", "x-internal-signature": "bad"},
        ).status_code
        == 401
    )
    assert client.post("/internal/v1/kb/retrieve", content=ret_body).status_code == 401
    assert client.delete(f"/internal/v1/kb/documents/{uuid4()}").status_code == 401


@pytest.mark.asyncio
async def test_kb_retrieval_relevance_across_12_cse_queries_and_filters():
    client = QdrantClient(":memory:")
    embedder = FastEmbedProvider("sentence-transformers/all-MiniLM-L6-v2", 384)
    store = KbQdrantStore(
        client=client,
        collection_name="audit_cse_kb_384",
        embedding_provider=embedder,
    )

    corpus = [
        (
            "dsa",
            "binary-search-tree",
            "Balanced Binary Search Trees and Rotations",
            "AVL trees and Red-Black trees preserve O(log n) search, insertion, and deletion height invariants using tree rotations during traversal.",
        ),
        (
            "dbms",
            "acid-locking",
            "Two-Phase Locking and MVCC Concurrency Control",
            "Relational databases enforce serializability using two-phase locking (2PL) or Multi-Version Concurrency Control (MVCC) snapshots to isolate concurrent transactions without dirty reads.",
        ),
        (
            "os",
            "mutex-deadlock",
            "OS Mutexes, Semaphores, and Deadlock Prevention",
            "Operating system threads synchronize critical sections via mutex locks and condition variables; Coffman conditions explain deadlock mutual exclusion and circular wait.",
        ),
        (
            "computer-networks",
            "tcp-congestion",
            "TCP AIMD Congestion Control and TLS Handshake",
            "TCP congestion control uses slow start and additive increase multiplicative decrease (AIMD) while TLS 1.3 establishes encrypted transport sessions in one round trip.",
        ),
        (
            "oop",
            "solid-lsp",
            "Liskov Substitution and Dependency Inversion",
            "In object-oriented design, Liskov Substitution requires subtypes to honor base behavioral contracts, and Dependency Inversion decouples high-level policies from concrete implementations.",
        ),
        (
            "software-engineering",
            "testing-pyramid",
            "Test Pyramid, Contract Testing, and CI Pipelines",
            "Software engineering teams pair fast deterministic unit tests with integration and contract tests in CI pipelines to catch regressions early before production deployment.",
        ),
        (
            "computer-architecture",
            "cpu-l1-cache",
            "CPU L1/L2 Cache Lines, Associativity, and MESI Coherence",
            "Hardware CPU caches exploit spatial and temporal locality via 64-byte cache lines; multicore processors maintain cache coherence using MESI invalidation protocols.",
        ),
        (
            "programming-languages",
            "gc-raii",
            "Tracing Garbage Collection vs Deterministic RAII",
            "Managed languages reclaim heap objects using mark-and-sweep or generational garbage collection, whereas C++ and Rust use RAII ownership scopes for deterministic resource cleanup.",
        ),
    ]

    doc_ids = {}
    for domain, concept, title, text in corpus:
        did = uuid4()
        doc_ids[domain] = did
        await store.index_document(
            InternalKbChunkIndexRequest(
                requestId=uuid4(),
                documentId=did,
                title=title,
                content=text,
                domainSlug=domain,
                topicSlug=f"{domain}-core",
                conceptSlug=concept,
                prerequisiteSlugs=[],
                contentOrigin="SOURCE_BACKED",
                sourceName="Synthetic CSE Audit Corpus",
                sourceUrl=f"https://example.edu/cse/{domain}",
                sourceType="CURATED_SAMPLE",
                version=1,
                verifiedAt="2026-12-13T00:00:00Z",
            )
        )

    # Also index an AI_GENERATED note even if verifiedAt were non-null to confirm defense-in-depth
    ai_doc_id = uuid4()
    await store.index_document(
        InternalKbChunkIndexRequest(
            requestId=uuid4(),
            documentId=ai_doc_id,
            title="AI Note on CPU Caches",
            content="AI synthesized summary about CPU cache invalidation and false sharing.",
            domainSlug="computer-architecture",
            topicSlug="computer-architecture-core",
            conceptSlug="cpu-l1-cache",
            prerequisiteSlugs=[],
            contentOrigin="AI_GENERATED",
            sourceName=None,
            sourceUrl=None,
            sourceType="AI_SYNTHESIZED",
            version=1,
            verifiedAt="2026-12-13T00:00:00Z",  # Deliberately passed to test store-level defense
        )
    )

    # 1. AI_GENERATED must NEVER be returned when verifiedOnly=True
    verified_hits = await store.retrieve(
        InternalKbRetrieveRequest(
            requestId=uuid4(),
            query="CPU cache invalidation and false sharing",
            domainSlug="computer-architecture",
            verifiedOnly=True,
            limit=5,
        )
    )
    assert all(h.contentOrigin == "SOURCE_BACKED" for h in verified_hits.hits)
    assert all(h.documentId != ai_doc_id for h in verified_hits.hits)

    # 2. 12 varied CSE queries (8 direct + 4 ambiguous)
    queries_and_expected_top2 = [
        ("How do AVL tree rotations keep height logarithmic?", {"dsa"}),
        ("Explain MVCC snapshot isolation in relational databases", {"dbms"}),
        ("What causes circular wait deadlocks in OS threads?", {"os"}),
        ("How does TCP slow start and AIMD handle packet loss?", {"computer-networks"}),
        ("Explain Liskov Substitution Principle in OOP", {"oop"}),
        ("Why combine unit tests and CI pipelines in software engineering?", {"software-engineering"}),
        ("How does MESI protocol keep multicore L1 caches coherent?", {"computer-architecture"}),
        ("Compare mark-and-sweep garbage collection with RAII ownership", {"programming-languages"}),
        # Ambiguous cross-domain queries:
        ("locks and concurrency", {"dbms", "os"}),
        ("cache invalidation", {"computer-architecture"}),
        ("tree traversal and lookup", {"dsa"}),
        ("memory cleanup and ownership", {"programming-languages"}),
    ]
    assert len(queries_and_expected_top2) >= 10

    for query, expected_domains in queries_and_expected_top2:
        res = await store.retrieve(
            InternalKbRetrieveRequest(
                requestId=uuid4(),
                query=query,
                contentOrigin="SOURCE_BACKED",
                limit=2,
            )
        )
        assert len(res.hits) >= 1, f"No hits for query: {query}"
        top_domains = {h.domainSlug for h in res.hits}
        assert top_domains & expected_domains, (
            f"Query '{query}' returned {top_domains}, expected intersection with {expected_domains}"
        )

    # 3. Cross-domain filter prevents leakage on ambiguous query "locks and concurrency"
    db_only = await store.retrieve(
        InternalKbRetrieveRequest(
            requestId=uuid4(),
            query="locks and concurrency",
            domainSlug="dbms",
            limit=5,
        )
    )
    assert len(db_only.hits) >= 1
    assert all(h.domainSlug == "dbms" for h in db_only.hits)

    # 4. Version filter & re-index replacement prevents stale version results
    arch_doc = doc_ids["computer-architecture"]
    await store.index_document(
        InternalKbChunkIndexRequest(
            requestId=uuid4(),
            documentId=arch_doc,
            title="CPU Caches v2",
            content="Version 2 updated note: Write-back vs write-through policies in L1/L2 CPU caches.",
            domainSlug="computer-architecture",
            topicSlug="computer-architecture-core",
            conceptSlug="cpu-l1-cache",
            prerequisiteSlugs=[],
            contentOrigin="SOURCE_BACKED",
            sourceName="Synthetic CSE Audit Corpus",
            sourceUrl="https://example.edu/cse/computer-architecture",
            sourceType="CURATED_SAMPLE",
            version=2,
            verifiedAt="2026-12-13T01:00:00Z",
            replaceExistingDocumentChunks=True,
        )
    )

    v1_only = await store.retrieve(
        InternalKbRetrieveRequest(
            requestId=uuid4(),
            query="CPU caches",
            domainSlug="computer-architecture",
            contentOrigin="SOURCE_BACKED",
            version=1,
            limit=5,
        )
    )
    assert len(v1_only.hits) == 0

    v2_only = await store.retrieve(
        InternalKbRetrieveRequest(
            requestId=uuid4(),
            query="CPU caches write-back",
            domainSlug="computer-architecture",
            contentOrigin="SOURCE_BACKED",
            version=2,
            limit=5,
        )
    )
    assert len(v2_only.hits) == 1
    assert v2_only.hits[0].version == 2
