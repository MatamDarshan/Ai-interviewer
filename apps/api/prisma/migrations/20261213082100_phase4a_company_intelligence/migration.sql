-- CreateEnum
CREATE TYPE "CompanyIntelligenceOrigin" AS ENUM ('OFFICIAL_COMPANY_INFO', 'CANDIDATE_REPORTED', 'THIRD_PARTY_ARTICLE', 'AI_GENERATED_SUGGESTION');

-- CreateEnum
CREATE TYPE "CompanyReliabilityTier" AS ENUM ('HIGH', 'MEDIUM', 'LOW', 'UNVERIFIED');

-- CreateEnum
CREATE TYPE "CompanyRoundType" AS ENUM ('PHONE_SCREEN', 'CODING', 'SYSTEM_DESIGN', 'DEBUGGING', 'BEHAVIORAL', 'HIRING_MANAGER', 'ONSITE_PANEL', 'TAKE_HOME', 'OTHER');

-- CreateEnum
CREATE TYPE "CompanyExperienceOutcome" AS ENUM ('OFFER', 'REJECTED', 'WITHDREW', 'PENDING', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "CompanyQuestionCategory" AS ENUM ('CONCEPTUAL', 'CODING', 'DEBUGGING', 'SYSTEM_DESIGN', 'BEHAVIORAL', 'SCENARIO', 'OTHER');

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "is_synthetic" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "job_roles" ADD COLUMN     "department" TEXT,
ADD COLUMN     "is_synthetic" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "company_sources" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job_role_id" UUID,
    "provenance_type" "CompanyIntelligenceOrigin" NOT NULL,
    "source_url" TEXT,
    "canonical_url" TEXT,
    "url_hash" VARCHAR(64),
    "source_title" TEXT,
    "publisher" TEXT,
    "search_provider" TEXT NOT NULL DEFAULT 'MANUAL_CURATED',
    "publication_date" TIMESTAMPTZ(6),
    "retrieved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reliability_tier" "CompanyReliabilityTier" NOT NULL DEFAULT 'UNVERIFIED',
    "confidence_score" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "raw_snippet" TEXT NOT NULL,
    "sanitized_content" TEXT NOT NULL,
    "injection_flags" JSONB NOT NULL DEFAULT '[]',
    "content_hash" VARCHAR(64) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "ingested_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_job_descriptions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job_role_id" UUID NOT NULL,
    "source_id" UUID,
    "title" TEXT NOT NULL,
    "raw_content" TEXT NOT NULL,
    "sanitized_content" TEXT NOT NULL,
    "expectations" JSONB NOT NULL DEFAULT '{}',
    "provenance_type" "CompanyIntelligenceOrigin" NOT NULL,
    "source_url" TEXT,
    "source_title" TEXT,
    "publication_date" TIMESTAMPTZ(6),
    "retrieved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reliability_tier" "CompanyReliabilityTier" NOT NULL DEFAULT 'MEDIUM',
    "confidence_score" DOUBLE PRECISION NOT NULL DEFAULT 0.75,
    "injection_flags" JSONB NOT NULL DEFAULT '[]',
    "content_hash" VARCHAR(64) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_job_descriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_interview_rounds" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job_role_id" UUID,
    "source_id" UUID,
    "round_order" INTEGER NOT NULL,
    "round_type" "CompanyRoundType" NOT NULL,
    "title" TEXT NOT NULL,
    "typical_duration_min" INTEGER,
    "description" TEXT NOT NULL,
    "focus_areas" JSONB NOT NULL DEFAULT '[]',
    "kb_domain_hints" JSONB NOT NULL DEFAULT '[]',
    "provenance_type" "CompanyIntelligenceOrigin" NOT NULL,
    "source_url" TEXT,
    "source_title" TEXT,
    "publication_date" TIMESTAMPTZ(6),
    "retrieved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reliability_tier" "CompanyReliabilityTier" NOT NULL DEFAULT 'MEDIUM',
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_interview_rounds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_interview_experiences" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job_role_id" UUID,
    "source_id" UUID,
    "round_type" "CompanyRoundType" NOT NULL,
    "round_name" TEXT,
    "outcome" "CompanyExperienceOutcome" NOT NULL DEFAULT 'UNKNOWN',
    "reported_difficulty_label" TEXT,
    "reported_interview_date" TIMESTAMPTZ(6),
    "publication_date" TIMESTAMPTZ(6),
    "retrieved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "provenance_type" "CompanyIntelligenceOrigin" NOT NULL,
    "source_url" TEXT,
    "source_title" TEXT,
    "publisher" TEXT,
    "reliability_tier" "CompanyReliabilityTier" NOT NULL DEFAULT 'LOW',
    "confidence_score" DOUBLE PRECISION NOT NULL DEFAULT 0.55,
    "raw_summary" TEXT NOT NULL,
    "sanitized_summary" TEXT NOT NULL,
    "injection_flags" JSONB NOT NULL DEFAULT '[]',
    "content_hash" VARCHAR(64) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_interview_experiences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_reported_questions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job_role_id" UUID,
    "round_id" UUID,
    "experience_id" UUID,
    "source_id" UUID,
    "question_text" TEXT NOT NULL,
    "sanitized_question_text" TEXT NOT NULL,
    "question_category" "CompanyQuestionCategory" NOT NULL DEFAULT 'OTHER',
    "provenance_type" "CompanyIntelligenceOrigin" NOT NULL,
    "source_url" TEXT,
    "source_title" TEXT,
    "publication_date" TIMESTAMPTZ(6),
    "reported_interview_date" TIMESTAMPTZ(6),
    "retrieved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reliability_tier" "CompanyReliabilityTier" NOT NULL DEFAULT 'LOW',
    "confidence_score" DOUBLE PRECISION NOT NULL DEFAULT 0.55,
    "injection_flags" JSONB NOT NULL DEFAULT '[]',
    "kb_domain_hints" JSONB NOT NULL DEFAULT '[]',
    "content_hash" VARCHAR(64) NOT NULL,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_reported_questions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "company_sources_company_id_provenance_type_reliability_tier_idx" ON "company_sources"("company_id", "provenance_type", "reliability_tier");

-- CreateIndex
CREATE UNIQUE INDEX "company_sources_company_id_content_hash_key" ON "company_sources"("company_id", "content_hash");

-- CreateIndex
CREATE UNIQUE INDEX "company_sources_company_id_url_hash_key" ON "company_sources"("company_id", "url_hash");

-- CreateIndex
CREATE INDEX "company_job_descriptions_company_id_provenance_type_idx" ON "company_job_descriptions"("company_id", "provenance_type");

-- CreateIndex
CREATE UNIQUE INDEX "company_job_descriptions_job_role_id_content_hash_key" ON "company_job_descriptions"("job_role_id", "content_hash");

-- CreateIndex
CREATE INDEX "company_interview_rounds_company_id_round_type_idx" ON "company_interview_rounds"("company_id", "round_type");

-- CreateIndex
CREATE UNIQUE INDEX "company_interview_rounds_company_id_job_role_id_round_order_key" ON "company_interview_rounds"("company_id", "job_role_id", "round_order", "title");

-- CreateIndex
CREATE INDEX "company_interview_experiences_company_id_round_type_provena_idx" ON "company_interview_experiences"("company_id", "round_type", "provenance_type");

-- CreateIndex
CREATE UNIQUE INDEX "company_interview_experiences_company_id_content_hash_key" ON "company_interview_experiences"("company_id", "content_hash");

-- CreateIndex
CREATE INDEX "company_reported_questions_company_id_question_category_pro_idx" ON "company_reported_questions"("company_id", "question_category", "provenance_type");

-- CreateIndex
CREATE UNIQUE INDEX "company_reported_questions_company_id_provenance_type_conte_key" ON "company_reported_questions"("company_id", "provenance_type", "content_hash");

-- AddForeignKey
ALTER TABLE "company_sources" ADD CONSTRAINT "company_sources_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_sources" ADD CONSTRAINT "company_sources_job_role_id_fkey" FOREIGN KEY ("job_role_id") REFERENCES "job_roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_job_descriptions" ADD CONSTRAINT "company_job_descriptions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_job_descriptions" ADD CONSTRAINT "company_job_descriptions_job_role_id_fkey" FOREIGN KEY ("job_role_id") REFERENCES "job_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_job_descriptions" ADD CONSTRAINT "company_job_descriptions_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "company_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_interview_rounds" ADD CONSTRAINT "company_interview_rounds_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_interview_rounds" ADD CONSTRAINT "company_interview_rounds_job_role_id_fkey" FOREIGN KEY ("job_role_id") REFERENCES "job_roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_interview_rounds" ADD CONSTRAINT "company_interview_rounds_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "company_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_interview_experiences" ADD CONSTRAINT "company_interview_experiences_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_interview_experiences" ADD CONSTRAINT "company_interview_experiences_job_role_id_fkey" FOREIGN KEY ("job_role_id") REFERENCES "job_roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_interview_experiences" ADD CONSTRAINT "company_interview_experiences_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "company_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_reported_questions" ADD CONSTRAINT "company_reported_questions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_reported_questions" ADD CONSTRAINT "company_reported_questions_job_role_id_fkey" FOREIGN KEY ("job_role_id") REFERENCES "job_roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_reported_questions" ADD CONSTRAINT "company_reported_questions_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "company_interview_rounds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_reported_questions" ADD CONSTRAINT "company_reported_questions_experience_id_fkey" FOREIGN KEY ("experience_id") REFERENCES "company_interview_experiences"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_reported_questions" ADD CONSTRAINT "company_reported_questions_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "company_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;
