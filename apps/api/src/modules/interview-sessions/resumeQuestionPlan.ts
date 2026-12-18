import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { InternalGeneratedQuestionItemSchema, type CreatePhase5SessionRequest, type InternalGeneratedQuestionItem, type UserRole } from "@interviewer/shared-contracts";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { sanitizeUntrustedText } from "../../lib/textSanitizer.js";
import { toSetDto } from "../interview-intelligence/interviewIntelligence.service.js";

export interface ResumeEvidence {
  id: string;
  claimType: string;
  sourceType: string;
  evidenceExcerpt: string;
  evidenceVerified: boolean;
  technicalConcepts: unknown;
}

/** Questions use quoted, explicitly stated evidence; templates never supply candidate facts. */
export function buildResumeQuestionPlan(claims: ResumeEvidence[], count: number): InternalGeneratedQuestionItem[] {
  const evidence = claims.filter((claim) => ["PROJECT", "TECHNOLOGY", "LANGUAGE", "SKILL", "EXPERIENCE", "CONCEPT"].includes(claim.claimType) && claim.sourceType === "EXPLICITLY_STATED" && claim.evidenceVerified && claim.evidenceExcerpt.trim())
    .sort((a, b) => Number(b.claimType === "PROJECT") - Number(a.claimType === "PROJECT"));
  const angles = [
    { category: "PROJECT_BASED", topic: "resume-projects", question: "Walk me through this work. What problem were you solving, what did you personally implement, and how did you know it worked?", signals: ["problem and context", "individual contribution", "concrete implementation example"] },
    { category: "COMPARISON", topic: "resume-technologies", question: "Which technology choices did you make in this work? Explain one choice, an alternative you considered, and the trade-off. Distinguish your own decisions from team decisions.", signals: ["technology actually used", "reason for the choice", "alternative and trade-off"] },
    { category: "ARCHITECTURE", topic: "resume-projects", question: "Describe how the main components of this work fit together. Trace one real request or data flow, and explain why you structured it that way.", signals: ["component responsibilities", "concrete data flow", "design rationale"] },
    { category: "DEBUGGING", topic: "resume-technologies", question: "Describe a bug or unexpected result you encountered in this work. How did you reproduce it, locate the cause, and check your fix? If you did not encounter one, clearly label your answer as a hypothetical debugging approach.", signals: ["reproduction or clearly hypothetical scenario", "diagnostic reasoning", "verification of the fix"] },
    { category: "PROJECT_BASED", topic: "resume-projects", question: "How did you test this work? Give an example of a normal case and an edge case, and explain what those tests establish and what they do not.", signals: ["specific test case", "edge case", "limits of test evidence"] },
    { category: "SCENARIO", topic: "resume-technologies", question: "Suppose the workload or data volume for this work increased tenfold. What would you measure first, where might a bottleneck appear, and how would you compare possible improvements? This is a hypothetical scenario, not a claim about your project.", signals: ["measurement plan", "possible bottleneck", "reasoned improvement trade-off"] },
    { category: "PROJECT_BASED", topic: "resume-projects", question: "What is one limitation of this work, and what would you change if you built it again? Explain the cost and benefit of that change without assuming features you did not build.", signals: ["real limitation", "proposed change", "cost and benefit"] },
    { category: "CONCEPTUAL", topic: "resume-technologies", question: "Choose a technical concept you actually used in this work. Explain how it works internally and give a concrete example of where that understanding affected your implementation.", signals: ["concept actually used", "accurate mechanism", "connection to implementation"] }
  ] as const;
  const items: InternalGeneratedQuestionItem[] = [];
  const seen = new Set<string>();
  for (let round = 0; round < evidence.length; round++) {
    for (const [angleIndex, angle] of angles.entries()) {
      const claim = evidence[(round + angleIndex) % evidence.length]!;
      const excerpt = sanitizeUntrustedText(claim.evidenceExcerpt).sanitizedText.trim().slice(0, 700);
      if (!excerpt) continue;
      const concepts = Array.isArray(claim.technicalConcepts) ? claim.technicalConcepts.filter((c): c is string => typeof c === "string" && c.length > 1 && excerpt.toLowerCase().includes(c.toLowerCase())).slice(0, 4) : [];
      const prompt = `Your resume states: “${excerpt}”\n\n${angle.question}${angle.topic === "resume-technologies" && concepts.length ? ` You may relate your answer to ${concepts.join(", ")}, which appear in this excerpt.` : ""}`;
      if (seen.has(prompt)) continue;
      seen.add(prompt);
      items.push(InternalGeneratedQuestionItemSchema.parse({
        questionCategory: angle.category,
        sourceClassification: "RESUME_PROJECT_QUESTION",
        prompt,
        expectedAnswer: { summary: "A concrete, technically accurate explanation of the candidate's own work. Do not assume unmentioned accomplishments or require invented metrics.", keyPoints: [...angle.signals] },
        evaluationRubric: { maxScore: 10, passingScore: 6, criteria: [
          { criterion: "Specific evidence and ownership", weight: 0.4, requiredSignals: [angle.signals[0]], redFlags: ["Unsupported claims about work not described"] },
          { criterion: "Technical reasoning", weight: 0.4, requiredSignals: [angle.signals[1]], redFlags: ["Incorrect technical explanation"] },
          { criterion: "Clear explanation and reflection", weight: 0.2, requiredSignals: [angle.signals[2]], redFlags: [] }
        ] },
        evidenceRequirements: [...angle.signals],
        adaptiveFollowUps: [
          { triggerCondition: "IF_VAGUE", prompt: "Can you give a concrete example from that work and explain what you personally did?" },
          { triggerCondition: "IF_STRONG_PROBE_DEEPER", prompt: "What limitation or trade-off would make you reconsider that approach?" }
        ],
        topicTags: [angle.topic], estimatedDurationSec: 300,
        sourceReference: { resumeClaimId: claim.id, resumeEvidenceExcerpt: excerpt, sourceName: "Resume evidence question templates" },
        reliabilityTier: "UNVERIFIED", confidenceScore: 0.75, isFallback: false
      }));
      if (items.length >= count) return items;
    }
  }
  return items;
}

export async function createResumeQuestionSet(input: CreatePhase5SessionRequest, actorUserId: string, actorRole: UserRole) {
  const resume = await prisma.resume.findUnique({ where: { id: input.resumeId }, include: { candidate: { select: { userId: true } }, analysis: true, claims: { orderBy: { createdAt: "asc" } } } });
  if (!resume || resume.deletedAt || !resume.isActive || resume.expiresAt <= new Date()) throw new NotFoundError("An active, unexpired resume is required");
  if (actorRole === "CANDIDATE" && resume.candidate.userId !== actorUserId) throw new ForbiddenError("You can only practise with your own resume");
  if (resume.scanStatus !== "CLEAN" || resume.parseStatus !== "COMPLETED" || !resume.analysis) throw new BadRequestError("Your resume must finish its safety check and analysis before practice");
  const items = buildResumeQuestionPlan(resume.claims, input.targetQuestionCount);
  if (items.length < 3) throw new BadRequestError("No verified project or technology evidence was found. Upload a resume with clear project descriptions and analyze it before starting practice.");
  const topics = [...new Set(items.flatMap((item) => item.topicTags))];
  const row = await prisma.companyQuestionSet.create({ data: {
    resumeId: resume.id, createdByUserId: actorUserId,
    targetDurationSec: input.targetDurationSec, targetQuestionCount: items.length,
    mandatoryTopics: topics, coveredTopics: [], usedFallbackStrategy: false,
    evidenceSummary: { resumeProjectQuestionsSelected: items.length, resumeClaimsUsed: new Set(items.map((item) => item.sourceReference.resumeClaimId)).size },
    planMetadata: { mode: "RESUME", llmSynthesisUsed: false, llmProviderUsed: null, llmModelUsed: null, llmStatusNote: "Evidence-based question templates; no company context and no LLM question synthesis. Answer evaluation reports its provider separately." },
    items: { create: items.map((item, index) => ({
      orderIndex: index + 1, questionCategory: item.questionCategory, sourceClassification: item.sourceClassification,
      prompt: item.prompt, expectedAnswer: item.expectedAnswer as Prisma.InputJsonValue,
      evaluationRubric: item.evaluationRubric as Prisma.InputJsonValue,
      evidenceRequirements: item.evidenceRequirements, adaptiveFollowUps: item.adaptiveFollowUps as Prisma.InputJsonValue,
      topicTags: item.topicTags, estimatedDurationSec: item.estimatedDurationSec,
      contentHash: crypto.createHash("sha256").update(item.prompt).digest("hex"),
      reliabilityTier: item.reliabilityTier, confidenceScore: item.confidenceScore,
      resumeClaimId: item.sourceReference.resumeClaimId, resumeEvidenceExcerpt: item.sourceReference.resumeEvidenceExcerpt,
      sourceName: "Resume evidence question templates"
    })) }
  }, include: { company: { select: { slug: true, name: true, isSynthetic: true } }, jobRole: { select: { normalizedRole: true, title: true } }, items: { orderBy: { orderIndex: "asc" } } } });
  return toSetDto(row);
}
