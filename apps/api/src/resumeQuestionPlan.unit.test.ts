import crypto from "node:crypto";
import { describe, it, expect } from "vitest";
import { CreatePhase5SessionRequestSchema } from "@interviewer/shared-contracts";
import { buildResumeQuestionPlan, type ResumeEvidence } from "./modules/interview-sessions/resumeQuestionPlan.js";
const evidence: ResumeEvidence = { id: crypto.randomUUID(), claimType: "PROJECT", sourceType: "EXPLICITLY_STATED", evidenceVerified: true, evidenceExcerpt: "Built a campus library app using Python and SQLite.", technicalConcepts: ["Python", "SQLite", "Kubernetes"] };

describe("resume-only interviews", () => {
  it("requires company context only in company mode and rejects mixed or attached plans", () => {
    const resumeId = crypto.randomUUID();
    expect(CreatePhase5SessionRequestSchema.parse({ resumeId, mode: "RESUME" }).companySlug).toBeUndefined();
    expect(CreatePhase5SessionRequestSchema.safeParse({ resumeId }).success).toBe(false);
    expect(CreatePhase5SessionRequestSchema.safeParse({ resumeId, companySlug: "acme", roleNormalized: "developer" }).success).toBe(true);
    expect(CreatePhase5SessionRequestSchema.safeParse({ resumeId, mode: "RESUME", companySlug: "acme" }).success).toBe(false);
    expect(CreatePhase5SessionRequestSchema.safeParse({ resumeId, mode: "RESUME", questionSetId: crypto.randomUUID() }).success).toBe(false);
  });
  it("grounds distinct project and technology questions in verified explicit evidence", () => {
    const plan = buildResumeQuestionPlan([evidence], 6);
    expect(plan).toHaveLength(6);
    expect(new Set(plan.map((item) => item.prompt)).size).toBe(6);
    expect(new Set(plan.flatMap((item) => item.topicTags))).toEqual(new Set(["resume-projects", "resume-technologies"]));
    for (const question of plan) {
      expect(question.prompt).toContain(evidence.evidenceExcerpt);
      expect(question.prompt).not.toContain("Kubernetes");
      expect(question.sourceReference.resumeClaimId).toBe(evidence.id);
      expect(question.sourceClassification).toBe("RESUME_PROJECT_QUESTION");
      expect(question.evaluationRubric.criteria.reduce((sum, criterion) => sum + criterion.weight, 0)).toBe(1);
    }
  });
  it("does not turn inferred or unverified claims or education into candidate project facts", () => {
    expect(buildResumeQuestionPlan([{ ...evidence, sourceType: "AI_INFERRED" }, { ...evidence, evidenceVerified: false }, { ...evidence, claimType: "EDUCATION" }], 6)).toEqual([]);
  });
  it("caps the plan at distinct supported questions instead of inventing evidence", () => {
    const plan = buildResumeQuestionPlan([evidence, { ...evidence, id: crypto.randomUUID() }], 25);
    expect(plan).toHaveLength(8);
    expect(new Set(plan.map((item) => item.prompt)).size).toBe(8);
  });
});
