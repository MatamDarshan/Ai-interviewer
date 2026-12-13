-- CreateEnum
CREATE TYPE "ContentOrigin" AS ENUM ('SOURCE_BACKED', 'AI_GENERATED');

-- CreateEnum
CREATE TYPE "KbSourceType" AS ENUM ('OFFICIAL_SPEC', 'CURATED_TEXTBOOK', 'ACADEMIC_NOTES', 'CURATED_SAMPLE', 'AI_SYNTHESIZED');

-- CreateEnum
CREATE TYPE "ConceptRelationType" AS ENUM ('PREREQUISITE', 'RELATED', 'SPECIALIZATION');

-- CreateTable
CREATE TABLE "kb_domains" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_core" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kb_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kb_topics" (
    "id" UUID NOT NULL,
    "domain_id" UUID NOT NULL,
    "parent_topic_id" UUID,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kb_topics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kb_concepts" (
    "id" UUID NOT NULL,
    "domain_id" UUID NOT NULL,
    "topic_id" UUID,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "content_hash" VARCHAR(64) NOT NULL,
    "verified_at" TIMESTAMPTZ(6),
    "verified_by_user_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kb_concepts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kb_concept_edges" (
    "source_concept_id" UUID NOT NULL,
    "target_concept_id" UUID NOT NULL,
    "relation_type" "ConceptRelationType" NOT NULL,

    CONSTRAINT "kb_concept_edges_pkey" PRIMARY KEY ("source_concept_id","target_concept_id","relation_type")
);

-- CreateTable
CREATE TABLE "kb_documents" (
    "id" UUID NOT NULL,
    "domain_id" UUID NOT NULL,
    "topic_id" UUID,
    "concept_id" UUID,
    "title" TEXT NOT NULL,
    "content_origin" "ContentOrigin" NOT NULL,
    "source_name" TEXT,
    "source_url" TEXT,
    "source_type" "KbSourceType" NOT NULL,
    "raw_content" TEXT NOT NULL,
    "content_hash" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "verified_at" TIMESTAMPTZ(6),
    "verified_by_user_id" UUID,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "chunk_count" INTEGER NOT NULL DEFAULT 0,
    "indexed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kb_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kb_chunks" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "domain_id" UUID NOT NULL,
    "topic_id" UUID,
    "concept_id" UUID,
    "chunk_index" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "content_origin" "ContentOrigin" NOT NULL,
    "chunk_hash" VARCHAR(64) NOT NULL,
    "token_estimate" INTEGER NOT NULL,
    "qdrant_point_id" UUID NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kb_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "kb_domains_slug_key" ON "kb_domains"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "kb_topics_slug_key" ON "kb_topics"("slug");

-- CreateIndex
CREATE INDEX "kb_topics_domain_id_parent_topic_id_sort_order_idx" ON "kb_topics"("domain_id", "parent_topic_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "kb_concepts_slug_key" ON "kb_concepts"("slug");

-- CreateIndex
CREATE INDEX "kb_concepts_domain_id_topic_id_is_active_idx" ON "kb_concepts"("domain_id", "topic_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "kb_documents_content_hash_key" ON "kb_documents"("content_hash");

-- CreateIndex
CREATE INDEX "kb_documents_domain_id_content_origin_idx" ON "kb_documents"("domain_id", "content_origin");

-- CreateIndex
CREATE INDEX "kb_documents_concept_id_idx" ON "kb_documents"("concept_id");

-- CreateIndex
CREATE UNIQUE INDEX "kb_chunks_qdrant_point_id_key" ON "kb_chunks"("qdrant_point_id");

-- CreateIndex
CREATE INDEX "kb_chunks_domain_id_content_origin_idx" ON "kb_chunks"("domain_id", "content_origin");

-- CreateIndex
CREATE INDEX "kb_chunks_chunk_hash_idx" ON "kb_chunks"("chunk_hash");

-- CreateIndex
CREATE UNIQUE INDEX "kb_chunks_document_id_chunk_index_key" ON "kb_chunks"("document_id", "chunk_index");

-- AddForeignKey
ALTER TABLE "kb_topics" ADD CONSTRAINT "kb_topics_domain_id_fkey" FOREIGN KEY ("domain_id") REFERENCES "kb_domains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_topics" ADD CONSTRAINT "kb_topics_parent_topic_id_fkey" FOREIGN KEY ("parent_topic_id") REFERENCES "kb_topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_concepts" ADD CONSTRAINT "kb_concepts_domain_id_fkey" FOREIGN KEY ("domain_id") REFERENCES "kb_domains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_concepts" ADD CONSTRAINT "kb_concepts_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "kb_topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_concept_edges" ADD CONSTRAINT "kb_concept_edges_source_concept_id_fkey" FOREIGN KEY ("source_concept_id") REFERENCES "kb_concepts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_concept_edges" ADD CONSTRAINT "kb_concept_edges_target_concept_id_fkey" FOREIGN KEY ("target_concept_id") REFERENCES "kb_concepts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_documents" ADD CONSTRAINT "kb_documents_domain_id_fkey" FOREIGN KEY ("domain_id") REFERENCES "kb_domains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_documents" ADD CONSTRAINT "kb_documents_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "kb_topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_documents" ADD CONSTRAINT "kb_documents_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "kb_concepts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_chunks" ADD CONSTRAINT "kb_chunks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "kb_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_chunks" ADD CONSTRAINT "kb_chunks_domain_id_fkey" FOREIGN KEY ("domain_id") REFERENCES "kb_domains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_chunks" ADD CONSTRAINT "kb_chunks_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "kb_topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_chunks" ADD CONSTRAINT "kb_chunks_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "kb_concepts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
