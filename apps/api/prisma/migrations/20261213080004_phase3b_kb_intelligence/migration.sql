-- CreateEnum
CREATE TYPE "KbQuestionType" AS ENUM ('CONCEPTUAL', 'CODING', 'DEBUGGING', 'OUTPUT_BASED', 'SCENARIO', 'ARCHITECTURE', 'COMPARISON');

-- CreateTable
CREATE TABLE "kb_concept_contents" (
    "id" UUID NOT NULL,
    "concept_id" UUID NOT NULL,
    "content_origin" "ContentOrigin" NOT NULL,
    "definition" TEXT NOT NULL,
    "prerequisites_summary" TEXT,
    "internals" TEXT NOT NULL,
    "algorithms" JSONB NOT NULL DEFAULT '[]',
    "examples" JSONB NOT NULL DEFAULT '[]',
    "applications" JSONB NOT NULL DEFAULT '[]',
    "limitations" JSONB NOT NULL DEFAULT '[]',
    "misconceptions" JSONB NOT NULL DEFAULT '[]',
    "debugging_guides" JSONB NOT NULL DEFAULT '[]',
    "tradeoffs" JSONB NOT NULL DEFAULT '[]',
    "source_name" TEXT,
    "source_url" TEXT,
    "source_type" "KbSourceType" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "verified_at" TIMESTAMPTZ(6),
    "verified_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kb_concept_contents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kb_questions" (
    "id" UUID NOT NULL,
    "domain_id" UUID NOT NULL,
    "topic_id" UUID,
    "concept_id" UUID,
    "question_type" "KbQuestionType" NOT NULL,
    "prompt" TEXT NOT NULL,
    "starter_code" TEXT,
    "language" TEXT,
    "expected_output" TEXT,
    "expected_answer" JSONB NOT NULL,
    "evaluation_rubric" JSONB NOT NULL,
    "evidence_requirements" JSONB NOT NULL DEFAULT '[]',
    "adaptive_follow_ups" JSONB NOT NULL DEFAULT '[]',
    "content_origin" "ContentOrigin" NOT NULL,
    "source_name" TEXT,
    "source_url" TEXT,
    "source_type" "KbSourceType" NOT NULL,
    "content_hash" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "verified_at" TIMESTAMPTZ(6),
    "verified_by_user_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kb_questions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "kb_concept_contents_concept_id_content_origin_key" ON "kb_concept_contents"("concept_id", "content_origin");

-- CreateIndex
CREATE UNIQUE INDEX "kb_questions_content_hash_key" ON "kb_questions"("content_hash");

-- CreateIndex
CREATE INDEX "kb_questions_domain_id_question_type_content_origin_is_acti_idx" ON "kb_questions"("domain_id", "question_type", "content_origin", "is_active");

-- CreateIndex
CREATE INDEX "kb_questions_concept_id_question_type_idx" ON "kb_questions"("concept_id", "question_type");

-- AddForeignKey
ALTER TABLE "kb_concept_contents" ADD CONSTRAINT "kb_concept_contents_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "kb_concepts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_questions" ADD CONSTRAINT "kb_questions_domain_id_fkey" FOREIGN KEY ("domain_id") REFERENCES "kb_domains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_questions" ADD CONSTRAINT "kb_questions_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "kb_topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_questions" ADD CONSTRAINT "kb_questions_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "kb_concepts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
