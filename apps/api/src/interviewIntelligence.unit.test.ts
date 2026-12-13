import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GenerateCompanyQuestionSetRequestSchema,
  InterviewQuestionFormatSchema,
  SelectNextQuestionRequestSchema,
  type CompanyQuestionSetItemDto
} from "@interviewer/shared-contracts";
import { selectAdaptiveFollowUpDeterministic } from "./modules/interview-intelligence/interviewIntelligence.service.js";

describe("Phase 4B interview intelligence contracts & deterministic selector unit tests", () => {
  it("supports all 8 interview question formats including PROJECT_BASED", () => {
    expect(InterviewQuestionFormatSchema.options).toEqual([
      "CONCEPTUAL",
      "CODING",
      "DEBUGGING",
      "OUTPUT_BASED",
      "SCENARIO",
      "ARCHITECTURE",
      "COMPARISON",
      "PROJECT_BASED"
    ]);

    const parsed = GenerateCompanyQuestionSetRequestSchema.parse({
      resumeId: crypto.randomUUID(),
      companySlug: "acme-cloud-synthetic",
      roleNormalized: "backend-engineer",
      categories: ["PROJECT_BASED", "CODING", "DEBUGGING", "OUTPUT_BASED"]
    });
    expect(parsed.targetDurationSec).toBe(3600);
    expect(parsed.targetQuestionCount).toBe(8);
    expect(parsed.mandatoryTopics).toEqual([
      "core-cs-fundamentals",
      "jd-requirements",
      "resume-projects"
    ]);
  });

  it("deterministically triggers matching adaptive follow-ups from rubric signals", () => {
    const mockItem: CompanyQuestionSetItemDto = {
      id: crypto.randomUUID(),
      orderIndex: 1,
      questionCategory: "DEBUGGING",
      sourceClassification: "REPORTED_COMPANY_QUESTION",
      prompt: "Diagnose AB-BA lock inversion.",
      starterCode: null,
      language: null,
      expectedOutput: null,
      expectedAnswer: { summary: "Canonical lock ordering.", keyPoints: ["Total order"] },
      evaluationRubric: {
        maxScore: 10,
        passingScore: 6,
        criteria: [{ criterion: "Root cause", weight: 1, requiredSignals: ["lock order"], redFlags: [] }]
      },
      evidenceRequirements: ["Identify circular wait."],
      adaptiveFollowUps: [
        { triggerCondition: "IF_VAGUE", prompt: "Name the two locks forming the cycle." },
        { triggerCondition: "IF_MISCONCEPTION_DETECTED", prompt: "Why does increasing timeouts alone fail?" },
        { triggerCondition: "IF_STRONG_PROBE_DEEPER", prompt: "How do lockdep validators detect this at runtime?" }
      ],
      topicTags: ["concurrency"],
      estimatedDurationSec: 480,
      sourceUrl: "https://example.edu/q1",
      sourceTitle: "Sample Q1",
      sourceName: null,
      publicationDate: null,
      reportedInterviewDate: null,
      reliabilityTier: "LOW",
      confidenceScore: 0.55,
      isFallback: false,
      companyReportedQuestionId: null,
      kbQuestionId: null,
      resumeClaimId: null,
      resumeEvidenceExcerpt: null
    };

    const misconceptionFollowUp = selectAdaptiveFollowUpDeterministic({
      currentItem: mockItem,
      rubricEval: {
        overallScoreRatio: 0.5,
        missingSignals: [],
        vagueAnswer: false,
        misconceptionDetected: true,
        strongAnswer: false
      }
    });
    expect(misconceptionFollowUp?.triggerCondition).toBe("IF_MISCONCEPTION_DETECTED");

    const strongFollowUp = selectAdaptiveFollowUpDeterministic({
      currentItem: mockItem,
      rubricEval: {
        overallScoreRatio: 0.9,
        missingSignals: [],
        vagueAnswer: false,
        misconceptionDetected: false,
        strongAnswer: true
      }
    });
    expect(strongFollowUp?.triggerCondition).toBe("IF_STRONG_PROBE_DEEPER");

    expect(
      SelectNextQuestionRequestSchema.parse({ elapsedDurationSec: 120 }).allowFollowUp
    ).toBe(true);
  });
});
