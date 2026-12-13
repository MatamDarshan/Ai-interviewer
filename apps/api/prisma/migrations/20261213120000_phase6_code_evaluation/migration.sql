ALTER TYPE "CodingSandboxHookStatus" ADD VALUE 'COMPLETED';
ALTER TYPE "CodingSandboxHookStatus" ADD VALUE 'UNAVAILABLE';

ALTER TABLE "interview_turns" ADD COLUMN "code_evaluation" JSONB;
