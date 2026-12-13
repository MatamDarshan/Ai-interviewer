-- CreateEnum
CREATE TYPE "InterviewQuestionFormat" AS ENUM ('CONCEPTUAL', 'CODING', 'DEBUGGING', 'OUTPUT_BASED', 'SCENARIO', 'ARCHITECTURE', 'COMPARISON', 'PROJECT_BASED');

-- CreateEnum
CREATE TYPE "QuestionSourceClassification" AS ENUM ('REPORTED_COMPANY_QUESTION', 'ADAPTED_COMPANY_QUESTION', 'RESUME_PROJECT_QUESTION', 'STANDARD_ROLE_FALLBACK', 'AI_GENERATED_SUGGESTION');

-- CreateTable
CREATE TABLE "company_question_sets" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job_role_id" UUID,
    "resume_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "round_type" "CompanyRoundType",
    "target_duration_sec" INTEGER NOT NULL,
    "target_question_count" INTEGER NOT NULL,
    "mandatory_topics" JSONB NOT NULL DEFAULT '[]',
    "covered_topics" JSONB NOT NULL DEFAULT '[]',
    "used_fallback_strategy" BOOLEAN NOT NULL DEFAULT false,
    "fallback_reason" TEXT,
    "evidence_summary" JSONB NOT NULL DEFAULT '{}',
    "plan_metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_question_sets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_question_set_items" (
    "id" UUID NOT NULL,
    "question_set_id" UUID NOT NULL,
    "order_index" INTEGER NOT NULL,
    "question_category" "InterviewQuestionFormat" NOT NULL,
    "source_classification" "QuestionSourceClassification" NOT NULL,
    "prompt" TEXT NOT NULL,
    "starter_code" TEXT,
    "language" TEXT,
    "expected_output" TEXT,
    "expected_answer" JSONB NOT NULL,
    "evaluation_rubric" JSONB NOT NULL,
    "evidence_requirements" JSONB NOT NULL DEFAULT '[]',
    "adaptive_follow_ups" JSONB NOT NULL DEFAULT '[]',
    "topic_tags" JSONB NOT NULL DEFAULT '[]',
    "estimated_duration_sec" INTEGER NOT NULL DEFAULT 360,
    "content_hash" VARCHAR(64) NOT NULL,
    "source_url" TEXT,
    "source_title" TEXT,
    "source_name" TEXT,
    "publication_date" TIMESTAMPTZ(6),
    "reported_interview_date" TIMESTAMPTZ(6),
    "reliability_tier" "CompanyReliabilityTier" NOT NULL DEFAULT 'LOW',
    "confidence_score" DOUBLE PRECISION NOT NULL DEFAULT 0.55,
    "is_fallback" BOOLEAN NOT NULL DEFAULT false,
    "company_reported_question_id" UUID,
    "kb_question_id" UUID,
    "resume_claim_id" UUID,
    "resume_evidence_excerpt" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_question_set_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "company_question_sets_created_by_user_id_created_at_idx" ON "company_question_sets"("created_by_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "company_question_sets_company_id_job_role_id_idx" ON "company_question_sets"("company_id", "job_role_id");

-- CreateIndex
CREATE INDEX "company_question_set_items_question_set_id_order_index_idx" ON "company_question_set_items"("question_set_id", "order_index");

-- CreateIndex
CREATE UNIQUE INDEX "company_question_set_items_question_set_id_content_hash_key" ON "company_question_set_items"("question_set_id", "content_hash");

-- AddForeignKey
ALTER TABLE "company_question_sets" ADD CONSTRAINT "company_question_sets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_question_sets" ADD CONSTRAINT "company_question_sets_job_role_id_fkey" FOREIGN KEY ("job_role_id") REFERENCES "job_roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_question_sets" ADD CONSTRAINT "company_question_sets_resume_id_fkey" FOREIGN KEY ("resume_id") REFERENCES "resumes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_question_set_items" ADD CONSTRAINT "company_question_set_items_question_set_id_fkey" FOREIGN KEY ("question_set_id") REFERENCES "company_question_sets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
