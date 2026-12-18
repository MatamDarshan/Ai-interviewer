import crypto from "node:crypto";
import { Prisma, type SessionStatus } from "@prisma/client";
import { CodeEvaluationSchema, CodeRunnerLanguageSchema, VOICE_INTERVIEW_CONSENTS } from "@interviewer/shared-contracts";
import type {
  CreatePhase5SessionRequest,
  InternalEvaluateAnswerRequest,
  InternalEvaluateAnswerResponse,
  InternalGenerateReportRequest,
  InternalGenerateReportResponse,
  InternalPhraseQuestionRequest,
  InternalPhraseQuestionResponse,
  InterviewQuestionFormat,
  InterviewReportDto,
  InterviewSessionDetailDto,
  InterviewSessionLifecycleAction,
  InterviewTurnDto,
  SubmitInterviewAnswerRequest,
  TurnPromptKind,
  UserRole,
  VoiceInterviewAccess
} from "@interviewer/shared-contracts";
import {
  evaluateAnswerWithAiService,
  generateReportWithAiService,
  phraseQuestionWithAiService
} from "../../clients/aiServiceClient.js";
import { getEnv } from "../../config/env.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { sanitizeUntrustedText } from "../../lib/textSanitizer.js";
import { recordAuditLog } from "../audit/audit.service.js";
import type { RequestMeta } from "../auth/auth.service.js";
import {
  createInterviewIntelligenceService,
  type GenerateCompanyQuestionsFn
} from "../interview-intelligence/interviewIntelligence.service.js";
import type { KbHybridRetrieveFn } from "../kb/kbIntelligence.service.js";
import { createResumeQuestionSet } from "./resumeQuestionPlan.js";
import { getCodingChallenge, gradeCodeSubmission } from "./codingChallenge.js";

export type PhraseQuestionFn = (
  payload: Omit<InternalPhraseQuestionRequest, "requestId">,
  correlationId: string
) => Promise<InternalPhraseQuestionResponse>;

export type EvaluateAnswerFn = (
  payload: Omit<InternalEvaluateAnswerRequest, "requestId">,
  correlationId: string
) => Promise<InternalEvaluateAnswerResponse>;

export type GenerateReportFn = (
  payload: Omit<InternalGenerateReportRequest, "requestId">,
  correlationId: string
) => Promise<InternalGenerateReportResponse>;

export interface InterviewSessionDeps {
  phraseQuestionFn?: PhraseQuestionFn;
  evaluateAnswerFn?: EvaluateAnswerFn;
  generateReportFn?: GenerateReportFn;
  generateQuestionsFn?: GenerateCompanyQuestionsFn;
  hybridRetrieveFn?: KbHybridRetrieveFn;
}

const ALLOWED_TRANSITIONS: Record<SessionStatus, SessionStatus[]> = {
  CREATED: ["READY", "CANCELLED", "ABORTED"],
  READY: ["IN_PROGRESS", "PAUSED", "CANCELLED", "ABORTED"],
  ACTIVE: ["IN_PROGRESS", "PAUSED", "INTERRUPTED", "COMPLETED", "INCOMPLETE", "CANCELLED", "FAILED"],
  IN_PROGRESS: ["PAUSED", "INTERRUPTED", "COMPLETED", "INCOMPLETE", "CANCELLED", "FAILED"],
  PAUSED: ["IN_PROGRESS", "INTERRUPTED", "COMPLETED", "INCOMPLETE", "CANCELLED", "FAILED"],
  INTERRUPTED: ["IN_PROGRESS", "COMPLETED", "INCOMPLETE", "CANCELLED", "FAILED"],
  COMPLETED: [],
  INCOMPLETE: [],
  ABORTED: [],
  CANCELLED: [],
  FAILED: []
};

export function assertValidStateTransition(from: SessionStatus, to: SessionStatus): void {
  const allowed = ALLOWED_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new ConflictError(
      `Invalid interview session transition from '${from}' to '${to}' (allowed: ${allowed.join(", ") || "none"})`,
      "INVALID_STATE_TRANSITION"
    );
  }
}

const SOURCE_PRIORITY: Record<string, number> = {
  REPORTED_COMPANY_QUESTION: 0,
  ADAPTED_COMPANY_QUESTION: 1,
  RESUME_PROJECT_QUESTION: 2,
  STANDARD_ROLE_FALLBACK: 3,
  AI_GENERATED_SUGGESTION: 4
};

function toTurnDto(row: {
  id: string;
  sessionId: string;
  turnIndex: number;
  questionItemId: string | null;
  parentTurnId: string | null;
  promptKind: TurnPromptKind;
  questionCategory: InterviewQuestionFormat;
  sourceClassification: InterviewTurnDto["sourceClassification"];
  promptDisplayed: string;
  topicTags: Prisma.JsonValue;
  candidateAnswerText: string | null;
  submittedCodeSnippet: string | null;
  codeSandboxStatus: InterviewTurnDto["codeSandboxStatus"];
  codeEvaluation: Prisma.JsonValue;
  answerStatus: InterviewTurnDto["answerStatus"];
  score: number | null;
  maxScore: number;
  rubricBreakdown: Prisma.JsonValue;
  observedEvidence: Prisma.JsonValue;
  missingSignals: Prisma.JsonValue;
  aiFeedback: string | null;
  evaluationConfidence: number | null;
  evaluationProvider: string | null;
  evaluationError: string | null;
  answeredAt: Date | null;
  createdAt: Date;
}): InterviewTurnDto {
  return {
    id: row.id,
    sessionId: row.sessionId,
    turnIndex: row.turnIndex,
    questionItemId: row.questionItemId,
    parentTurnId: row.parentTurnId,
    promptKind: row.promptKind,
    questionCategory: row.questionCategory,
    sourceClassification: row.sourceClassification,
    promptDisplayed: row.promptDisplayed,
    topicTags: Array.isArray(row.topicTags) ? (row.topicTags as string[]) : [],
    candidateAnswerText: row.candidateAnswerText,
    submittedCodeSnippet: row.submittedCodeSnippet,
    codeSandboxStatus: row.codeSandboxStatus,
    codeEvaluation: CodeEvaluationSchema.safeParse(row.codeEvaluation).data ?? null,
    answerStatus: row.answerStatus,
    score: row.score,
    maxScore: row.maxScore,
    rubricBreakdown: Array.isArray(row.rubricBreakdown)
      ? (row.rubricBreakdown as InterviewTurnDto["rubricBreakdown"])
      : [],
    observedEvidence: Array.isArray(row.observedEvidence) ? (row.observedEvidence as string[]) : [],
    missingSignals: Array.isArray(row.missingSignals) ? (row.missingSignals as string[]) : [],
    aiFeedback: row.aiFeedback,
    evaluationConfidence: row.evaluationConfidence,
    evaluationProvider: row.evaluationProvider,
    evaluationError: row.evaluationError,
    answeredAt: row.answeredAt ? row.answeredAt.toISOString() : null,
    createdAt: row.createdAt.toISOString()
  };
}

function toReportDto(row: {
  id: string;
  sessionId: string;
  completionStatus: string;
  summary: string;
  overallScore: number;
  maxPossibleScore: number;
  topicCoverage: Prisma.JsonValue;
  observedStrengths: Prisma.JsonValue;
  aiFeedbackInsights: Prisma.JsonValue;
  improvementAreas: Prisma.JsonValue;
  technicalSkillsAssessment: Prisma.JsonValue;
  companyRoleGaps: Prisma.JsonValue;
  recommendedLearningTopics: Prisma.JsonValue;
  questionAssessments: Prisma.JsonValue;
  provenanceNote: string;
  providerUsed: string;
  generatedAt: Date;
}): InterviewReportDto {
  return {
    id: row.id,
    sessionId: row.sessionId,
    completionStatus: row.completionStatus === "COMPLETED" ? "COMPLETED" : "INCOMPLETE",
    summary: row.summary,
    overallScore: row.overallScore,
    maxPossibleScore: row.maxPossibleScore,
    topicCoverage: row.topicCoverage as InterviewReportDto["topicCoverage"],
    observedStrengths: Array.isArray(row.observedStrengths) ? (row.observedStrengths as string[]) : [],
    aiFeedbackInsights: Array.isArray(row.aiFeedbackInsights)
      ? (row.aiFeedbackInsights as string[])
      : [],
    improvementAreas: Array.isArray(row.improvementAreas) ? (row.improvementAreas as string[]) : [],
    technicalSkillsAssessment: Array.isArray(row.technicalSkillsAssessment)
      ? (row.technicalSkillsAssessment as InterviewReportDto["technicalSkillsAssessment"])
      : [],
    companyRoleGaps: Array.isArray(row.companyRoleGaps) ? (row.companyRoleGaps as string[]) : [],
    recommendedLearningTopics: Array.isArray(row.recommendedLearningTopics)
      ? (row.recommendedLearningTopics as string[])
      : [],
    questionAssessments: Array.isArray(row.questionAssessments)
      ? (row.questionAssessments as InterviewReportDto["questionAssessments"])
      : [],
    provenanceNote: row.provenanceNote,
    providerUsed: row.providerUsed,
    generatedAt: row.generatedAt.toISOString()
  };
}

async function fetchFullSessionOrThrow(sessionId: string) {
  const row = await prisma.interviewSession.findUnique({
    where: { id: sessionId },
    include: {
      candidate: { select: { userId: true } },
      company: { select: { slug: true, name: true, isSynthetic: true } },
      jobRole: { select: { normalizedRole: true, title: true } },
      questionSet: { include: { items: { orderBy: { orderIndex: "asc" } } } },
      turns: { orderBy: { turnIndex: "asc" } },
      report: true
    }
  });
  if (!row) {
    throw new NotFoundError(`Interview session '${sessionId}' not found`);
  }
  return row;
}

function formatSessionDetail(
  row: Awaited<ReturnType<typeof fetchFullSessionOrThrow>>
): InterviewSessionDetailDto {
  const mandatoryTopics = Array.isArray(row.mandatoryTopics)
    ? (row.mandatoryTopics as string[])
    : [];
  const coveredTopics = Array.isArray(row.coveredTopics) ? (row.coveredTopics as string[]) : [];
  const coveredSet = new Set(coveredTopics);
  const uncoveredMandatoryTopics = mandatoryTopics.filter((t) => !coveredSet.has(t));

  const currentItem =
    row.currentQuestionItemId && row.questionSet
      ? row.questionSet.items.find((i) => i.id === row.currentQuestionItemId)
      : undefined;
  const currentTurn = row.turns.find((turn) => turn.turnIndex === row.currentTurnIndex);

  return {
    id: row.id,
    candidateId: row.candidateId,
    resumeId: row.resumeId,
    companyId: row.companyId,
    jobRoleId: row.jobRoleId,
    questionSetId: row.questionSetId,
    company: row.company,
    role: row.jobRole,
    mode: row.companyId ? "COMPANY" : "RESUME",
    status: row.status,
    estimatedDurationSec: row.estimatedDurationSec,
    elapsedActiveSec: row.elapsedActiveSec,
    extensionSec: row.extensionSec,
    targetQuestionCount: row.targetQuestionCount,
    maxFollowUpsPerQuestion: row.maxFollowUpsPerQuestion,
    mandatoryTopics,
    coveredTopics,
    uncoveredMandatoryTopics,
    currentTurnIndex: row.currentTurnIndex,
    currentPromptKind: row.currentPromptKind,
    currentPromptText: row.currentPromptText,
    codingChallenge: currentTurn && currentTurn.candidateAnswerText === null
      ? getCodingChallenge(currentTurn)
      : null,
    currentQuestionMeta: currentItem
      ? {
          questionItemId: currentItem.id,
          questionCategory: currentItem.questionCategory,
          sourceClassification: currentItem.sourceClassification,
          reliabilityTier: currentItem.reliabilityTier,
          confidenceScore: currentItem.confidenceScore,
          sourceUrl: currentItem.sourceUrl,
          sourceTitle: currentItem.sourceTitle,
          starterCode: currentItem.starterCode,
          language: currentItem.language
        }
      : null,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    pausedAt: row.pausedAt ? row.pausedAt.toISOString() : null,
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    incompletionReason: row.incompletionReason,
    version: row.version,
    turns: row.turns.map(toTurnDto),
    report: row.report ? toReportDto(row.report) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function assertSessionAccess(params: {
  sessionUserId: string;
  actorUserId: string;
  actorRole: UserRole;
}): void {
  if (params.actorRole === "CANDIDATE" && params.sessionUserId !== params.actorUserId) {
    throw new ForbiddenError("You can only access your own interview sessions");
  }
}

async function getMissingVoiceConsents(candidateId: string, sessionId: string) {
  const latest = await Promise.all(VOICE_INTERVIEW_CONSENTS.map((consentType) =>
    prisma.candidateConsent.findFirst({
      where: { candidateId, consentType, OR: [{ sessionId: null }, { sessionId }] },
      orderBy: [{ grantedAt: "desc" }, { id: "desc" }],
      select: { granted: true }
    })
  ));
  return VOICE_INTERVIEW_CONSENTS.filter((_, index) => latest[index]?.granted !== true);
}

export function createInterviewSessionService(deps: InterviewSessionDeps = {}) {
  const phraseQuestionFn = deps.phraseQuestionFn ?? phraseQuestionWithAiService;
  const evaluateAnswerFn = deps.evaluateAnswerFn ?? evaluateAnswerWithAiService;
  const generateReportFn = deps.generateReportFn ?? generateReportWithAiService;
  const phase4bService = createInterviewIntelligenceService({
    generateQuestionsFn: deps.generateQuestionsFn,
    hybridRetrieveFn: deps.hybridRetrieveFn
  });

  async function safePhrasePrompt(
    payload: Omit<InternalPhraseQuestionRequest, "requestId">,
    correlationId: string
  ): Promise<string> {
    try {
      const res = await phraseQuestionFn(payload, correlationId);
      return res.phrasedPrompt;
    } catch (err) {
      logger.warn({ err, correlationId }, "Question phrasing failed; using base prompt deterministically");
      return payload.basePrompt;
    }
  }

  async function persistReportForSession(
    sessionId: string,
    correlationId: string
  ): Promise<InterviewReportDto> {
    const row = await fetchFullSessionOrThrow(sessionId);
    if (row.report) {
      return toReportDto(row.report);
    }

    const mandatoryTopics = Array.isArray(row.mandatoryTopics)
      ? (row.mandatoryTopics as string[])
      : [];
    const coveredTopics = Array.isArray(row.coveredTopics) ? (row.coveredTopics as string[]) : [];
    const coveredSet = new Set(coveredTopics);
    const uncoveredMandatoryTopics = mandatoryTopics.filter((t) => !coveredSet.has(t));

    // Strict business rule: never label an incomplete session COMPLETED
    const completionStatus: "COMPLETED" | "INCOMPLETE" =
      row.status === "COMPLETED" && uncoveredMandatoryTopics.length === 0
        ? "COMPLETED"
        : "INCOMPLETE";

    const reportTurnsInput = row.turns.map((t) => ({
      turnIndex: t.turnIndex,
      questionCategory: t.questionCategory,
      sourceClassification: t.sourceClassification,
      promptDisplayed: t.promptDisplayed,
      topicTags: Array.isArray(t.topicTags) ? (t.topicTags as string[]) : [],
      candidateAnswerText: t.candidateAnswerText,
      answerStatus: t.answerStatus,
      score: t.score,
      maxScore: t.maxScore,
      observedEvidence: Array.isArray(t.observedEvidence) ? (t.observedEvidence as string[]) : [],
      missingSignals: Array.isArray(t.missingSignals) ? (t.missingSignals as string[]) : [],
      aiFeedback: t.aiFeedback
    }));

    let aiReport: InternalGenerateReportResponse;
    try {
      aiReport = await generateReportFn(
        {
          sessionId: row.id,
          companyName: row.company?.name ?? "Resume-only practice (no company)",
          roleTitle: row.jobRole?.title ?? "Project and technology discussion (no target role)",
          completionStatus,
          incompletionReason: row.incompletionReason,
          mandatoryTopics,
          coveredTopics,
          uncoveredMandatoryTopics,
          elapsedActiveSec: row.elapsedActiveSec,
          estimatedDurationSec: row.estimatedDurationSec,
          extensionSec: row.extensionSec,
          turns: reportTurnsInput
        },
        correlationId
      );
    } catch (err) {
      logger.warn({ err, sessionId, correlationId }, "AI report synthesizer unavailable; building deterministic fallback report");
      const evaluated = reportTurnsInput.filter((t) => t.score !== null);
      const total = evaluated.reduce((acc, t) => acc + (t.score ?? 0), 0);
      const maxTot = reportTurnsInput.reduce((acc, t) => acc + t.maxScore, 0);
      aiReport = {
        requestId: crypto.randomUUID(),
        summary: `${completionStatus} interview report (${total}/${maxTot}).`,
        overallScore: Number(total.toFixed(2)),
        maxPossibleScore: Number(maxTot.toFixed(2)),
        observedStrengths: reportTurnsInput
          .flatMap((t) => t.observedEvidence)
          .slice(0, 5),
        aiFeedbackInsights: [
          "Report aggregated deterministically due to AI report service unavailability."
        ],
        improvementAreas: uncoveredMandatoryTopics.map((u) => `Uncovered mandatory topic: ${u}`),
        technicalSkillsAssessment: mandatoryTopics.map((topic) => ({
          topic,
          scoreRatio: null,
          status: coveredSet.has(topic) ? "PARTIAL" : "UNCOVERED",
          observedEvidence: []
        })),
        companyRoleGaps: uncoveredMandatoryTopics.map((u) => `Missing coverage: ${u}`),
        recommendedLearningTopics: uncoveredMandatoryTopics,
        providerUsed: "deterministic-fallback",
        llmUsed: false
      };
    }

    const questionAssessments = reportTurnsInput.map((t, index) => ({
      turnIndex: t.turnIndex,
      questionCategory: t.questionCategory,
      sourceClassification: t.sourceClassification,
      promptDisplayed: t.promptDisplayed,
      candidateAnswerText: t.candidateAnswerText,
      answerStatus: t.answerStatus,
      score: t.score,
      maxScore: t.maxScore,
      observedEvidence: t.observedEvidence,
      missingSignals: t.missingSignals,
      aiFeedback: t.aiFeedback,
      codeEvaluation: CodeEvaluationSchema.safeParse(row.turns[index]?.codeEvaluation).data ?? null
    }));

    const created = await prisma.interviewReport.upsert({
      where: { sessionId: row.id },
      update: {},
      create: {
        sessionId: row.id,
        completionStatus,
        summary: aiReport.summary,
        overallScore: aiReport.overallScore,
        maxPossibleScore: aiReport.maxPossibleScore,
        topicCoverage: {
          mandatoryTopics,
          coveredTopics,
          uncoveredMandatoryTopics
        } as Prisma.InputJsonValue,
        observedStrengths: aiReport.observedStrengths as Prisma.InputJsonValue,
        aiFeedbackInsights: aiReport.aiFeedbackInsights as Prisma.InputJsonValue,
        improvementAreas: aiReport.improvementAreas as Prisma.InputJsonValue,
        technicalSkillsAssessment: aiReport.technicalSkillsAssessment as Prisma.InputJsonValue,
        companyRoleGaps: aiReport.companyRoleGaps as Prisma.InputJsonValue,
        recommendedLearningTopics: aiReport.recommendedLearningTopics as Prisma.InputJsonValue,
        questionAssessments: questionAssessments as Prisma.InputJsonValue,
        provenanceNote:
          "Observed evidence excerpts reflect verbatim or verified segments from recorded candidate answers; AI insights are separately labeled evaluation commentary.",
        providerUsed: aiReport.providerUsed
      }
    });

    return toReportDto(created);
  }

  return {
    async createAndPrepareSession(params: {
      input: CreatePhase5SessionRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<InterviewSessionDetailDto> {
      const env = getEnv();
      const correlationId = params.meta.correlationId ?? crypto.randomUUID();

      // Reuse Phase 4B intelligence generator or attach verified existing questionSetId
      const questionSet = params.input.mode === "RESUME"
        ? await createResumeQuestionSet(params.input, params.actorUserId, params.actorRole)
        : params.input.questionSetId
        ? await phase4bService.getQuestionSetById({
            questionSetId: params.input.questionSetId,
            actorUserId: params.actorUserId,
            actorRole: params.actorRole
          })
        : await phase4bService.generateQuestionSet({
            input: {
              resumeId: params.input.resumeId,
              companySlug: params.input.companySlug!,
              roleNormalized: params.input.roleNormalized!,
              roundType: params.input.roundType,
              targetDurationSec: params.input.targetDurationSec,
              targetQuestionCount: params.input.targetQuestionCount,
              mandatoryTopics: params.input.mandatoryTopics,
              categories: params.input.categories,
              preferReportedQuestions: true,
              includeAiSynthesis: params.input.includeAiSynthesis,
              includeSyntheticCompanyData: true
            },
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            meta: params.meta
          });

      const resume = await prisma.resume.findUniqueOrThrow({
        where: { id: questionSet.resumeId },
        select: { candidateId: true }
      });
      if (questionSet.resumeId !== params.input.resumeId || (params.input.mode === "COMPANY" &&
          (questionSet.company?.slug !== params.input.companySlug || questionSet.role?.normalizedRole !== params.input.roleNormalized))) {
        throw new BadRequestError("The question set must match the selected resume, company and role");
      }
      const company = questionSet.company ? await prisma.company.findUniqueOrThrow({
        where: { slug: questionSet.company.slug }, select: { id: true }
      }) : null;
      const role = company && questionSet.role ? await prisma.jobRole.findUniqueOrThrow({
        where: { companyId_normalizedRole: { companyId: company.id, normalizedRole: questionSet.role.normalizedRole } },
        select: { id: true, normalizedRole: true }
      }) : null;

      const retentionExpiresAt = new Date(
        Date.now() + env.TRANSCRIPT_RETENTION_DAYS * 24 * 60 * 60 * 1000
      );

      const session = await prisma.$transaction(async (tx) => {
        const created = await tx.interviewSession.create({
          data: {
            candidateId: resume.candidateId,
            resumeId: questionSet.resumeId,
            companyId: company?.id ?? null,
            jobRoleId: role?.id ?? null,
            questionSetId: questionSet.id,
            status: "CREATED",
            customJobDescription: params.input.customJobDescription
              ? sanitizeUntrustedText(params.input.customJobDescription).sanitizedText
              : null,
            estimatedDurationSec: params.input.targetDurationSec,
            targetQuestionCount: questionSet.targetQuestionCount,
            maxFollowUpsPerQuestion: params.input.maxFollowUpsPerQuestion,
            mandatoryTopics: questionSet.mandatoryTopics as Prisma.InputJsonValue,
            coveredTopics: [] as Prisma.InputJsonValue,
            planSnapshot: {
              usedFallbackStrategy: questionSet.usedFallbackStrategy,
              fallbackReason: questionSet.fallbackReason,
              itemCount: questionSet.items.length
            } as Prisma.InputJsonValue,
            retentionExpiresAt
          }
        });

        await tx.interviewStateEvent.create({
          data: {
            sessionId: created.id,
            fromStatus: null,
            toStatus: "CREATED",
            triggerAction: "CREATE_SESSION",
            actorUserId: params.actorUserId
          }
        });

        const readyRow = await tx.interviewSession.update({
          where: { id: created.id },
          data: {
            status: "READY",
            version: { increment: 1 }
          }
        });

        await tx.interviewStateEvent.create({
          data: {
            sessionId: created.id,
            fromStatus: "CREATED",
            toStatus: "READY",
            triggerAction: "PREPARE_QUESTION_PLAN",
            actorUserId: params.actorUserId,
            metadata: { questionSetId: questionSet.id, itemCount: questionSet.items.length }
          }
        });

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "INTERVIEW_SESSION_CREATE",
            resourceType: "InterviewSession",
            resourceId: readyRow.id,
            ipAddress: params.meta.ipAddress,
            correlationId,
            metadata: {
              mode: params.input.mode,
              companySlug: questionSet.company?.slug ?? null,
              roleNormalized: role?.normalizedRole ?? null,
              questionSetId: questionSet.id
            }
          },
          tx
        );

        return readyRow;
      });

      const full = await fetchFullSessionOrThrow(session.id);
      return formatSessionDetail(full);
    },

    async listSessions(params: { actorUserId: string; actorRole: UserRole }) {
      const rows = await prisma.interviewSession.findMany({
        where:
          params.actorRole === "ADMIN" || params.actorRole === "REVIEWER"
            ? {}
            : { candidate: { userId: params.actorUserId } },
        orderBy: { createdAt: "desc" },
        take: 25,
        include: {
          candidate: { select: { userId: true } },
          company: { select: { slug: true, name: true, isSynthetic: true } },
          jobRole: { select: { normalizedRole: true, title: true } },
          questionSet: { include: { items: { orderBy: { orderIndex: "asc" } } } },
          turns: { orderBy: { turnIndex: "asc" } },
          report: true
        }
      });
      return rows.map(formatSessionDetail);
    },

    async getSessionById(params: {
      sessionId: string;
      actorUserId: string;
      actorRole: UserRole;
    }): Promise<InterviewSessionDetailDto> {
      const row = await fetchFullSessionOrThrow(params.sessionId);
      assertSessionAccess({
        sessionUserId: row.candidate.userId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole
      });
      return formatSessionDetail(row);
    },

    async startSession(params: {
      sessionId: string;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<InterviewSessionDetailDto> {
      const correlationId = params.meta.correlationId ?? crypto.randomUUID();
      const row = await fetchFullSessionOrThrow(params.sessionId);
      assertSessionAccess({
        sessionUserId: row.candidate.userId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole
      });
      assertValidStateTransition(row.status, "IN_PROGRESS");

      const firstItem = [...(row.questionSet?.items ?? [])].sort((a, b) => {
        const aP = SOURCE_PRIORITY[a.sourceClassification] ?? 9;
        const bP = SOURCE_PRIORITY[b.sourceClassification] ?? 9;
        return aP !== bP ? aP - bP : a.orderIndex - b.orderIndex;
      })[0];

      if (!firstItem) {
        throw new ConflictError("Cannot start session without prepared question items");
      }

      const phrased = await safePhrasePrompt(
        {
          companyName: row.company?.name ?? "Resume-only practice (no company)",
          roleTitle: row.jobRole?.title ?? "Project and technology discussion (no target role)",
          questionCategory: firstItem.questionCategory,
          promptKind: "PRIMARY_QUESTION",
          basePrompt: firstItem.prompt,
          previousAnswerSummary: null,
          missingSignals: [],
          requestedAssistance: "NONE"
        },
        correlationId
      );

      const now = new Date();
      await prisma.$transaction(async (tx) => {
        const updated = await tx.interviewSession.updateMany({
          where: { id: row.id, version: row.version },
          data: {
            status: "IN_PROGRESS",
            startedAt: row.startedAt ?? now,
            lastResumedAt: now,
            lastActivityAt: now,
            currentQuestionItemId: firstItem.id,
            currentPromptKind: "PRIMARY_QUESTION",
            currentPromptText: phrased,
            currentTurnIndex: 1,
            version: { increment: 1 }
          }
        });
        if (updated.count !== 1) {
          throw new ConflictError("Concurrent modification while starting interview session");
        }

        await tx.interviewTurn.create({
          data: {
            sessionId: row.id,
            turnIndex: 1,
            questionItemId: firstItem.id,
            promptKind: "PRIMARY_QUESTION",
            questionCategory: firstItem.questionCategory,
            sourceClassification: firstItem.sourceClassification,
            promptDisplayed: phrased,
            topicTags: firstItem.topicTags as Prisma.InputJsonValue,
            codeSandboxStatus:
              firstItem.questionCategory === "CODING" || firstItem.questionCategory === "DEBUGGING"
                ? "SKIPPED_TEXT_ONLY"
                : "NOT_APPLICABLE"
          }
        });

        await tx.interviewStateEvent.create({
          data: {
            sessionId: row.id,
            fromStatus: row.status,
            toStatus: "IN_PROGRESS",
            triggerAction: "START_SESSION",
            actorUserId: params.actorUserId
          }
        });
      });

      return formatSessionDetail(await fetchFullSessionOrThrow(row.id));
    },

    async pauseSession(params: {
      sessionId: string;
      input: InterviewSessionLifecycleAction;
      actorUserId: string;
      actorRole: UserRole;
    }): Promise<InterviewSessionDetailDto> {
      const row = await fetchFullSessionOrThrow(params.sessionId);
      assertSessionAccess({
        sessionUserId: row.candidate.userId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole
      });
      assertValidStateTransition(row.status, "PAUSED");

      const now = new Date();
      const deltaSec = row.lastResumedAt
        ? Math.max(0, Math.floor((now.getTime() - row.lastResumedAt.getTime()) / 1000))
        : 0;
      const elapsedActiveSec = Math.max(
        row.elapsedActiveSec + deltaSec,
        params.input.clientElapsedSec ?? 0
      );

      await prisma.$transaction(async (tx) => {
        const res = await tx.interviewSession.updateMany({
          where: { id: row.id, version: row.version },
          data: {
            status: "PAUSED",
            pausedAt: now,
            elapsedActiveSec,
            lastActivityAt: now,
            version: { increment: 1 }
          }
        });
        if (res.count !== 1) {
          throw new ConflictError("Concurrent modification while pausing session");
        }
        await tx.interviewStateEvent.create({
          data: {
            sessionId: row.id,
            fromStatus: row.status,
            toStatus: "PAUSED",
            triggerAction: "PAUSE_SESSION",
            reason: params.input.reason ?? null,
            elapsedActiveSec,
            extensionSec: row.extensionSec,
            actorUserId: params.actorUserId
          }
        });
      });

      return formatSessionDetail(await fetchFullSessionOrThrow(row.id));
    },

    async resumeSession(params: {
      sessionId: string;
      input: InterviewSessionLifecycleAction;
      actorUserId: string;
      actorRole: UserRole;
    }): Promise<InterviewSessionDetailDto> {
      const row = await fetchFullSessionOrThrow(params.sessionId);
      assertSessionAccess({
        sessionUserId: row.candidate.userId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole
      });
      assertValidStateTransition(row.status, "IN_PROGRESS");

      const now = new Date();
      await prisma.$transaction(async (tx) => {
        const res = await tx.interviewSession.updateMany({
          where: { id: row.id, version: row.version },
          data: {
            status: "IN_PROGRESS",
            pausedAt: null,
            lastResumedAt: now,
            lastActivityAt: now,
            version: { increment: 1 }
          }
        });
        if (res.count !== 1) {
          throw new ConflictError("Concurrent modification while resuming session");
        }
        await tx.interviewStateEvent.create({
          data: {
            sessionId: row.id,
            fromStatus: row.status,
            toStatus: "IN_PROGRESS",
            triggerAction: "RESUME_SESSION",
            reason: params.input.reason ?? null,
            elapsedActiveSec: row.elapsedActiveSec,
            extensionSec: row.extensionSec,
            actorUserId: params.actorUserId
          }
        });
      });

      return formatSessionDetail(await fetchFullSessionOrThrow(row.id));
    },

    async cancelSession(params: {
      sessionId: string;
      input: InterviewSessionLifecycleAction;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<InterviewSessionDetailDto> {
      const row = await fetchFullSessionOrThrow(params.sessionId);
      assertSessionAccess({
        sessionUserId: row.candidate.userId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole
      });
      assertValidStateTransition(row.status, "CANCELLED");

      const now = new Date();
      await prisma.$transaction(async (tx) => {
        const res = await tx.interviewSession.updateMany({
          where: { id: row.id, version: row.version },
          data: {
            status: "CANCELLED",
            endedAt: now,
            incompletionReason: params.input.reason ?? "Cancelled before completion.",
            lastActivityAt: now,
            version: { increment: 1 }
          }
        });
        if (res.count !== 1) {
          throw new ConflictError("Concurrent modification while cancelling session");
        }
        await tx.interviewStateEvent.create({
          data: {
            sessionId: row.id,
            fromStatus: row.status,
            toStatus: "CANCELLED",
            triggerAction: "CANCEL_SESSION",
            reason: params.input.reason ?? "Cancelled by user",
            elapsedActiveSec: row.elapsedActiveSec,
            extensionSec: row.extensionSec,
            actorUserId: params.actorUserId
          }
        });
        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "INTERVIEW_SESSION_CANCEL",
            resourceType: "InterviewSession",
            resourceId: row.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId
          },
          tx
        );
      });

      return formatSessionDetail(await fetchFullSessionOrThrow(row.id));
    },

    async completeSession(params: {
      sessionId: string;
      input: InterviewSessionLifecycleAction;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<InterviewSessionDetailDto> {
      const correlationId = params.meta.correlationId ?? crypto.randomUUID();
      const row = await fetchFullSessionOrThrow(params.sessionId);
      assertSessionAccess({
        sessionUserId: row.candidate.userId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole
      });

      const mandatoryTopics = Array.isArray(row.mandatoryTopics)
        ? (row.mandatoryTopics as string[])
        : [];
      const coveredTopics = Array.isArray(row.coveredTopics) ? (row.coveredTopics as string[]) : [];
      const coveredSet = new Set(coveredTopics);
      const uncovered = mandatoryTopics.filter((t) => !coveredSet.has(t));

      // Deterministic enforcement: NEVER mark COMPLETED while mandatory topics are uncovered
      const targetStatus: SessionStatus = uncovered.length === 0 ? "COMPLETED" : "INCOMPLETE";
      assertValidStateTransition(row.status, targetStatus);

      const now = new Date();
      const elapsedActiveSec = Math.max(
        row.elapsedActiveSec,
        params.input.clientElapsedSec ?? row.elapsedActiveSec
      );
      const incompletionReason =
        targetStatus === "INCOMPLETE"
          ? `Mandatory topics uncovered: ${uncovered.join(", ")}`
          : null;

      await prisma.$transaction(async (tx) => {
        const res = await tx.interviewSession.updateMany({
          where: { id: row.id, version: row.version },
          data: {
            status: targetStatus,
            endedAt: now,
            elapsedActiveSec,
            incompletionReason,
            lastActivityAt: now,
            version: { increment: 1 }
          }
        });
        if (res.count !== 1) {
          throw new ConflictError("Concurrent modification while completing session");
        }
        await tx.interviewStateEvent.create({
          data: {
            sessionId: row.id,
            fromStatus: row.status,
            toStatus: targetStatus,
            triggerAction: "COMPLETE_SESSION",
            reason: incompletionReason ?? "All mandatory topics covered.",
            elapsedActiveSec,
            extensionSec: row.extensionSec,
            actorUserId: params.actorUserId
          }
        });
        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action:
              targetStatus === "COMPLETED"
                ? "INTERVIEW_SESSION_COMPLETE"
                : "INTERVIEW_SESSION_MARKED_INCOMPLETE",
            resourceType: "InterviewSession",
            resourceId: row.id,
            ipAddress: params.meta.ipAddress,
            correlationId,
            metadata: { targetStatus, uncoveredMandatoryTopics: uncovered }
          },
          tx
        );
      });

      await persistReportForSession(row.id, correlationId);
      return formatSessionDetail(await fetchFullSessionOrThrow(row.id));
    },

    async submitAnswer(params: {
      sessionId: string;
      input: SubmitInterviewAnswerRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<{ session: InterviewSessionDetailDto; duplicateIgnored: boolean }> {
      const correlationId = params.meta.correlationId ?? crypto.randomUUID();
      const row = await fetchFullSessionOrThrow(params.sessionId);
      assertSessionAccess({
        sessionUserId: row.candidate.userId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole
      });

      // 1. Idempotency check BEFORE transition validation (returns safely on replay)
      const duplicateTurn = row.turns.find(
        (t) => t.id === params.input.idempotencyKey || false
      );
      const existingIdempotent = await prisma.interviewTurn.findUnique({
        where: {
          sessionId_idempotencyKey: {
            sessionId: row.id,
            idempotencyKey: params.input.idempotencyKey
          }
        }
      });
      if (existingIdempotent || duplicateTurn) {
        return { session: formatSessionDetail(row), duplicateIgnored: true };
      }

      if (row.status !== "IN_PROGRESS" && row.status !== "ACTIVE") {
        throw new ConflictError(
          `Cannot submit answer while session is in state '${row.status}'`
        );
      }

      const activeTurn = row.turns.find((t) => t.turnIndex === row.currentTurnIndex);
      if (!activeTurn || activeTurn.candidateAnswerText !== null) {
        throw new ConflictError("No open unanswered turn available in session");
      }
      if (params.input.turnId && params.input.turnId !== activeTurn.id) {
        throw new ConflictError("The submitted answer belongs to a previous turn", "STALE_INTERVIEW_TURN");
      }
      const assertVoiceConsent = async () => {
        if (params.actorUserId !== row.candidate.userId ||
          (await getMissingVoiceConsents(row.candidateId, row.id)).length > 0) {
          throw new ForbiddenError("Microphone streaming and transcript retention consent are required for voice answers", "VOICE_CONSENT_REQUIRED");
        }
      };
      const isVoiceAnswer = params.input.answerMode === "VOICE";
      if (isVoiceAnswer) await assertVoiceConsent();

      const sanitizedAnswer = sanitizeUntrustedText(params.input.answerText).sanitizedText;
      const sanitizedCode = params.input.codeSnippet ?? null;
      const challenge = getCodingChallenge(activeTurn);
      const language = CodeRunnerLanguageSchema.safeParse(params.input.codeLanguage);
      let codeEvaluation;
      if (challenge) {
        if (!sanitizedCode?.trim() || !language.success || Buffer.byteLength(sanitizedCode) > 100_000) {
          throw new BadRequestError("Submit a program in Python, C, C++, Java, or JavaScript for this exercise", "CODING_SUBMISSION_REQUIRED");
        }
        codeEvaluation = await gradeCodeSubmission({
          challenge, turnId: activeTurn.id, language: language.data, source: sanitizedCode
        });
        if (isVoiceAnswer) await assertVoiceConsent();
      }
      const sandboxStatus = codeEvaluation
        ? codeEvaluation.tests ? "COMPLETED" : "UNAVAILABLE"
        : sanitizedCode ? "PENDING_SANDBOX_PHASE6" : activeTurn.codeSandboxStatus;

      const now = new Date();
      const deltaSec = row.lastResumedAt
        ? Math.max(0, Math.floor((now.getTime() - row.lastResumedAt.getTime()) / 1000))
        : 0;
      const elapsedActiveSec = Math.max(
        row.elapsedActiveSec + deltaSec,
        params.input.clientElapsedSec ?? 0
      );

      // 2. Persist candidate answer IMMEDIATELY before calling AI evaluator (zero answer loss on timeout/failure)
      const recorded = await prisma.interviewTurn.updateMany({
        where: {
          id: activeTurn.id,
          candidateAnswerText: null,
          session: { version: row.version }
        },
        data: {
          idempotencyKey: params.input.idempotencyKey,
          candidateAnswerText: sanitizedAnswer,
          submittedCodeSnippet: sanitizedCode,
          codeLanguage: params.input.codeLanguage ?? null,
          codeSandboxStatus: sandboxStatus,
          codeEvaluation,
          answerStatus: "RECORDED",
          answeredAt: now
        }
      });
      if (!recorded.count) {
        const latest = await fetchFullSessionOrThrow(row.id);
        if (latest.turns.some((turn) => turn.idempotencyKey === params.input.idempotencyKey)) {
          return { session: formatSessionDetail(latest), duplicateIgnored: true };
        }
        throw new ConflictError("The interview changed while the answer was being submitted", "STALE_INTERVIEW_TURN");
      }

      const currentItem = row.questionSet?.items.find((i) => i.id === activeTurn.questionItemId);
      const fallbackRubric = {
        maxScore: 10,
        passingScore: 6,
        criteria: [
          {
            criterion: "Technical Correctness & Reasoning",
            weight: 1,
            requiredSignals: ["clear technical explanation"],
            redFlags: []
          }
        ]
      };

      // 3. Evaluate answer via AI service; survive provider failures cleanly
      let evalResult: InternalEvaluateAnswerResponse | null = null;
      let evalErrorMsg: string | null = null;
      try {
        evalResult = await evaluateAnswerFn(
          {
            companyName: row.company?.name ?? "Resume-only practice (no company)",
            roleTitle: row.jobRole?.title ?? "Project and technology discussion (no target role)",
            questionCategory: activeTurn.questionCategory,
            questionPrompt: activeTurn.promptDisplayed,
            expectedAnswerSummary:
              (currentItem?.expectedAnswer as { summary?: string } | undefined)?.summary ??
              "Demonstrate structured technical reasoning.",
            expectedKeyPoints:
              (currentItem?.expectedAnswer as { keyPoints?: string[] } | undefined)?.keyPoints ?? [],
            evaluationRubric:
              (currentItem?.evaluationRubric as InternalEvaluateAnswerRequest["evaluationRubric"]) ??
              fallbackRubric,
            evidenceRequirements: Array.isArray(currentItem?.evidenceRequirements)
              ? (currentItem!.evidenceRequirements as string[])
              : [],
            candidateAnswerText: sanitizedAnswer,
            codeSnippet: challenge ? null : sanitizedCode,
            codeLanguage: challenge ? null : params.input.codeLanguage ?? null
          },
          correlationId
        );
      } catch (err) {
        evalErrorMsg = err instanceof Error ? err.message : "Evaluation provider failure";
        logger.warn({ err, sessionId: row.id, turnId: activeTurn.id }, "Answer evaluation failed; marking EVALUATION_DEGRADED without losing answer");
      }

      await prisma.interviewTurn.update({
        where: { id: activeTurn.id },
        data: evalResult
          ? {
              answerStatus: "EVALUATED",
              score: evalResult.score,
              maxScore: evalResult.maxScore,
              rubricBreakdown: evalResult.rubricBreakdown as unknown as Prisma.InputJsonValue,
              observedEvidence: evalResult.observedEvidence as Prisma.InputJsonValue,
              missingSignals: evalResult.missingSignals as Prisma.InputJsonValue,
              aiFeedback: evalResult.aiFeedback,
              evaluationConfidence: evalResult.confidenceScore,
              evaluationProvider: evalResult.providerUsed
            }
          : {
              answerStatus: "EVALUATION_DEGRADED",
              evaluationError: evalErrorMsg,
              evaluationProvider: "unavailable"
            }
      });

      // 4. Deterministic Progression Rules (outside LLM)
      const rootQuestionItemId = activeTurn.questionItemId;
      const followUpsUsedForItem = row.turns.filter(
        (t) =>
          t.questionItemId === rootQuestionItemId && t.promptKind !== "PRIMARY_QUESTION"
      ).length;

      const wantsFollowUp =
        params.input.requestAssistance !== "NONE" ||
        (evalResult !== null &&
          evalResult.recommendedAction !== "ADVANCE");

      const canFollowUp =
        wantsFollowUp &&
        currentItem !== undefined &&
        followUpsUsedForItem < row.maxFollowUpsPerQuestion;

      const mandatoryTopics = Array.isArray(row.mandatoryTopics)
        ? (row.mandatoryTopics as string[])
        : [];
      const existingCovered = new Set(
        Array.isArray(row.coveredTopics) ? (row.coveredTopics as string[]) : []
      );

      if (canFollowUp && currentItem) {
        const nextKind: TurnPromptKind =
          params.input.requestAssistance === "HINT" || evalResult?.recommendedAction === "OFFER_HINT"
            ? "HINT"
            : params.input.requestAssistance === "CLARIFICATION"
              ? "CLARIFICATION"
              : "FOLLOW_UP";

        const followUps = Array.isArray(currentItem.adaptiveFollowUps)
          ? (currentItem.adaptiveFollowUps as Array<{
              triggerCondition: string;
              prompt: string;
            }>)
          : [];
        const matchedTemplate =
          evalResult?.recommendedAction === "FOLLOW_UP_DEEPEN"
            ? followUps.find((f) => f.triggerCondition === "IF_STRONG_PROBE_DEEPER")
            : followUps.find((f) => f.triggerCondition === "IF_VAGUE") ?? followUps[0];

        const baseFollowUpPrompt =
          nextKind === "FOLLOW_UP" && matchedTemplate
            ? matchedTemplate.prompt
            : currentItem.prompt;

        const phrasedFollowUp = await safePhrasePrompt(
          {
            companyName: row.company?.name ?? "Resume-only practice (no company)",
            roleTitle: row.jobRole?.title ?? "Project and technology discussion (no target role)",
            questionCategory: currentItem.questionCategory,
            promptKind: nextKind,
            basePrompt: baseFollowUpPrompt,
            previousAnswerSummary: sanitizedAnswer.slice(0, 400),
            missingSignals: evalResult?.missingSignals ?? [],
            requestedAssistance: params.input.requestAssistance
          },
          correlationId
        );

        const nextTurnIdx = activeTurn.turnIndex + 1;
        await prisma.$transaction(async (tx) => {
          const upd = await tx.interviewSession.updateMany({
            where: { id: row.id, version: row.version },
            data: {
              elapsedActiveSec,
              lastResumedAt: now,
              lastActivityAt: now,
              currentPromptKind: nextKind,
              currentPromptText: phrasedFollowUp,
              currentTurnIndex: nextTurnIdx,
              version: { increment: 1 }
            }
          });
          if (upd.count !== 1) {
            throw new ConflictError("Concurrent modification advancing follow-up turn");
          }

          await tx.interviewTurn.create({
            data: {
              sessionId: row.id,
              turnIndex: nextTurnIdx,
              questionItemId: currentItem.id,
              parentTurnId: activeTurn.id,
              promptKind: nextKind,
              questionCategory: currentItem.questionCategory,
              sourceClassification: currentItem.sourceClassification,
              promptDisplayed: phrasedFollowUp,
              topicTags: currentItem.topicTags as Prisma.InputJsonValue,
              codeSandboxStatus:
                currentItem.questionCategory === "CODING" ||
                currentItem.questionCategory === "DEBUGGING"
                  ? "SKIPPED_TEXT_ONLY"
                  : "NOT_APPLICABLE"
            }
          });
        });

        return {
          session: formatSessionDetail(await fetchFullSessionOrThrow(row.id)),
          duplicateIgnored: false
        };
      }

      // Mark current topic(s) covered and move to next question or completion
      for (const tag of Array.isArray(activeTurn.topicTags)
        ? (activeTurn.topicTags as string[])
        : []) {
        existingCovered.add(tag);
      }
      const coveredTopics = Array.from(existingCovered);
      const uncoveredMandatory = mandatoryTopics.filter((t) => !existingCovered.has(t));

      const askedItemIds = new Set(
        row.turns.map((t) => t.questionItemId).filter((id): id is string => Boolean(id))
      );
      if (activeTurn.questionItemId) askedItemIds.add(activeTurn.questionItemId);

      const pendingItems = (row.questionSet?.items ?? []).filter((i) => !askedItemIds.has(i.id));
      const answeredPrimaryCount = new Set(
        row.turns
          .filter((t) => t.promptKind === "PRIMARY_QUESTION")
          .map((t) => t.questionItemId)
      ).size;

      const totalBudgetSec = row.estimatedDurationSec + row.extensionSec;
      const budgetReached = elapsedActiveSec >= totalBudgetSec;

      const shouldComplete =
        uncoveredMandatory.length === 0 &&
        (pendingItems.length === 0 ||
          answeredPrimaryCount >= row.targetQuestionCount ||
          budgetReached);

      if (shouldComplete || pendingItems.length === 0) {
        const finalStatus: SessionStatus =
          uncoveredMandatory.length === 0 ? "COMPLETED" : "INCOMPLETE";
        const reason =
          finalStatus === "INCOMPLETE"
            ? `No pending questions remain while mandatory topics are uncovered: ${uncoveredMandatory.join(", ")}`
            : null;

        await prisma.$transaction(async (tx) => {
          const upd = await tx.interviewSession.updateMany({
            where: { id: row.id, version: row.version },
            data: {
              status: finalStatus,
              elapsedActiveSec,
              coveredTopics: coveredTopics as Prisma.InputJsonValue,
              endedAt: now,
              incompletionReason: reason,
              lastActivityAt: now,
              version: { increment: 1 }
            }
          });
          if (upd.count !== 1) {
            throw new ConflictError("Concurrent modification finalizing session");
          }
          await tx.interviewStateEvent.create({
            data: {
              sessionId: row.id,
              fromStatus: row.status,
              toStatus: finalStatus,
              triggerAction: "AUTO_FINALIZE_ON_ANSWER",
              reason: reason ?? "Target coverage and duration/question count satisfied.",
              elapsedActiveSec,
              extensionSec: row.extensionSec,
              actorUserId: params.actorUserId
            }
          });
        });

        await persistReportForSession(row.id, correlationId);
        return {
          session: formatSessionDetail(await fetchFullSessionOrThrow(row.id)),
          duplicateIgnored: false
        };
      }

      // Select next best pending question prioritizing uncovered mandatory topics
      const nextItem = [...pendingItems].sort((a, b) => {
        const aTags = Array.isArray(a.topicTags) ? (a.topicTags as string[]) : [];
        const bTags = Array.isArray(b.topicTags) ? (b.topicTags as string[]) : [];
        const aHits = aTags.filter((t) => uncoveredMandatory.includes(t)).length;
        const bHits = bTags.filter((t) => uncoveredMandatory.includes(t)).length;
        if (aHits !== bHits) return bHits - aHits;

        const aPrio = SOURCE_PRIORITY[a.sourceClassification] ?? 9;
        const bPrio = SOURCE_PRIORITY[b.sourceClassification] ?? 9;
        if (aPrio !== bPrio) return aPrio - bPrio;
        return a.orderIndex - b.orderIndex;
      })[0]!;

      // Dynamic duration extension if time budget exhausted while mandatory topics remain uncovered
      let addedExtensionSec = 0;
      if (elapsedActiveSec >= totalBudgetSec && uncoveredMandatory.length > 0) {
        addedExtensionSec = Math.max(nextItem.estimatedDurationSec, 300);
      }

      const phrasedNext = await safePhrasePrompt(
        {
          companyName: row.company?.name ?? "Resume-only practice (no company)",
          roleTitle: row.jobRole?.title ?? "Project and technology discussion (no target role)",
          questionCategory: nextItem.questionCategory,
          promptKind: "PRIMARY_QUESTION",
          basePrompt: nextItem.prompt,
          previousAnswerSummary: sanitizedAnswer.slice(0, 400),
          missingSignals: evalResult?.missingSignals ?? [],
          requestedAssistance: "NONE"
        },
        correlationId
      );

      const nextTurnIdx = activeTurn.turnIndex + 1;
      await prisma.$transaction(async (tx) => {
        const upd = await tx.interviewSession.updateMany({
          where: { id: row.id, version: row.version },
          data: {
            elapsedActiveSec,
            extensionSec: { increment: addedExtensionSec },
            coveredTopics: coveredTopics as Prisma.InputJsonValue,
            lastResumedAt: now,
            lastActivityAt: now,
            currentQuestionItemId: nextItem.id,
            currentPromptKind: "PRIMARY_QUESTION",
            currentPromptText: phrasedNext,
            currentTurnIndex: nextTurnIdx,
            version: { increment: 1 }
          }
        });
        if (upd.count !== 1) {
          throw new ConflictError("Concurrent modification advancing next question");
        }

        await tx.interviewTurn.create({
          data: {
            sessionId: row.id,
            turnIndex: nextTurnIdx,
            questionItemId: nextItem.id,
            promptKind: "PRIMARY_QUESTION",
            questionCategory: nextItem.questionCategory,
            sourceClassification: nextItem.sourceClassification,
            promptDisplayed: phrasedNext,
            topicTags: nextItem.topicTags as Prisma.InputJsonValue,
            codeSandboxStatus:
              nextItem.questionCategory === "CODING" || nextItem.questionCategory === "DEBUGGING"
                ? "SKIPPED_TEXT_ONLY"
                : "NOT_APPLICABLE"
          }
        });

        if (addedExtensionSec > 0) {
          await tx.interviewStateEvent.create({
            data: {
              sessionId: row.id,
              fromStatus: row.status,
              toStatus: row.status,
              triggerAction: "EXTEND_BUDGET_FOR_MANDATORY_TOPICS",
              reason: `Extended budget by ${addedExtensionSec}s to cover mandatory topics: ${uncoveredMandatory.join(", ")}`,
              elapsedActiveSec,
              extensionSec: row.extensionSec + addedExtensionSec,
              actorUserId: params.actorUserId
            }
          });
        }
      });

      return {
        session: formatSessionDetail(await fetchFullSessionOrThrow(row.id)),
        duplicateIgnored: false
      };
    },

    async getVoiceAccess(params: { sessionId: string; actorUserId: string }): Promise<VoiceInterviewAccess> {
      const row = await prisma.interviewSession.findUnique({
        where: { id: params.sessionId },
        select: { id: true, candidateId: true, candidate: { select: { userId: true } } }
      });
      if (!row) throw new NotFoundError("Interview session not found");
      if (row.candidate.userId !== params.actorUserId) {
        throw new ForbiddenError("You can only use voice mode for your own interview session");
      }
      const missingConsents = await getMissingVoiceConsents(row.candidateId, row.id);
      return { allowed: missingConsents.length === 0, missingConsents };
    },

    async getOrGenerateReport(params: {
      sessionId: string;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<InterviewReportDto> {
      const correlationId = params.meta.correlationId ?? crypto.randomUUID();
      const row = await fetchFullSessionOrThrow(params.sessionId);
      assertSessionAccess({
        sessionUserId: row.candidate.userId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole
      });
      if (row.report) {
        return toReportDto(row.report);
      }
      if (
        row.status !== "COMPLETED" &&
        row.status !== "INCOMPLETE" &&
        row.status !== "CANCELLED"
      ) {
        throw new ConflictError(
          `Report can only be generated after finishing or cancelling the session (current status: '${row.status}')`
        );
      }
      return persistReportForSession(row.id, correlationId);
    },

    /**
     * Enforces data-retention policy:
     * - Transcripts/answers for sessions past `retentionExpiresAt` are irreversibly erased.
     * - Report free-text/evidence content older than REPORT_RETENTION_DAYS is erased while
     *   aggregate scores remain for historical analytics.
     * - Expired/revoked refresh tokens older than AUTH_TOKEN_RETENTION_DAYS are deleted.
     */
    async purgeExpiredRetentionData(params: {
      actorUserId?: string;
      meta?: RequestMeta;
    } = {}): Promise<{
      transcriptsPurged: number;
      reportsPurged: number;
      authTokensPurged: number;
    }> {
      const env = getEnv();
      const now = new Date();
      const dayMs = 24 * 60 * 60 * 1000;

      const expiredSessions = await prisma.interviewSession.findMany({
        where: { retentionExpiresAt: { lte: now } },
        select: { id: true }
      });
      let transcriptsPurged = 0;
      if (expiredSessions.length > 0) {
        const sessionIds = expiredSessions.map((session) => session.id);
        await prisma.$transaction([
          prisma.interviewTurn.updateMany({
            where: { sessionId: { in: sessionIds } },
            data: {
              candidateAnswerText: null,
              submittedCodeSnippet: null,
              codeEvaluation: Prisma.DbNull,
              aiFeedback: null,
              evaluationError: null,
              observedEvidence: [],
              missingSignals: [],
              rubricBreakdown: []
            }
          }),
          // Clear the trigger so this batch is not reprocessed on the next sweep.
          prisma.interviewSession.updateMany({
            where: { id: { in: sessionIds } },
            data: { retentionExpiresAt: null }
          })
        ]);
        transcriptsPurged = sessionIds.length;
      }

      const reportCutoff = new Date(now.getTime() - env.REPORT_RETENTION_DAYS * dayMs);
      const reports = await prisma.interviewReport.updateMany({
        where: {
          generatedAt: { lte: reportCutoff },
          NOT: { provenanceNote: { startsWith: "Retention policy purge" } }
        },
        data: {
          summary: "Report content purged under the configured retention policy.",
          observedStrengths: [],
          aiFeedbackInsights: [],
          improvementAreas: [],
          technicalSkillsAssessment: [],
          companyRoleGaps: [],
          recommendedLearningTopics: [],
          questionAssessments: [],
          provenanceNote:
            "Retention policy purge: free-text evidence and AI commentary removed after the retention window."
        }
      });

      const authCutoff = new Date(now.getTime() - env.AUTH_TOKEN_RETENTION_DAYS * dayMs);
      const authTokens = await prisma.refreshToken.deleteMany({
        where: {
          OR: [{ expiresAt: { lte: authCutoff } }, { revokedAt: { lte: authCutoff } }]
        }
      });

      if (transcriptsPurged > 0 || reports.count > 0 || authTokens.count > 0) {
        await recordAuditLog({
          actorUserId: params.actorUserId ?? null,
          actorRole: params.actorUserId ? "ADMIN" : null,
          action: "INTERVIEW_RETENTION_PURGED",
          resourceType: "interview_session",
          ipAddress: params.meta?.ipAddress,
          correlationId: params.meta?.correlationId,
          metadata: {
            transcriptsPurged,
            reportsPurged: reports.count,
            authTokensPurged: authTokens.count
          }
        });
      }

      return {
        transcriptsPurged,
        reportsPurged: reports.count,
        authTokensPurged: authTokens.count
      };
    }
  };
}
