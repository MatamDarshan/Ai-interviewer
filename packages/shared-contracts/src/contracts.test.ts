import { describe, expect, it } from "vitest";
import {
  ApiHealthResponseSchema,
  CreateInterviewSessionRequestSchema,
  InternalResumeAnalyzeResponseSchema,
  RecordConsentRequestSchema,
  RegisterRequestSchema,
  SessionStatusSchema,
  UpdateCandidateProfileRequestSchema
} from "./index.js";

describe("shared-contracts", () => {
  it("validates session status enum values", () => {
    expect(SessionStatusSchema.parse("CREATED")).toBe("CREATED");
    expect(SessionStatusSchema.parse("INCOMPLETE")).toBe("INCOMPLETE");
    expect(() => SessionStatusSchema.parse("INVALID_STATUS")).toThrow();
  });

  it("validates create interview session request", () => {
    const valid = CreateInterviewSessionRequestSchema.parse({
      candidateId: "11111111-1111-4111-8111-111111111111",
      resumeId: "22222222-2222-4222-8222-222222222222",
      companyId: null,
      jobRoleId: "33333333-3333-4333-8333-333333333333"
    });
    expect(valid.candidateId).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("validates API health response schema", () => {
    const parsed = ApiHealthResponseSchema.parse({
      service: "api",
      status: "healthy",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
      uptimeSec: 12.5,
      dependencies: {
        postgres: { status: "healthy", latencyMs: 4 },
        redis: { status: "healthy", latencyMs: 2 },
        qdrant: { status: "healthy", latencyMs: 6 },
        aiService: { status: "healthy", latencyMs: 10 }
      }
    });
    expect(parsed.status).toBe("healthy");
  });

  it("enforces password complexity on registration", () => {
    expect(() =>
      RegisterRequestSchema.parse({
        email: "dev@example.com",
        password: "weak",
        fullName: "Ada Lovelace"
      })
    ).toThrow();

    const ok = RegisterRequestSchema.parse({
      email: "dev@example.com",
      password: "StrongPassword1",
      fullName: "Ada Lovelace"
    });
    expect(ok.email).toBe("dev@example.com");
  });

  it("requires at least one field on candidate profile update and validates consents", () => {
    expect(() => UpdateCandidateProfileRequestSchema.parse({})).toThrow();
    const consent = RecordConsentRequestSchema.parse({
      consentType: "MICROPHONE_STREAMING",
      granted: true
    });
    expect(consent.granted).toBe(true);
  });

  it("validates internal resume analysis contract distinguishing explicit and inferred claims", () => {
    const parsed = InternalResumeAnalyzeResponseSchema.parse({
      requestId: "11111111-1111-4111-8111-111111111111",
      resumeId: "22222222-2222-4222-8222-222222222222",
      extractedText: "Built distributed queue in TypeScript using Redis.",
      injectionFlags: [],
      summary: "Backend project experience in TypeScript and Redis.",
      explicitData: {
        education: [],
        skills: [
          {
            label: "Distributed Systems",
            detail: null,
            evidenceExcerpt: "Built distributed queue",
            evidenceVerified: true,
            confidence: 0.95
          }
        ],
        programmingLanguages: [
          {
            label: "TypeScript",
            evidenceExcerpt: "in TypeScript",
            evidenceVerified: true,
            confidence: 0.99
          }
        ],
        experience: [],
        projects: [],
        technologies: [],
        certifications: [],
        achievements: []
      },
      inferredInsights: [
        {
          concept: "Message Broker Reliability",
          category: "CONCEPT",
          rationale: "Distributed queue implementation typically involves at-least-once delivery semantics.",
          evidenceExcerpt: "Built distributed queue in TypeScript using Redis.",
          evidenceVerified: true,
          confidence: 0.72
        }
      ],
      claims: [
        {
          claimType: "PROJECT",
          sourceType: "EXPLICITLY_STATED",
          statement: "Built distributed queue in TypeScript using Redis",
          evidenceExcerpt: "Built distributed queue in TypeScript using Redis.",
          evidenceVerified: true,
          confidenceScore: 0.95,
          technicalConcepts: ["Distributed Queues", "Redis"],
          verificationPriority: "HIGH",
          probingAngles: ["How did you handle consumer crashes and dead-letter queues?"]
        }
      ],
      providerUsed: "gemini",
      modelUsed: "gemini-4-hydrogen",
      promptVersion: "resume-v1"
    });
    expect(parsed.claims[0]?.sourceType).toBe("EXPLICITLY_STATED");
  });
});
