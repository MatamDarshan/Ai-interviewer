import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CreatePhase5SessionRequestSchema,
  SubmitInterviewAnswerRequestSchema
} from "@interviewer/shared-contracts";
import { ConflictError } from "./lib/errors.js";
import { assertValidStateTransition } from "./modules/interview-sessions/interviewSession.service.js";

describe("Phase 5 deterministic interview state machine & contract unit tests", () => {
  it("enforces allowed state transitions and blocks invalid or post-terminal transitions", () => {
    expect(() => assertValidStateTransition("CREATED", "READY")).not.toThrow();
    expect(() => assertValidStateTransition("READY", "IN_PROGRESS")).not.toThrow();
    expect(() => assertValidStateTransition("IN_PROGRESS", "PAUSED")).not.toThrow();
    expect(() => assertValidStateTransition("PAUSED", "IN_PROGRESS")).not.toThrow();
    expect(() => assertValidStateTransition("IN_PROGRESS", "INCOMPLETE")).not.toThrow();
    expect(() => assertValidStateTransition("IN_PROGRESS", "COMPLETED")).not.toThrow();
    expect(() => assertValidStateTransition("INTERRUPTED", "IN_PROGRESS")).not.toThrow();

    expect(() => assertValidStateTransition("CREATED", "COMPLETED")).toThrow(ConflictError);
    expect(() => assertValidStateTransition("COMPLETED", "IN_PROGRESS")).toThrow(ConflictError);
    expect(() => assertValidStateTransition("INCOMPLETE", "COMPLETED")).toThrow(ConflictError);
    expect(() => assertValidStateTransition("CANCELLED", "IN_PROGRESS")).toThrow(ConflictError);
  });

  it("validates Phase 5 session creation and idempotent answer payloads", () => {
    const req = CreatePhase5SessionRequestSchema.parse({
      resumeId: crypto.randomUUID(),
      companySlug: "acme-cloud-synthetic",
      roleNormalized: "backend-engineer",
      targetDurationSec: 1800,
      targetQuestionCount: 5,
      mandatoryTopics: ["core-cs-fundamentals", "jd-requirements"]
    });
    expect(req.maxFollowUpsPerQuestion).toBe(2);

    const ans = SubmitInterviewAnswerRequestSchema.parse({
      idempotencyKey: "turn-1-attempt-1",
      answerText: "We partition by tenantId and use an idempotency key table.",
      codeSnippet: "function dedupe(id: string) { return seen.has(id); }",
      codeLanguage: "typescript",
      requestAssistance: "NONE"
    });
    expect(ans.requestAssistance).toBe("NONE");
  });
});
