import os
from uuid import uuid4
from fastapi.testclient import TestClient
import pytest
from qdrant_client import QdrantClient

os.environ.setdefault(
    "INTERNAL_SERVICE_HMAC_SECRET", "pytest-internal-hmac-secret-123456"
)

from app.core.embeddings import FastEmbedProvider
from app.core.reranker import LexicalCrossTermReranker, NoopReranker
from app.core.sparse_bm25 import encode_sparse_document, encode_sparse_query, tokenize_for_bm25
from app.main import app
from app.schemas.contracts import (
    InternalKbChunkIndexRequest,
    InternalKbHybridRetrieveRequest,
)
from app.services.kb_qdrant_store import KbQdrantStore


def test_sparse_bm25_tokenization_and_determinism():
    tokens = tokenize_for_bm25("The MVCC deadlock-free B+Tree uses POSIX fsync()!")
    assert "mvcc" in tokens
    assert "b+tree" in tokens
    assert "fsync" in tokens
    assert "the" not in tokens

    idx_a, val_a = encode_sparse_document("B+Tree page split WAL fsync MVCC MVCC")
    idx_b, val_b = encode_sparse_document("B+Tree page split WAL fsync MVCC MVCC")
    assert idx_a == idx_b
    assert val_a == val_b
    assert len(idx_a) >= 4
    # Indices strictly sorted for Qdrant SparseVector
    assert idx_a == sorted(idx_a)

    q_idx, q_val = encode_sparse_query("MVCC fsync")
    assert len(q_idx) == 2
    assert all(v == 1.0 for v in q_val)


def test_rerankers_promote_exact_phrase_coverage():
    query = "write ahead log fsync durability"
    docs = [
        "Binary search trees support ordered lookups and traversals.",
        "Durability relies on flushing the write ahead log with fsync before commit ack.",
        "TCP congestion window shrinks after triple duplicate acknowledgements.",
    ]

    noop_scores = NoopReranker().rerank(query, docs)
    assert noop_scores == [0.0, 0.0, 0.0]

    lex_scores = LexicalCrossTermReranker().rerank(query, docs)
    assert lex_scores[1] > lex_scores[0]
    assert lex_scores[1] > lex_scores[2]


@pytest.mark.asyncio
async def test_hybrid_rrf_reranking_and_provenance_filters():
    client = QdrantClient(":memory:")
    provider = FastEmbedProvider("sentence-transformers/all-MiniLM-L6-v2", 384)
    store = KbQdrantStore(
        client=client,
        collection_name="test_phase3b_kb_384",
        embedding_provider=provider,
        reranker_provider=LexicalCrossTermReranker(),
    )

    doc_wal_id = uuid4()
    doc_ai_id = uuid4()
    doc_net_id = uuid4()

    # Exact identifier-rich SYSTEMS/DBMS note (sparse BM25 excels on error/syscall tokens like O_DSYNC / pg_wal)
    await store.index_document(
        InternalKbChunkIndexRequest(
            requestId=uuid4(),
            documentId=doc_wal_id,
            title="Write-Ahead Logging & Sync Flags",
            content="PostgreSQL commits persist wal_sync_method=fdatasync or O_DSYNC to flush pg_wal segments before returning COMMIT OK.",
            domainSlug="dbms",
            topicSlug="indexing-and-storage",
            conceptSlug="wal-durability",
            prerequisiteSlugs=["acid-transactions"],
            contentOrigin="SOURCE_BACKED",
            sourceName="Synthetic DBMS Notes v1",
            sourceUrl="https://example.edu/dbms/wal-sync",
            sourceType="CURATED_SAMPLE",
            version=1,
            verifiedAt="2026-12-13T00:00:00Z",
        )
    )

    # AI-generated note in the same domain/concept (must NOT appear when verifiedOnly=True)
    await store.index_document(
        InternalKbChunkIndexRequest(
            requestId=uuid4(),
            documentId=doc_ai_id,
            title="AI Summary on WAL O_DSYNC",
            content="Unverified AI summary discussing wal_sync_method O_DSYNC and pg_wal crash recovery.",
            domainSlug="dbms",
            topicSlug="indexing-and-storage",
            conceptSlug="wal-durability",
            prerequisiteSlugs=[],
            contentOrigin="AI_GENERATED",
            sourceName=None,
            sourceUrl=None,
            sourceType="AI_SYNTHESIZED",
            version=1,
            verifiedAt=None,
        )
    )

    # Cross-domain document (Computer Networks)
    await store.index_document(
        InternalKbChunkIndexRequest(
            requestId=uuid4(),
            documentId=doc_net_id,
            title="TCP Flow Control",
            content="TCP sliding window regulates sender flight size using receiver advertised rwnd.",
            domainSlug="computer-networks",
            topicSlug="transport-layer",
            conceptSlug="tcp-flow-control",
            prerequisiteSlugs=[],
            contentOrigin="SOURCE_BACKED",
            sourceName="Synthetic Network RFC Summary",
            sourceUrl="https://example.edu/net/tcp-flow",
            sourceType="CURATED_SAMPLE",
            version=2,
            verifiedAt="2026-12-13T00:00:00Z",
        )
    )

    # 1. Hybrid + verifiedOnly query for exact syscall/config tokens
    res = await store.retrieve_hybrid(
        InternalKbHybridRetrieveRequest(
            requestId=uuid4(),
            query="wal_sync_method O_DSYNC pg_wal durability",
            domainSlug="dbms",
            verifiedOnly=True,
            useHybrid=True,
            useReranker=True,
            limit=5,
        )
    )

    assert res.embeddingDim == 384
    assert res.sparseCollectionName == "test_phase3b_kb_384_sparse"
    assert res.rerankerMode == "lexical"
    assert len(res.hits) == 1
    top = res.hits[0]
    assert top.documentId == doc_wal_id
    assert top.contentOrigin == "SOURCE_BACKED"
    assert top.verifiedAt == "2026-12-13T00:00:00Z"
    assert top.denseScore is not None
    assert top.sparseScore is not None
    assert top.rerankScore is not None and top.rerankScore > 0
    assert 0.0 <= top.relevanceConfidence <= 1.0

    # 2. Version filter prevents version=1 matches when version=2 is requested
    res_v2 = await store.retrieve_hybrid(
        InternalKbHybridRetrieveRequest(
            requestId=uuid4(),
            query="sliding window rwnd",
            version=2,
            verifiedOnly=True,
            limit=5,
        )
    )
    assert len(res_v2.hits) == 1
    assert res_v2.hits[0].documentId == doc_net_id

    # 3. Deletion removes points from BOTH dense and sparse collections
    await store.delete_document_chunks(doc_wal_id)
    res_after_del = await store.retrieve_hybrid(
        InternalKbHybridRetrieveRequest(
            requestId=uuid4(),
            query="wal_sync_method O_DSYNC pg_wal",
            domainSlug="dbms",
            verifiedOnly=True,
            limit=5,
        )
    )
    assert res_after_del.hits == []


def test_internal_kb_retrieve_hybrid_requires_hmac():
    client = TestClient(app)
    resp = client.post(
        "/internal/v1/kb/retrieve-hybrid",
        json={"requestId": str(uuid4()), "query": "binary search tree"},
    )
    assert resp.status_code in (401, 403)
