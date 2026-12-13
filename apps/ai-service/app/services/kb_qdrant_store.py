import asyncio
from uuid import UUID, uuid5, NAMESPACE_URL
from qdrant_client import QdrantClient
from qdrant_client.http import models as qm
from app.core.config import get_settings
from app.core.embeddings import EmbeddingProvider
from app.core.reranker import RerankerProvider, get_reranker_provider
from app.core.sparse_bm25 import encode_sparse_document, encode_sparse_query
from app.schemas.contracts import (
    InternalKbChunkIndexRequest,
    InternalKbChunkIndexResponse,
    InternalKbHybridRetrieveRequest,
    InternalKbHybridRetrieveResponse,
    InternalKbIndexedChunk,
    InternalKbRetrieveRequest,
    InternalKbRetrieveResponse,
    KbHybridHitDto,
    KbSearchHitDto,
)
from app.services.kb_chunker import chunk_document

SPARSE_VECTOR_NAME = "bm25"


class KbQdrantStore:
    def __init__(
        self,
        *,
        client: QdrantClient,
        collection_name: str,
        embedding_provider: EmbeddingProvider,
        reranker_provider: RerankerProvider | None = None,
    ) -> None:
        self._client = client
        self._collection = collection_name
        self._sparse_collection = f"{collection_name}_sparse"
        self._embedder = embedding_provider
        self._reranker = reranker_provider or get_reranker_provider()
        self._collection_ready = False

    def _ensure_payload_indexes(self, collection: str) -> None:
        for field_name, field_schema in [
            ("document_id", qm.PayloadSchemaType.KEYWORD),
            ("domain_slug", qm.PayloadSchemaType.KEYWORD),
            ("topic_slug", qm.PayloadSchemaType.KEYWORD),
            ("concept_slug", qm.PayloadSchemaType.KEYWORD),
            ("content_origin", qm.PayloadSchemaType.KEYWORD),
            ("version", qm.PayloadSchemaType.INTEGER),
            ("verified", qm.PayloadSchemaType.BOOL),
        ]:
            self._client.create_payload_index(
                collection_name=collection,
                field_name=field_name,
                field_schema=field_schema,
            )

    def ensure_collection(self) -> None:
        if self._collection_ready:
            return

        if not self._client.collection_exists(self._collection):
            self._client.create_collection(
                collection_name=self._collection,
                vectors_config=qm.VectorParams(
                    size=self._embedder.dimension,
                    distance=qm.Distance.COSINE,
                ),
            )
            self._ensure_payload_indexes(self._collection)
        else:
            info = self._client.get_collection(self._collection)
            vectors_cfg = info.config.params.vectors
            if isinstance(vectors_cfg, qm.VectorParams):
                if vectors_cfg.size != self._embedder.dimension:
                    raise RuntimeError(
                        f"Qdrant collection {self._collection} has dimension {vectors_cfg.size}, "
                        f"expected {self._embedder.dimension}"
                    )
            self._client.create_payload_index(
                collection_name=self._collection,
                field_name="version",
                field_schema=qm.PayloadSchemaType.INTEGER,
            )

        if not self._client.collection_exists(self._sparse_collection):
            self._client.create_collection(
                collection_name=self._sparse_collection,
                vectors_config={},
                sparse_vectors_config={
                    SPARSE_VECTOR_NAME: qm.SparseVectorParams(
                        modifier=qm.Modifier.IDF
                    )
                },
            )
            self._ensure_payload_indexes(self._sparse_collection)

        self._collection_ready = True

    def _delete_by_document_id_sync(self, document_id: UUID) -> None:
        self.ensure_collection()
        selector = qm.FilterSelector(
            filter=qm.Filter(
                must=[
                    qm.FieldCondition(
                        key="document_id",
                        match=qm.MatchValue(value=str(document_id)),
                    )
                ]
            )
        )
        self._client.delete(
            collection_name=self._collection, points_selector=selector, wait=True
        )
        self._client.delete(
            collection_name=self._sparse_collection, points_selector=selector, wait=True
        )

    async def delete_document_chunks(self, document_id: UUID) -> None:
        await asyncio.to_thread(self._delete_by_document_id_sync, document_id)

    def _index_document_sync(
        self, req: InternalKbChunkIndexRequest
    ) -> InternalKbChunkIndexResponse:
        self.ensure_collection()
        if req.replaceExistingDocumentChunks:
            self._delete_by_document_id_sync(req.documentId)

        chunks = chunk_document(req.content)
        if not chunks:
            return InternalKbChunkIndexResponse(
                requestId=req.requestId,
                documentId=req.documentId,
                collectionName=self._collection,
                embeddingModel=self._embedder.model_name,
                embeddingDim=self._embedder.dimension,
                chunks=[],
            )

        vectors = self._embedder.embed_documents([c.content for c in chunks])
        dense_points: list[qm.PointStruct] = []
        sparse_points: list[qm.PointStruct] = []
        indexed_chunks: list[InternalKbIndexedChunk] = []

        for chunk, vector in zip(chunks, vectors):
            point_id = uuid5(
                NAMESPACE_URL,
                f"kb:{req.documentId}:v{req.version}:c{chunk.chunk_index}:{chunk.chunk_hash}",
            )
            is_verified = (
                req.contentOrigin == "SOURCE_BACKED" and req.verifiedAt is not None
            )
            payload = {
                "document_id": str(req.documentId),
                "title": req.title,
                "chunk_index": chunk.chunk_index,
                "content": chunk.content,
                "chunk_hash": chunk.chunk_hash,
                "domain_slug": req.domainSlug,
                "topic_slug": req.topicSlug,
                "concept_slug": req.conceptSlug,
                "prerequisite_slugs": req.prerequisiteSlugs,
                "content_origin": req.contentOrigin,
                "source_name": req.sourceName
                if req.contentOrigin == "SOURCE_BACKED"
                else None,
                "source_url": req.sourceUrl
                if req.contentOrigin == "SOURCE_BACKED"
                else None,
                "source_type": req.sourceType,
                "version": req.version,
                "verified": is_verified,
                "verified_at": req.verifiedAt if is_verified else None,
                "metadata": req.metadata,
            }
            dense_points.append(
                qm.PointStruct(id=str(point_id), vector=vector, payload=payload)
            )

            s_indices, s_values = encode_sparse_document(chunk.content)
            if s_indices:
                sparse_points.append(
                    qm.PointStruct(
                        id=str(point_id),
                        vector={
                            SPARSE_VECTOR_NAME: qm.SparseVector(
                                indices=s_indices, values=s_values
                            )
                        },
                        payload=payload,
                    )
                )

            indexed_chunks.append(
                InternalKbIndexedChunk(
                    chunkIndex=chunk.chunk_index,
                    content=chunk.content,
                    chunkHash=chunk.chunk_hash,
                    tokenEstimate=chunk.token_estimate,
                    qdrantPointId=point_id,
                )
            )

        self._client.upsert(
            collection_name=self._collection, points=dense_points, wait=True
        )
        if sparse_points:
            self._client.upsert(
                collection_name=self._sparse_collection, points=sparse_points, wait=True
            )

        return InternalKbChunkIndexResponse(
            requestId=req.requestId,
            documentId=req.documentId,
            collectionName=self._collection,
            embeddingModel=self._embedder.model_name,
            embeddingDim=self._embedder.dimension,
            chunks=indexed_chunks,
        )

    async def index_document(
        self, req: InternalKbChunkIndexRequest
    ) -> InternalKbChunkIndexResponse:
        return await asyncio.to_thread(self._index_document_sync, req)

    def _build_filter(
        self,
        *,
        domain_slug: str | None,
        topic_slug: str | None,
        concept_slug: str | None,
        content_origin: str | None,
        version: int | None,
        verified_only: bool,
    ) -> qm.Filter | None:
        must_conditions: list[qm.Condition] = []
        if domain_slug:
            must_conditions.append(
                qm.FieldCondition(
                    key="domain_slug", match=qm.MatchValue(value=domain_slug)
                )
            )
        if topic_slug:
            must_conditions.append(
                qm.FieldCondition(
                    key="topic_slug", match=qm.MatchValue(value=topic_slug)
                )
            )
        if concept_slug:
            must_conditions.append(
                qm.FieldCondition(
                    key="concept_slug", match=qm.MatchValue(value=concept_slug)
                )
            )
        if content_origin:
            must_conditions.append(
                qm.FieldCondition(
                    key="content_origin", match=qm.MatchValue(value=content_origin)
                )
            )
        if version is not None:
            must_conditions.append(
                qm.FieldCondition(key="version", match=qm.MatchValue(value=version))
            )
        if verified_only:
            must_conditions.append(
                qm.FieldCondition(key="verified", match=qm.MatchValue(value=True))
            )
            must_conditions.append(
                qm.FieldCondition(
                    key="content_origin", match=qm.MatchValue(value="SOURCE_BACKED")
                )
            )
        return qm.Filter(must=must_conditions) if must_conditions else None

    def _retrieve_sync(
        self, req: InternalKbRetrieveRequest
    ) -> InternalKbRetrieveResponse:
        self.ensure_collection()
        query_vector = self._embedder.embed_query(req.query)
        query_filter = self._build_filter(
            domain_slug=req.domainSlug,
            topic_slug=req.topicSlug,
            concept_slug=req.conceptSlug,
            content_origin=req.contentOrigin,
            version=req.version,
            verified_only=req.verifiedOnly,
        )

        result = self._client.query_points(
            collection_name=self._collection,
            query=query_vector,
            query_filter=query_filter,
            limit=req.limit,
            with_payload=True,
        )

        hits: list[KbSearchHitDto] = []
        for point in result.points:
            p = point.payload or {}
            hits.append(
                KbSearchHitDto(
                    chunkId=UUID(str(point.id)),
                    documentId=UUID(str(p["document_id"])),
                    score=round(float(point.score), 6),
                    content=str(p.get("content", "")),
                    chunkIndex=int(p.get("chunk_index", 0)),
                    domainSlug=str(p.get("domain_slug", "")),
                    topicSlug=p.get("topic_slug"),
                    conceptSlug=p.get("concept_slug"),
                    prerequisiteSlugs=list(p.get("prerequisite_slugs") or []),
                    contentOrigin=p["content_origin"],
                    sourceName=p.get("source_name"),
                    sourceUrl=p.get("source_url"),
                    sourceType=p["source_type"],
                    version=int(p.get("version", 1)),
                    verifiedAt=p.get("verified_at"),
                    metadata=dict(p.get("metadata") or {}),
                )
            )

        return InternalKbRetrieveResponse(
            requestId=req.requestId,
            collectionName=self._collection,
            embeddingModel=self._embedder.model_name,
            embeddingDim=self._embedder.dimension,
            hits=hits,
        )

    async def retrieve(self, req: InternalKbRetrieveRequest) -> InternalKbRetrieveResponse:
        return await asyncio.to_thread(self._retrieve_sync, req)

    def _retrieve_hybrid_sync(
        self, req: InternalKbHybridRetrieveRequest
    ) -> InternalKbHybridRetrieveResponse:
        self.ensure_collection()
        query_filter = self._build_filter(
            domain_slug=req.domainSlug,
            topic_slug=req.topicSlug,
            concept_slug=req.conceptSlug,
            content_origin=req.contentOrigin,
            version=req.version,
            verified_only=req.verifiedOnly,
        )
        candidate_k = min(60, max(req.limit * 4, 20))

        dense_vector = self._embedder.embed_query(req.query)
        dense_res = self._client.query_points(
            collection_name=self._collection,
            query=dense_vector,
            query_filter=query_filter,
            limit=candidate_k,
            with_payload=True,
        )

        sparse_points = []
        if req.useHybrid:
            s_indices, s_values = encode_sparse_query(req.query)
            if s_indices:
                sparse_res = self._client.query_points(
                    collection_name=self._sparse_collection,
                    query=qm.SparseVector(indices=s_indices, values=s_values),
                    using=SPARSE_VECTOR_NAME,
                    query_filter=query_filter,
                    limit=candidate_k,
                    with_payload=True,
                )
                sparse_points = sparse_res.points

        # Reciprocal Rank Fusion (RRF, k=60)
        rrf_k = 60.0
        candidates: dict[str, dict] = {}

        for rank, point in enumerate(dense_res.points, start=1):
            pid = str(point.id)
            candidates[pid] = {
                "payload": point.payload or {},
                "dense_score": float(point.score),
                "sparse_score": None,
                "rrf": 0.6 * (1.0 / (rrf_k + rank)),
            }

        for rank, point in enumerate(sparse_points, start=1):
            pid = str(point.id)
            if pid not in candidates:
                candidates[pid] = {
                    "payload": point.payload or {},
                    "dense_score": None,
                    "sparse_score": float(point.score),
                    "rrf": 0.4 * (1.0 / (rrf_k + rank)),
                }
            else:
                candidates[pid]["sparse_score"] = float(point.score)
                candidates[pid]["rrf"] += 0.4 * (1.0 / (rrf_k + rank))

        if not candidates:
            return InternalKbHybridRetrieveResponse(
                requestId=req.requestId,
                collectionName=self._collection,
                sparseCollectionName=self._sparse_collection,
                embeddingModel=self._embedder.model_name,
                embeddingDim=self._embedder.dimension,
                rerankerMode=self._reranker.mode_name if req.useReranker else "none",
                hits=[],
            )

        ordered_items = sorted(
            candidates.items(), key=lambda kv: kv[1]["rrf"], reverse=True
        )[:candidate_k]

        rerank_mode = "none"
        rerank_scores: list[float | None] = [None] * len(ordered_items)
        if req.useReranker and self._reranker.mode_name != "none":
            rerank_mode = self._reranker.mode_name
            texts = [str(item[1]["payload"].get("content", "")) for item in ordered_items]
            raw_rerank = self._reranker.rerank(req.query, texts)
            rerank_scores = [float(s) for s in raw_rerank]

        max_rrf = max(item[1]["rrf"] for item in ordered_items) or 1.0
        scored_hits: list[tuple[float, KbHybridHitDto]] = []

        for (pid, entry), r_score in zip(ordered_items, rerank_scores):
            p = entry["payload"]
            norm_rrf = entry["rrf"] / max_rrf
            d_score = entry["dense_score"]
            s_score = entry["sparse_score"]

            if r_score is not None:
                final_rank_score = 0.55 * norm_rrf + 0.45 * r_score
                confidence = min(
                    1.0,
                    max(
                        0.0,
                        0.5 * (d_score if d_score is not None else 0.35)
                        + 0.5 * r_score,
                    ),
                )
            else:
                final_rank_score = norm_rrf
                confidence = min(
                    1.0,
                    max(0.0, d_score if d_score is not None else 0.5 * norm_rrf),
                )

            dto = KbHybridHitDto(
                chunkId=UUID(pid),
                documentId=UUID(str(p["document_id"])),
                content=str(p.get("content", "")),
                chunkIndex=int(p.get("chunk_index", 0)),
                domainSlug=str(p.get("domain_slug", "")),
                topicSlug=p.get("topic_slug"),
                conceptSlug=p.get("concept_slug"),
                prerequisiteSlugs=list(p.get("prerequisite_slugs") or []),
                contentOrigin=p["content_origin"],
                sourceName=p.get("source_name"),
                sourceUrl=p.get("source_url"),
                sourceType=p["source_type"],
                version=int(p.get("version", 1)),
                verifiedAt=p.get("verified_at"),
                denseScore=round(d_score, 6) if d_score is not None else None,
                sparseScore=round(s_score, 6) if s_score is not None else None,
                fusedScore=round(entry["rrf"], 6),
                rerankScore=round(r_score, 6) if r_score is not None else None,
                relevanceConfidence=round(confidence, 4),
                metadata=dict(p.get("metadata") or {}),
            )
            scored_hits.append((final_rank_score, dto))

        scored_hits.sort(key=lambda pair: pair[0], reverse=True)
        top_hits = [dto for _, dto in scored_hits[: req.limit]]

        return InternalKbHybridRetrieveResponse(
            requestId=req.requestId,
            collectionName=self._collection,
            sparseCollectionName=self._sparse_collection,
            embeddingModel=self._embedder.model_name,
            embeddingDim=self._embedder.dimension,
            rerankerMode=rerank_mode,
            hits=top_hits,
        )

    async def retrieve_hybrid(
        self, req: InternalKbHybridRetrieveRequest
    ) -> InternalKbHybridRetrieveResponse:
        return await asyncio.to_thread(self._retrieve_hybrid_sync, req)


def get_kb_qdrant_store(embedding_provider: EmbeddingProvider) -> KbQdrantStore:
    settings = get_settings()
    client = QdrantClient(
        url=settings.qdrant_url,
        api_key=settings.qdrant_api_key or None,
    )
    return KbQdrantStore(
        client=client,
        collection_name=settings.kb_qdrant_collection,
        embedding_provider=embedding_provider,
        reranker_provider=get_reranker_provider(),
    )
