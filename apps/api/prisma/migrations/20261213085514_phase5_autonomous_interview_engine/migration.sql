-- CreateEnum
CREATE TYPE "AnswerSubmissionStatus" AS ENUM ('RECORDED', 'EVALUATED', 'EVALUATION_DEGRADED');

-- CreateEnum
CREATE TYPE "TurnPromptKind" AS ENUM ('PRIMARY_QUESTION', 'FOLLOW_UP', 'CLARIFICATION', 'HINT');

-- CreateEnum
CREATE TYPE "CodingSandboxHookStatus" AS ENUM ('NOT_APPLICABLE', 'PENDING_SANDBOX_PHASE6', 'SKIPPED_TEXT_ONLY');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SessionStatus" ADD VALUE 'IN_PROGRESS';
ALTER TYPE "SessionStatus" ADD VALUE 'CANCELLED';
ALTER TYPE "SessionStatus" ADD VALUE 'FAILED';

-- AlterTable
ALTER TABLE "interview_sessions" ADD COLUMN     "covered_topics" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "current_prompt_kind" "TurnPromptKind" NOT NULL DEFAULT 'PRIMARY_QUESTION',
ADD COLUMN     "current_prompt_text" TEXT,
ADD COLUMN     "current_question_item_id" UUID,
ADD COLUMN     "current_turn_index" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "last_activity_at" TIMESTAMPTZ(6),
ADD COLUMN     "last_resumed_at" TIMESTAMPTZ(6),
ADD COLUMN     "mandatory_topics" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "max_follow_ups_per_question" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN     "paused_at" TIMESTAMPTZ(6),
ADD COLUMN     "plan_snapshot" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "question_set_id" UUID,
ADD COLUMN     "target_question_count" INTEGER NOT NULL DEFAULT 6;

-- CreateTable
CREATE TABLE "interview_turns" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "turn_index" INTEGER NOT NULL,
    "question_item_id" UUID,
    "parent_turn_id" UUID,
    "prompt_kind" "TurnPromptKind" NOT NULL DEFAULT 'PRIMARY_QUESTION',
    "question_category" "InterviewQuestionFormat" NOT NULL,
    "source_classification" "QuestionSourceClassification" NOT NULL,
    "prompt_displayed" TEXT NOT NULL,
    "topic_tags" JSONB NOT NULL DEFAULT '[]',
    "idempotency_key" VARCHAR(120),
    "candidate_answer_text" TEXT,
    "submitted_code_snippet" TEXT,
    "code_language" TEXT,
    "code_sandbox_status" "CodingSandboxHookStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "answer_status" "AnswerSubmissionStatus" NOT NULL DEFAULT 'RECORDED',
    "score" DOUBLE PRECISION,
    "max_score" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "rubric_breakdown" JSONB NOT NULL DEFAULT '[]',
    "observed_evidence" JSONB NOT NULL DEFAULT '[]',
    "missing_signals" JSONB NOT NULL DEFAULT '[]',
    "ai_feedback" TEXT,
    "evaluation_confidence" DOUBLE PRECISION,
    "evaluation_provider" TEXT,
    "evaluation_error" TEXT,
    "answered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_turns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_state_events" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "from_status" "SessionStatus",
    "to_status" "SessionStatus" NOT NULL,
    "trigger_action" TEXT NOT NULL,
    "reason" TEXT,
    "elapsed_active_sec" INTEGER NOT NULL DEFAULT 0,
    "extension_sec" INTEGER NOT NULL DEFAULT 0,
    "actor_user_id" UUID,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_state_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_reports" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "completion_status" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "overall_score" DOUBLE PRECISION NOT NULL,
    "max_possible_score" DOUBLE PRECISION NOT NULL,
    "topic_coverage" JSONB NOT NULL,
    "observed_strengths" JSONB NOT NULL DEFAULT '[]',
    "ai_feedback_insights" JSONB NOT NULL DEFAULT '[]',
    "improvement_areas" JSONB NOT NULL DEFAULT '[]',
    "technical_skills_assessment" JSONB NOT NULL DEFAULT '[]',
    "company_role_gaps" JSONB NOT NULL DEFAULT '[]',
    "recommended_learning_topics" JSONB NOT NULL DEFAULT '[]',
    "question_assessments" JSONB NOT NULL DEFAULT '[]',
    "provenance_note" TEXT NOT NULL,
    "provider_used" TEXT NOT NULL,
    "generated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "interview_turns_session_id_prompt_kind_idx" ON "interview_turns"("session_id", "prompt_kind");

-- CreateIndex
CREATE UNIQUE INDEX "interview_turns_session_id_turn_index_key" ON "interview_turns"("session_id", "turn_index");

-- CreateIndex
CREATE UNIQUE INDEX "interview_turns_session_id_idempotency_key_key" ON "interview_turns"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "interview_state_events_session_id_created_at_idx" ON "interview_state_events"("session_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "interview_reports_session_id_key" ON "interview_reports"("session_id");

-- AddForeignKey
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_question_set_id_fkey" FOREIGN KEY ("question_set_id") REFERENCES "company_question_sets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_turns" ADD CONSTRAINT "interview_turns_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "interview_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_turns" ADD CONSTRAINT "interview_turns_question_item_id_fkey" FOREIGN KEY ("question_item_id") REFERENCES "company_question_set_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_state_events" ADD CONSTRAINT "interview_state_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "interview_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_reports" ADD CONSTRAINT "interview_reports_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "interview_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
