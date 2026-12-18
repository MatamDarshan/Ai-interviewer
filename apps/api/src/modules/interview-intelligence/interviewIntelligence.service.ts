import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import type {
  CompanyQuestionSetItemDto,
  GenerateCompanyQuestionSetRequest,
  InternalGenerateCompanyQuestionsRequest,
  InternalGenerateCompanyQuestionsResponse,
  SelectNextQuestionRequest,
  SelectNextQuestionResponse,
  UserRole
} from "@interviewer/shared-contracts";
import { generateCompanyQuestionsWithAiService } from "../../clients/aiServiceClient.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditLog } from "../audit/audit.service.js";
import type { RequestMeta } from "../auth/auth.service.js";
import {
  createKbIntelligenceService,
  type KbHybridRetrieveFn
} from "../kb/kbIntelligence.service.js";

export type GenerateCompanyQuestionsFn = (
  payload: Omit<InternalGenerateCompanyQuestionsRequest, "requestId">,
  correlationId: string
) => Promise<InternalGenerateCompanyQuestionsResponse>;

export interface InterviewIntelligenceDeps {
  generateQuestionsFn?: GenerateCompanyQuestionsFn;
  hybridRetrieveFn?: KbHybridRetrieveFn;
}

const SOURCE_PRIORITY: Record<string, number> = {
  REPORTED_COMPANY_QUESTION: 0,
  ADAPTED_COMPANY_QUESTION: 1,
  RESUME_PROJECT_QUESTION: 2,
  STANDARD_ROLE_FALLBACK: 3,
  AI_GENERATED_SUGGESTION: 4
};

function hashPrompt(prompt: string): string {
  const cleaned = prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return crypto.createHash("sha256").update(cleaned).digest("hex");
}

function parseOptionalDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getTime() > Date.now() + 86_400_000) return null;
  return d;
}

function toItemDto(row: {
  id: string;
  orderIndex: number;
  questionCategory: CompanyQuestionSetItemDto["questionCategory"];
  sourceClassification: CompanyQuestionSetItemDto["sourceClassification"];
  prompt: string;
  starterCode: string | null;
  language: string | null;
  expectedOutput: string | null;
  expectedAnswer: Prisma.JsonValue;
  evaluationRubric: Prisma.JsonValue;
  evidenceRequirements: Prisma.JsonValue;
  adaptiveFollowUps: Prisma.JsonValue;
  topicTags: Prisma.JsonValue;
  estimatedDurationSec: number;
  sourceUrl: string | null;
  sourceTitle: string | null;
  sourceName: string | null;
  publicationDate: Date | null;
  reportedInterviewDate: Date | null;
  reliabilityTier: CompanyQuestionSetItemDto["reliabilityTier"];
  confidenceScore: number;
  isFallback: boolean;
  companyReportedQuestionId: string | null;
  kbQuestionId: string | null;
  resumeClaimId: string | null;
  resumeEvidenceExcerpt: string | null;
}): CompanyQuestionSetItemDto {
  return {
    id: row.id,
    orderIndex: row.orderIndex,
    questionCategory: row.questionCategory,
    sourceClassification: row.sourceClassification,
    prompt: row.prompt,
    starterCode: row.starterCode,
    language: row.language,
    expectedOutput: row.expectedOutput,
    expectedAnswer: row.expectedAnswer as CompanyQuestionSetItemDto["expectedAnswer"],
    evaluationRubric: row.evaluationRubric as CompanyQuestionSetItemDto["evaluationRubric"],
    evidenceRequirements: Array.isArray(row.evidenceRequirements)
      ? (row.evidenceRequirements as string[])
      : [],
    adaptiveFollowUps: Array.isArray(row.adaptiveFollowUps)
      ? (row.adaptiveFollowUps as CompanyQuestionSetItemDto["adaptiveFollowUps"])
      : [],
    topicTags: Array.isArray(row.topicTags) ? (row.topicTags as string[]) : [],
    estimatedDurationSec: row.estimatedDurationSec,
    sourceUrl: row.sourceUrl,
    sourceTitle: row.sourceTitle,
    sourceName: row.sourceName,
    publicationDate: row.publicationDate ? row.publicationDate.toISOString() : null,
    reportedInterviewDate: row.reportedInterviewDate
      ? row.reportedInterviewDate.toISOString()
      : null,
    reliabilityTier: row.reliabilityTier,
    confidenceScore: row.confidenceScore,
    isFallback: row.isFallback,
    companyReportedQuestionId: row.companyReportedQuestionId,
    kbQuestionId: row.kbQuestionId,
    resumeClaimId: row.resumeClaimId,
    resumeEvidenceExcerpt: row.resumeEvidenceExcerpt
  };
}

export function toSetDto(row: {
  id: string;
  companyId: string | null;
  jobRoleId: string | null;
  resumeId: string;
  createdByUserId: string;
  roundType: string | null;
  targetDurationSec: number;
  targetQuestionCount: number;
  mandatoryTopics: Prisma.JsonValue;
  coveredTopics: Prisma.JsonValue;
  usedFallbackStrategy: boolean;
  fallbackReason: string | null;
  evidenceSummary: Prisma.JsonValue;
  planMetadata: Prisma.JsonValue;
  createdAt: Date;
  company: { slug: string; name: string; isSynthetic: boolean } | null;
  jobRole: { normalizedRole: string; title: string } | null;
  items: Parameters<typeof toItemDto>[0][];
}) {
  return {
    id: row.id,
    company: row.company,
    role: row.jobRole,
    resumeId: row.resumeId,
    createdByUserId: row.createdByUserId,
    roundType: row.roundType,
    targetDurationSec: row.targetDurationSec,
    targetQuestionCount: row.targetQuestionCount,
    mandatoryTopics: Array.isArray(row.mandatoryTopics) ? (row.mandatoryTopics as string[]) : [],
    coveredTopics: Array.isArray(row.coveredTopics) ? (row.coveredTopics as string[]) : [],
    usedFallbackStrategy: row.usedFallbackStrategy,
    fallbackReason: row.fallbackReason,
    evidenceSummary: row.evidenceSummary,
    planMetadata: row.planMetadata,
    createdAt: row.createdAt.toISOString(),
    items: row.items.map(toItemDto)
  };
}

export function selectAdaptiveFollowUpDeterministic(params: {
  currentItem: CompanyQuestionSetItemDto | undefined;
  rubricEval: SelectNextQuestionRequest["rubricEvaluation"];
}): CompanyQuestionSetItemDto["adaptiveFollowUps"][number] | null {
  if (!params.currentItem || !params.rubricEval) {
    return null;
  }
  const followUps = params.currentItem.adaptiveFollowUps;
  if (followUps.length === 0) {
    return null;
  }

  if (params.rubricEval.misconceptionDetected) {
    const m = followUps.find((f) => f.triggerCondition === "IF_MISCONCEPTION_DETECTED");
    if (m) return m;
  }
  if (params.rubricEval.missingSignals.length > 0) {
    const m = followUps.find((f) => f.triggerCondition === "IF_MISSING_EDGE_CASE");
    if (m) return m;
  }
  if (params.rubricEval.vagueAnswer || params.rubricEval.overallScoreRatio < 0.6) {
    const m = followUps.find((f) => f.triggerCondition === "IF_VAGUE");
    if (m) return m;
  }
  if (params.rubricEval.strongAnswer || params.rubricEval.overallScoreRatio >= 0.85) {
    const m = followUps.find((f) => f.triggerCondition === "IF_STRONG_PROBE_DEEPER");
    if (m) return m;
  }
  return null;
}

export function createInterviewIntelligenceService(deps: InterviewIntelligenceDeps = {}) {
  const generateQuestionsFn = deps.generateQuestionsFn ?? generateCompanyQuestionsWithAiService;
  const kbService = createKbIntelligenceService({ hybridRetrieveFn: deps.hybridRetrieveFn });

  return {
    async generateQuestionSet(params: {
      input: GenerateCompanyQuestionSetRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      const correlationId = params.meta.correlationId ?? crypto.randomUUID();

      // 1. Validate & load Resume (Phase 2B) with strict ownership & active check
      const resume = await prisma.resume.findUnique({
        where: { id: params.input.resumeId },
        include: {
          candidate: { select: { userId: true } },
          analysis: true,
          claims: { orderBy: [{ verificationPriority: "asc" }, { confidenceScore: "desc" }] }
        }
      });

      if (!resume || resume.deletedAt !== null || resume.expiresAt <= new Date()) {
        throw new NotFoundError(`Active resume '${params.input.resumeId}' not found`);
      }
      if (
        params.actorRole === "CANDIDATE" &&
        resume.candidate.userId !== params.actorUserId
      ) {
        throw new ForbiddenError("You can only generate question sets for your own resume");
      }
      if (resume.parseStatus !== "COMPLETED" || !resume.analysis) {
        throw new BadRequestError(
          `Resume '${params.input.resumeId}' has not completed analysis (status: ${resume.parseStatus})`
        );
      }

      // 2. Load Company, Role, JD, Rounds, and Reported Questions (Phase 4A)
      const company = await prisma.company.findUnique({
        where: { slug: params.input.companySlug }
      });
      if (!company || (!params.input.includeSyntheticCompanyData && company.isSynthetic)) {
        throw new NotFoundError(`Company '${params.input.companySlug}' not found`);
      }

      const role = await prisma.jobRole.findUnique({
        where: {
          companyId_normalizedRole: {
            companyId: company.id,
            normalizedRole: params.input.roleNormalized
          }
        }
      });
      if (!role) {
        throw new NotFoundError(
          `Role '${params.input.roleNormalized}' not found for company '${company.slug}'`
        );
      }

      const [jobDescriptions, rounds, reportedQuestions] = await Promise.all([
        prisma.companyJobDescription.findMany({
          where: {
            companyId: company.id,
            jobRoleId: role.id,
            ...(params.input.includeSyntheticCompanyData ? {} : { isSynthetic: false })
          },
          orderBy: [{ confidenceScore: "desc" }, { retrievedAt: "desc" }],
          take: 5
        }),
        prisma.companyInterviewRound.findMany({
          where: {
            companyId: company.id,
            ...(params.input.roundType ? { roundType: params.input.roundType } : {}),
            ...(params.input.includeSyntheticCompanyData ? {} : { isSynthetic: false })
          },
          orderBy: { roundOrder: "asc" },
          take: 10
        }),
        prisma.companyReportedQuestion.findMany({
          where: {
            companyId: company.id,
            provenanceType: { not: "AI_GENERATED_SUGGESTION" },
            ...(params.input.includeSyntheticCompanyData ? {} : { isSynthetic: false })
          },
          orderBy: [{ confidenceScore: "desc" }, { retrievedAt: "desc" }],
          take: 25
        })
      ]);

      const domainHints = new Set<string>();
      const jdFocusAreas = new Set<string>();
      for (const r of rounds) {
        if (Array.isArray(r.kbDomainHints)) {
          for (const h of r.kbDomainHints) if (typeof h === "string" && h.trim()) domainHints.add(h.trim());
        }
        if (Array.isArray(r.focusAreas)) {
          for (const f of r.focusAreas) if (typeof f === "string" && f.trim()) jdFocusAreas.add(f.trim());
        }
      }
      for (const q of reportedQuestions) {
        if (Array.isArray(q.kbDomainHints)) {
          for (const h of q.kbDomainHints) if (typeof h === "string" && h.trim()) domainHints.add(h.trim());
        }
      }

      const jdTextCombined = [
        role.description ?? "",
        ...jobDescriptions.map((j) => j.sanitizedContent)
      ]
        .filter(Boolean)
        .join("\n\n");

      // 3. Query Phase 3B CSE Knowledge Base (hybrid retrieval + structured concepts + questions)
      const kbQuery = [
        role.title,
        ...Array.from(jdFocusAreas),
        ...params.input.mandatoryTopics,
        ...resume.claims.slice(0, 4).flatMap((c) =>
          Array.isArray(c.technicalConcepts) ? (c.technicalConcepts as string[]) : []
        )
      ]
        .filter(Boolean)
        .join(" ")
        .slice(0, 400);

      let kbConceptsSummary: Array<{
        slug: string;
        title: string;
        definition: string | null;
        misconceptions: string[];
      }> = [];
      let kbQuestions: Awaited<ReturnType<typeof kbService.searchQuestions>> = [];

      try {
        const kbRetrieve = await kbService.intelligentRetrieve({
          input: {
            query: kbQuery || role.title,
            domainSlug: domainHints.size === 1 ? Array.from(domainHints)[0] : undefined,
            verifiedOnly: false,
            useHybrid: true,
            useReranker: true,
            includePrerequisites: true,
            maxPrerequisiteDepth: 2,
            includeQuestions: true,
            limit: 8
          },
          correlationId
        });

        kbConceptsSummary = kbRetrieve.structuredConcepts.map((c) => ({
          slug: c.slug,
          title: c.title,
          definition: c.structured[0]?.definition ?? c.summary ?? null,
          misconceptions: Array.isArray(c.structured[0]?.misconceptions)
            ? (c.structured[0].misconceptions as Array<{ misconception?: string }>)
                .map((m) => m.misconception ?? "")
                .filter(Boolean)
            : []
        }));
        kbQuestions = kbRetrieve.questions;
      } catch (err) {
        logger.warn({ err, correlationId }, "KB hybrid retrieval degraded during question set build; falling back to PostgreSQL KB question bank");
      }

      // Ensure broad KB fallback pool across all domainHints even when hybrid yields few single-concept matches
      if (kbQuestions.length < params.input.targetQuestionCount) {
        const extraDomains = Array.from(domainHints);
        const broadKb = await Promise.all(
          (extraDomains.length > 0 ? extraDomains.slice(0, 3) : [undefined]).map((d) =>
            kbService.searchQuestions({
              domainSlug: d,
              verifiedOnly: false,
              limit: 10
            })
          )
        );
        const seenKbIds = new Set(kbQuestions.map((q) => q.id));
        for (const list of broadKb) {
          for (const q of list) {
            if (!seenKbIds.has(q.id)) {
              seenKbIds.add(q.id);
              kbQuestions.push(q);
            }
          }
        }
      }

      // 4. Invoke Python AI Question Intelligence Orchestrator
      const generated = await generateQuestionsFn(
        {
          companyName: company.name,
          roleTitle: role.title,
          roundType: params.input.roundType ?? null,
          jobDescriptionText: jdTextCombined,
          jdFocusAreas: Array.from(jdFocusAreas),
          resumeSummary: resume.analysis.summary,
          resumeClaims: resume.claims.map((c) => ({
            id: c.id,
            claimType: c.claimType,
            sourceType: c.sourceType,
            statement: c.statement,
            evidenceExcerpt: c.evidenceExcerpt,
            technicalConcepts: Array.isArray(c.technicalConcepts)
              ? (c.technicalConcepts as string[])
              : [],
            probingAngles: Array.isArray(c.probingAngles) ? (c.probingAngles as string[]) : [],
            verificationPriority: c.verificationPriority
          })),
          reportedQuestions: reportedQuestions.map((q) => ({
            id: q.id,
            questionText: q.sanitizedQuestionText,
            questionCategory: q.questionCategory,
            provenanceType: q.provenanceType,
            sourceUrl: q.sourceUrl,
            sourceTitle: q.sourceTitle,
            publicationDate: q.publicationDate ? q.publicationDate.toISOString() : null,
            reportedInterviewDate: q.reportedInterviewDate
              ? q.reportedInterviewDate.toISOString()
              : null,
            reliabilityTier: q.reliabilityTier,
            confidenceScore: q.confidenceScore,
            kbDomainHints: Array.isArray(q.kbDomainHints) ? (q.kbDomainHints as string[]) : []
          })),
          kbQuestions: kbQuestions.map((k) => ({
            id: k.id,
            domainSlug: k.domainSlug,
            questionType: k.questionType,
            prompt: k.prompt,
            starterCode: k.starterCode,
            language: k.language,
            expectedOutput: k.expectedOutput,
            expectedAnswer: k.expectedAnswer,
            evaluationRubric: k.evaluationRubric,
            evidenceRequirements: k.evidenceRequirements,
            adaptiveFollowUps: k.adaptiveFollowUps,
            contentOrigin: k.contentOrigin,
            sourceName: k.sourceName,
            sourceUrl: k.sourceUrl
          })),
          kbConcepts: kbConceptsSummary,
          mandatoryTopics: params.input.mandatoryTopics,
          categories: params.input.categories ?? [],
          targetQuestionCount: params.input.targetQuestionCount,
          targetDurationSec: params.input.targetDurationSec,
          preferReportedQuestions: params.input.preferReportedQuestions,
          includeAiSynthesis: params.input.includeAiSynthesis
        },
        correlationId
      );

      // 5. Deduplicate, sanitize provenance, and persist CompanyQuestionSet + Items atomically
      type GeneratedItem = InternalGenerateCompanyQuestionsResponse["questions"][number];
      type PreparedQuestionItem = GeneratedItem & {
        contentHash: string;
        sourceUrl: string | null;
        sourceTitle: string | null;
        sourceName: string | null;
        publicationDate: Date | null;
        reportedInterviewDate: Date | null;
      };
      const dedupedItems: PreparedQuestionItem[] = [];
      const seenHashes = new Set<string>();
      for (const item of generated.questions) {
        const cHash = hashPrompt(item.prompt);
        if (seenHashes.has(cHash)) continue;
        seenHashes.add(cHash);

        const isAi = item.sourceClassification === "AI_GENERATED_SUGGESTION";
        dedupedItems.push({
          ...item,
          contentHash: cHash,
          sourceUrl: isAi ? null : (item.sourceReference.sourceUrl ?? null),
          sourceTitle: isAi ? null : (item.sourceReference.sourceTitle ?? null),
          sourceName: isAi ? null : (item.sourceReference.sourceName ?? null),
          publicationDate: isAi ? null : parseOptionalDate(item.sourceReference.publicationDate),
          reportedInterviewDate: isAi
            ? null
            : parseOptionalDate(item.sourceReference.reportedInterviewDate),
          reliabilityTier: isAi ? ("UNVERIFIED" as const) : item.reliabilityTier,
          confidenceScore: isAi ? Math.min(item.confidenceScore, 0.35) : item.confidenceScore
        });
      }

      const evidenceSummary = {
        reportedQuestionsAvailable: reportedQuestions.length,
        reportedQuestionsSelected: dedupedItems.filter(
          (i) => i.sourceClassification === "REPORTED_COMPANY_QUESTION"
        ).length,
        adaptedQuestionsSelected: dedupedItems.filter(
          (i) => i.sourceClassification === "ADAPTED_COMPANY_QUESTION"
        ).length,
        resumeProjectQuestionsSelected: dedupedItems.filter(
          (i) => i.sourceClassification === "RESUME_PROJECT_QUESTION"
        ).length,
        fallbackQuestionsSelected: dedupedItems.filter(
          (i) => i.sourceClassification === "STANDARD_ROLE_FALLBACK"
        ).length,
        aiGeneratedQuestionsSelected: dedupedItems.filter(
          (i) => i.sourceClassification === "AI_GENERATED_SUGGESTION"
        ).length,
        resumeClaimsUsed: resume.claims.length,
        kbQuestionsAvailable: kbQuestions.length
      };

      const persisted = await prisma.$transaction(async (tx) => {
        const setRow = await tx.companyQuestionSet.create({
          data: {
            companyId: company.id,
            jobRoleId: role.id,
            resumeId: resume.id,
            createdByUserId: params.actorUserId,
            roundType: params.input.roundType ?? null,
            targetDurationSec: params.input.targetDurationSec,
            targetQuestionCount: params.input.targetQuestionCount,
            mandatoryTopics: params.input.mandatoryTopics as Prisma.InputJsonValue,
            coveredTopics: [] as Prisma.InputJsonValue,
            usedFallbackStrategy: generated.usedFallbackStrategy,
            fallbackReason: generated.fallbackReason,
            evidenceSummary: evidenceSummary as Prisma.InputJsonValue,
            planMetadata: {
              llmSynthesisUsed: generated.llmSynthesisUsed,
              llmProviderUsed: generated.llmProviderUsed,
              llmModelUsed: generated.llmModelUsed,
              llmStatusNote: generated.llmStatusNote
            } as Prisma.InputJsonValue,
            items: {
              create: dedupedItems.map((item, idx) => ({
                orderIndex: idx + 1,
                questionCategory: item.questionCategory,
                sourceClassification: item.sourceClassification,
                prompt: item.prompt,
                starterCode: item.starterCode ?? null,
                language: item.language ?? null,
                expectedOutput: item.expectedOutput ?? null,
                expectedAnswer: item.expectedAnswer as Prisma.InputJsonValue,
                evaluationRubric: item.evaluationRubric as Prisma.InputJsonValue,
                evidenceRequirements: item.evidenceRequirements as Prisma.InputJsonValue,
                adaptiveFollowUps: item.adaptiveFollowUps as Prisma.InputJsonValue,
                topicTags: item.topicTags as Prisma.InputJsonValue,
                estimatedDurationSec: item.estimatedDurationSec,
                contentHash: item.contentHash,
                sourceUrl: item.sourceUrl,
                sourceTitle: item.sourceTitle,
                sourceName: item.sourceName,
                publicationDate: item.publicationDate,
                reportedInterviewDate: item.reportedInterviewDate,
                reliabilityTier: item.reliabilityTier,
                confidenceScore: item.confidenceScore,
                isFallback: item.isFallback,
                companyReportedQuestionId: item.sourceReference.companyReportedQuestionId ?? null,
                kbQuestionId: item.sourceReference.kbQuestionId ?? null,
                resumeClaimId: item.sourceReference.resumeClaimId ?? null,
                resumeEvidenceExcerpt: item.sourceReference.resumeEvidenceExcerpt ?? null
              }))
            }
          },
          include: {
            company: { select: { slug: true, name: true, isSynthetic: true } },
            jobRole: { select: { normalizedRole: true, title: true } },
            items: { orderBy: { orderIndex: "asc" } }
          }
        });

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "INTERVIEW_QUESTION_SET_GENERATE",
            resourceType: "CompanyQuestionSet",
            resourceId: setRow.id,
            ipAddress: params.meta.ipAddress,
            correlationId,
            metadata: {
              companySlug: company.slug,
              roleNormalized: role.normalizedRole,
              usedFallbackStrategy: setRow.usedFallbackStrategy,
              totalItems: setRow.items.length
            }
          },
          tx
        );

        return setRow;
      });

      return toSetDto(persisted);
    },

    async listQuestionSets(params: { actorUserId: string; actorRole: UserRole }) {
      const rows = await prisma.companyQuestionSet.findMany({
        where:
          params.actorRole === "ADMIN" || params.actorRole === "REVIEWER"
            ? {}
            : { createdByUserId: params.actorUserId },
        orderBy: { createdAt: "desc" },
        take: 25,
        include: {
          company: { select: { slug: true, name: true, isSynthetic: true } },
          jobRole: { select: { normalizedRole: true, title: true } },
          items: { orderBy: { orderIndex: "asc" } }
        }
      });

      return rows.map(toSetDto);
    },

    async getQuestionSetById(params: {
      questionSetId: string;
      actorUserId: string;
      actorRole: UserRole;
    }) {
      const row = await prisma.companyQuestionSet.findUnique({
        where: { id: params.questionSetId },
        include: {
          company: { select: { slug: true, name: true, isSynthetic: true } },
          jobRole: { select: { normalizedRole: true, title: true } },
          items: { orderBy: { orderIndex: "asc" } }
        }
      });

      if (!row) {
        throw new NotFoundError(`Question set '${params.questionSetId}' not found`);
      }
      if (
        params.actorRole === "CANDIDATE" &&
        row.createdByUserId !== params.actorUserId
      ) {
        throw new ForbiddenError("You can only view your own question sets");
      }

      return toSetDto(row);
    },

    async selectNextQuestion(params: {
      questionSetId: string;
      input: SelectNextQuestionRequest;
      actorUserId: string;
      actorRole: UserRole;
    }): Promise<SelectNextQuestionResponse> {
      const setDto = await this.getQuestionSetById({
        questionSetId: params.questionSetId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole
      });

      const askedSet = new Set(params.input.askedQuestionIds);
      const currentItem = params.input.currentQuestionId
        ? setDto.items.find((i) => i.id === params.input.currentQuestionId)
        : undefined;

      // Aggregate covered topics deterministically from asked items + explicit caller topics
      const coveredSet = new Set<string>(params.input.coveredTopics);
      for (const item of setDto.items) {
        if (askedSet.has(item.id)) {
          for (const t of item.topicTags) coveredSet.add(t);
        }
      }
      const coveredTopics = Array.from(coveredSet);
      const uncoveredMandatoryTopics = setDto.mandatoryTopics.filter((t) => !coveredSet.has(t));

      // 1. Adaptive follow-up check if triggered by previous answer rubric evaluation
      if (params.input.allowFollowUp && params.input.rubricEvaluation) {
        const followUp = selectAdaptiveFollowUpDeterministic({
          currentItem,
          rubricEval: params.input.rubricEvaluation
        });
        if (followUp) {
          return {
            decision: "FOLLOW_UP_RECOMMENDED",
            reason: `Triggered adaptive follow-up (${followUp.triggerCondition}) based on previous answer evaluation.`,
            nextQuestion: currentItem ?? null,
            recommendedFollowUp: followUp,
            coveredTopics,
            uncoveredMandatoryTopics,
            askedCount: askedSet.size,
            totalPlannedCount: setDto.items.length,
            remainingDurationSec: Math.max(
              0,
              setDto.targetDurationSec - params.input.elapsedDurationSec
            ),
            budgetExtendedForMandatoryCoverage: false
          };
        }
      }

      const pendingItems = setDto.items.filter((i) => !askedSet.has(i.id));
      const remainingDurationSec = setDto.targetDurationSec - params.input.elapsedDurationSec;

      // 2. Deterministic completion check: NEVER complete while mandatory topics remain uncovered
      if (uncoveredMandatoryTopics.length === 0) {
        if (
          pendingItems.length === 0 ||
          askedSet.size >= setDto.targetQuestionCount ||
          remainingDurationSec <= 0
        ) {
          await prisma.companyQuestionSet.update({
            where: { id: setDto.id },
            data: { coveredTopics: coveredTopics as Prisma.InputJsonValue }
          });
          return {
            decision: "PLAN_COMPLETED",
            reason:
              "All mandatory topics are covered and question count or duration target has been reached.",
            nextQuestion: null,
            recommendedFollowUp: null,
            coveredTopics,
            uncoveredMandatoryTopics: [],
            askedCount: askedSet.size,
            totalPlannedCount: setDto.items.length,
            remainingDurationSec: Math.max(0, remainingDurationSec),
            budgetExtendedForMandatoryCoverage: false
          };
        }
      }

      if (pendingItems.length === 0) {
        return {
          decision: "PLAN_COMPLETED",
          reason: "No remaining planned questions in this set.",
          nextQuestion: null,
          recommendedFollowUp: null,
          coveredTopics,
          uncoveredMandatoryTopics,
          askedCount: askedSet.size,
          totalPlannedCount: setDto.items.length,
          remainingDurationSec: Math.max(0, remainingDurationSec),
          budgetExtendedForMandatoryCoverage: false
        };
      }

      // 3. Score pending candidates deterministically:
      //    (a) covers uncovered mandatory topic, (b) source priority, (c) orderIndex
      const scored = [...pendingItems].sort((a, b) => {
        const aMandatoryHits = a.topicTags.filter((t) =>
          uncoveredMandatoryTopics.includes(t)
        ).length;
        const bMandatoryHits = b.topicTags.filter((t) =>
          uncoveredMandatoryTopics.includes(t)
        ).length;
        if (aMandatoryHits !== bMandatoryHits) {
          return bMandatoryHits - aMandatoryHits;
        }
        const aPrio = SOURCE_PRIORITY[a.sourceClassification] ?? 9;
        const bPrio = SOURCE_PRIORITY[b.sourceClassification] ?? 9;
        if (aPrio !== bPrio) {
          return aPrio - bPrio;
        }
        return a.orderIndex - b.orderIndex;
      });

      const chosen = scored[0]!;
      const extended = uncoveredMandatoryTopics.length > 0 && remainingDurationSec <= 0;

      await prisma.companyQuestionSet.update({
        where: { id: setDto.id },
        data: { coveredTopics: coveredTopics as Prisma.InputJsonValue }
      });

      return {
        decision: "NEXT_QUESTION",
        reason: extended
          ? `Dynamically extended duration to cover mandatory uncovered topics: ${uncoveredMandatoryTopics.join(", ")}.`
          : uncoveredMandatoryTopics.length > 0
            ? `Selected next question targeting uncovered mandatory topics (${uncoveredMandatoryTopics.join(", ")}).`
            : "Selected next highest-priority remaining question within target budget.",
        nextQuestion: chosen,
        recommendedFollowUp: null,
        coveredTopics,
        uncoveredMandatoryTopics,
        askedCount: askedSet.size,
        totalPlannedCount: setDto.items.length,
        remainingDurationSec: Math.max(0, remainingDurationSec),
        budgetExtendedForMandatoryCoverage: extended
      };
    }
  };
}
