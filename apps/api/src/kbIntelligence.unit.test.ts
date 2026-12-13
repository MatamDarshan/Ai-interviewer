import { describe, expect, it } from "vitest";
import {
  IngestKbQuestionRequestSchema,
  KbIntelligentRetrieveRequestSchema,
  KbQuestionTypeSchema,
  UpsertStructuredConceptContentRequestSchema
} from "@interviewer/shared-contracts";

describe("Phase 3B KB intelligence shared contract validation", () => {
  const validRubric = {
    maxScore: 10,
    passingScore: 6,
    criteria: [
      {
        criterion: "Correctness & Invariants",
        weight: 1,
        requiredSignals: ["states key invariant"],
        redFlags: ["misses base case"]
      }
    ]
  };

  it("validates structured concept provenance separation rules", () => {
    const okSource = UpsertStructuredConceptContentRequestSchema.safeParse({
      definition: "B+ trees keep row pointers exclusively in linked leaf pages.",
      internals: "Fixed-size 8KiB pages hold separator keys in internal nodes and doubly linked leaf pages.",
      contentOrigin: "SOURCE_BACKED",
      sourceName: "Database Internals Sample",
      sourceUrl: "https://example.edu/db/bplus",
      sourceType: "CURATED_SAMPLE",
      verifiedAt: "2026-12-13T00:00:00Z"
    });
    expect(okSource.success).toBe(true);

    // AI_GENERATED cannot claim verifiedAt or external source attribution
    const badAiVerified = UpsertStructuredConceptContentRequestSchema.safeParse({
      definition: "AI summary describing B+ trees and range scans cleanly.",
      internals: "Internal separator routing followed by doubly linked leaf traversal.",
      contentOrigin: "AI_GENERATED",
      sourceType: "AI_SYNTHESIZED",
      verifiedAt: "2026-12-13T00:00:00Z"
    });
    expect(badAiVerified.success).toBe(false);

    // SOURCE_BACKED cannot disguise AI_SYNTHESIZED
    const badSourceType = UpsertStructuredConceptContentRequestSchema.safeParse({
      definition: "Claimed source backed definition without genuine source type.",
      internals: "Detailed internal walkthrough.",
      contentOrigin: "SOURCE_BACKED",
      sourceName: "Some Note",
      sourceType: "AI_SYNTHESIZED"
    });
    expect(badSourceType.success).toBe(false);
  });

  it("accepts all 7 interview question types and rejects forged AI attribution", () => {
    for (const qType of KbQuestionTypeSchema.options) {
      const parsed = IngestKbQuestionRequestSchema.safeParse({
        domainSlug: "dsa",
        questionType: qType,
        prompt: `Sample ${qType} interview prompt testing conceptual and analytical depth.`,
        expectedAnswer: {
          summary: "Clear technical answer summary.",
          keyPoints: ["Point one", "Point two"]
        },
        evaluationRubric: validRubric,
        evidenceRequirements: ["Candidate must justify time complexity."],
        contentOrigin: "AI_GENERATED",
        sourceType: "AI_SYNTHESIZED"
      });
      expect(parsed.success, `Failed for ${qType}`).toBe(true);
    }

    const aiWithSource = IngestKbQuestionRequestSchema.safeParse({
      domainSlug: "dsa",
      questionType: "CONCEPTUAL",
      prompt: "Explain amortized dynamic array resizing cost cleanly.",
      expectedAnswer: {
        summary: "Doubling capacity gives O(1) amortized append.",
        keyPoints: ["Geometric growth", "Potential method proof"]
      },
      evaluationRubric: validRubric,
      evidenceRequirements: ["Explain total copy work across N appends."],
      contentOrigin: "AI_GENERATED",
      sourceType: "AI_SYNTHESIZED",
      sourceName: "Pretend Textbook"
    });
    expect(aiWithSource.success).toBe(false);
  });

  it("enforces intelligent retrieval defaults and bounds", () => {
    const parsed = KbIntelligentRetrieveRequestSchema.parse({
      query: "virtual memory tlb shootdown"
    });
    expect(parsed.useHybrid).toBe(true);
    expect(parsed.useReranker).toBe(true);
    expect(parsed.includePrerequisites).toBe(true);
    expect(parsed.includeQuestions).toBe(true);
    expect(parsed.maxPrerequisiteDepth).toBe(2);
    expect(parsed.verifiedOnly).toBe(false);
  });
});
