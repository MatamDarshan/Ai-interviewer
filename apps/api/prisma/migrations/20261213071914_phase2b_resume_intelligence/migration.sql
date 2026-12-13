-- CreateEnum
CREATE TYPE "ClaimType" AS ENUM ('EDUCATION', 'SKILL', 'LANGUAGE', 'EXPERIENCE', 'PROJECT', 'TECHNOLOGY', 'CERTIFICATION', 'ACHIEVEMENT', 'CONCEPT');

-- CreateEnum
CREATE TYPE "ClaimSourceType" AS ENUM ('EXPLICITLY_STATED', 'AI_INFERRED');

-- CreateEnum
CREATE TYPE "VerificationPriority" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- AlterTable
ALTER TABLE "resumes" ADD COLUMN     "deleted_at" TIMESTAMPTZ(6),
ADD COLUMN     "extracted_text" TEXT,
ADD COLUMN     "injection_flags" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "parse_error" TEXT,
ADD COLUMN     "parsed_at" TIMESTAMPTZ(6),
ADD COLUMN     "quarantine_key" TEXT,
ADD COLUMN     "quarantine_reason" TEXT,
ADD COLUMN     "replaced_by_resume_id" UUID;

-- CreateTable
CREATE TABLE "resume_analyses" (
    "id" UUID NOT NULL,
    "resume_id" UUID NOT NULL,
    "summary" TEXT NOT NULL,
    "explicit_data" JSONB NOT NULL,
    "inferred_insights" JSONB NOT NULL,
    "provider_used" TEXT NOT NULL,
    "model_used" TEXT NOT NULL,
    "prompt_version" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "resume_analyses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resume_claims" (
    "id" UUID NOT NULL,
    "resume_id" UUID NOT NULL,
    "claim_type" "ClaimType" NOT NULL,
    "source_type" "ClaimSourceType" NOT NULL,
    "statement" TEXT NOT NULL,
    "evidence_excerpt" TEXT NOT NULL,
    "evidence_verified" BOOLEAN NOT NULL DEFAULT false,
    "confidence_score" DOUBLE PRECISION NOT NULL,
    "technical_concepts" JSONB NOT NULL DEFAULT '[]',
    "verification_priority" "VerificationPriority" NOT NULL DEFAULT 'MEDIUM',
    "probing_angles" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resume_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "resume_analyses_resume_id_key" ON "resume_analyses"("resume_id");

-- CreateIndex
CREATE INDEX "resume_claims_resume_id_source_type_verification_priority_idx" ON "resume_claims"("resume_id", "source_type", "verification_priority");

-- CreateIndex
CREATE INDEX "resumes_candidate_id_is_active_deleted_at_idx" ON "resumes"("candidate_id", "is_active", "deleted_at");

-- AddForeignKey
ALTER TABLE "resumes" ADD CONSTRAINT "resumes_replaced_by_resume_id_fkey" FOREIGN KEY ("replaced_by_resume_id") REFERENCES "resumes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resume_analyses" ADD CONSTRAINT "resume_analyses_resume_id_fkey" FOREIGN KEY ("resume_id") REFERENCES "resumes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resume_claims" ADD CONSTRAINT "resume_claims_resume_id_fkey" FOREIGN KEY ("resume_id") REFERENCES "resumes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
