import os
from uuid import uuid4
import pytest
from qdrant_client import QdrantClient

os.environ.setdefault(
    "INTERNAL_SERVICE_HMAC_SECRET", "pytest-internal-hmac-secret-123456"
)

from app.core.embeddings import FastEmbedProvider
from app.schemas.contracts import (
    InternalKbChunkIndexRequest,
    InternalKbRetrieveRequest,
)
from app.services.kb_chunker import chunk_document
from app.services.kb_qdrant_store import KbQdrantStore


def test_chunk_document_deterministic_and_overlapping():
    para1 = "A B+ tree minimizes disk seeks by using high fan-out internal nodes. " * 10
    para2 = "Leaf pages are doubly linked to accelerate sequential range scans. " * 10
    text = f"{para1}\n\n{para2}"

    chunks_a = chunk_document(text, max_chars=450, overlap_chars=80)
    chunks_b = chunk_document(text, max_chars=450, overlap_chars=80)

    assert len(chunks_a) >= 3
    assert [c.chunk_hash for c in chunks_a] == [c.chunk_hash for c in chunks_b]
    assert all(c.token_estimate > 0 for c in chunks_a)
    assert chunk_document("   \n\n  ") == []


def test_minilm_embedding_dimensions_and_semantic_similarity():
    provider = FastEmbedProvider("sentence-transformers/all-MiniLM-L6-v2", 384)
    vectors = provider.embed_documents(
        [
            "B+ tree database index for disk range queries",
            "Balanced search tree used by relational database engines",
            "TCP congestion control additive increase multiplicative decrease",
        ]
    )

    assert len(vectors) == 3
    assert all(len(v) == 384 for v in vectors)

    def dot(a: list[float], b: list[float]) -> float:
        return sum(x * y for x, y in zip(a, b))

    sim_db = dot(vectors[0], vectors[1])
    sim_cross = dot(vectors[0], vectors[2])
    assert sim_db > sim_cross


@pytest.mark.asyncio
async def test_qdrant_store_indexing_filtering_and_reindexing():
    client = QdrantClient(":memory:")
    provider = FastEmbedProvider("sentence-transformers/all-MiniLM-L6-v2", 384)
    store = KbQdrantStore(
        client=client,
        collection_name="test_cse_kb_384",
        embedding_provider=provider,
    )

    doc_source_id = uuid4()
    doc_ai_id = uuid4()

    res_src = await store.index_document(
        InternalKbChunkIndexRequest(
            requestId=uuid4(),
            documentId=doc_source_id,
            title="Virtual Memory & TLB",
            content="Virtual memory translates virtual pages to physical frames via page tables and TLB caching.",
            domainSlug="os",
            topicSlug="concurrency-and-memory",
            conceptSlug="virtual-memory",
            prerequisiteSlugs=["binary-representation"],
            contentOrigin="SOURCE_BACKED",
            sourceName="Synthetic CSE Sample Corpus",
            sourceUrl="https://example.edu/os/vm",
            sourceType="CURATED_SAMPLE",
            version=1,
            verifiedAt="2026-12-13T00:00:00Z",
            metadata={"sample": True},
        )
    )
    assert res_src.embeddingDim == 384
    assert len(res_src.chunks) == 1

    await store.index_document(
        InternalKbChunkIndexRequest(
            requestId=uuid4(),
            documentId=doc_ai_id,
            title="AI Note on Page Faults",
            content="AI-synthesized explanation: page faults occur when virtual pages are swapped out to disk.",
            domainSlug="os",
            topicSlug="concurrency-and-memory",
            conceptSlug="virtual-memory",
            prerequisiteSlugs=[],
            contentOrigin="AI_GENERATED",
            sourceName=None,
            sourceUrl=None,
            sourceType="AI_SYNTHESIZED",
            version=1,
            verifiedAt=None,
            metadata={},
        )
    )

    # Filter strictly for SOURCE_BACKED + verifiedOnly
    src_hits = await store.retrieve(
        InternalKbRetrieveRequest(
            requestId=uuid4(),
            query="How does a TLB cache virtual page translations?",
            domainSlug="os",
            contentOrigin="SOURCE_BACKED",
            verifiedOnly=True,
            limit=5,
        )
    )
    assert len(src_hits.hits) == 1
    assert src_hits.hits[0].documentId == doc_source_id
    assert src_hits.hits[0].sourceName == "Synthetic CSE Sample Corpus"
    assert src_hits.hits[0].contentOrigin == "SOURCE_BACKED"

    # Re-index doc_source_id with v2 content and verify old chunk is replaced
    await store.index_document(
        InternalKbChunkIndexRequest(
            requestId=uuid4(),
            documentId=doc_source_id,
            title="Virtual Memory & TLB v2",
            content="Updated v2: Multi-level radix page tables reduce memory overhead for sparse address spaces.",
            domainSlug="os",
            topicSlug="concurrency-and-memory",
            conceptSlug="virtual-memory",
            prerequisiteSlugs=["binary-representation"],
            contentOrigin="SOURCE_BACKED",
            sourceName="Synthetic CSE Sample Corpus",
            sourceUrl="https://example.edu/os/vm",
            sourceType="CURATED_SAMPLE",
            version=2,
            verifiedAt="2026-12-13T01:00:00Z",
            replaceExistingDocumentChunks=True,
        )
    )
    v2_hits = await store.retrieve(
        InternalKbRetrieveRequest(
            requestId=uuid4(),
            query="multi-level radix page tables",
            domainSlug="os",
            contentOrigin="SOURCE_BACKED",
            limit=5,
        )
    )
    assert len(v2_hits.hits) == 1
    assert v2_hits.hits[0].version == 2
    assert "radix page tables" in v2_hits.hits[0].content

    await store.delete_document_chunks(doc_source_id)
    after_del = await store.retrieve(
        InternalKbRetrieveRequest(
            requestId=uuid4(),
            query="radix page tables",
            contentOrigin="SOURCE_BACKED",
            limit=5,
        )
    )
    assert len(after_del.hits) == 0
