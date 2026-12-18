import { z } from "zod";
import { CompanyReliabilityTierSchema, CompanyRoundTypeSchema } from "./company.js";
import { SessionStatusSchema } from "./enums.js";
import {
  InterviewQuestionFormatSchema,
  QuestionSourceClassificationSchema
} from "./interview-intelligence.js";
import { EvaluationRubricSchema } from "./kb-intelligence.js";

export const AnswerSubmissionStatusSchema = z.enum([
  "RECORDED",
  "EVALUATED",
  "EVALUATION_DEGRADED"
]);
export type AnswerSubmissionStatus = z.infer<typeof AnswerSubmissionStatusSchema>;

export const TurnPromptKindSchema = z.enum([
  "PRIMARY_QUESTION",
  "FOLLOW_UP",
  "CLARIFICATION",
  "HINT"
]);
export type TurnPromptKind = z.infer<typeof TurnPromptKindSchema>;

export const CodingSandboxHookStatusSchema = z.enum([
  "NOT_APPLICABLE",
  "PENDING_SANDBOX_PHASE6",
  "SKIPPED_TEXT_ONLY",
  "COMPLETED",
  "UNAVAILABLE"
]);
export type CodingSandboxHookStatus = z.infer<typeof CodingSandboxHookStatusSchema>;

export const CodeRunnerLanguageSchema = z.enum(["python", "c", "cpp", "java", "javascript"]);
export type CodeRunnerLanguage = z.infer<typeof CodeRunnerLanguageSchema>;

export const CodingChallengeSchema = z.object({
  id: z.string(),
  title: z.string(),
  prompt: z.string(),
  exampleInput: z.string(),
  exampleOutput: z.string()
});
export type CodingChallenge = z.infer<typeof CodingChallengeSchema>;

const CodeTestOutcomeSchema = z.enum([
  "PASSED", "WRONG_ANSWER", "COMPILE_ERROR", "RUNTIME_ERROR", "TIME_LIMIT", "RESOURCE_LIMIT", "OUTPUT_LIMIT"
]);

export const CodeTestSummarySchema = z.object({
  total: z.number().int().min(1).max(6),
  passed: z.number().int().nonnegative(),
  outcomes: z.record(CodeTestOutcomeSchema, z.number().int().positive())
}).refine(({ total, passed, outcomes }) =>
  passed === (outcomes.PASSED ?? 0) &&
  total === Object.values(outcomes).reduce((sum, count) => sum + count, 0)
);

export const CodeEvaluationSchema = z.object({
  challengeId: z.string(),
  language: CodeRunnerLanguageSchema,
  tests: CodeTestSummarySchema.nullable()
});
export type CodeEvaluation = z.infer<typeof CodeEvaluationSchema>;

export const CreatePhase5SessionRequestSchema = z.object({
  resumeId: z.string().uuid(),
  mode: z.enum(["RESUME", "COMPANY"]).default("COMPANY"),
  companySlug: z.string().trim().min(2).max(80).optional(),
  roleNormalized: z.string().trim().min(2).max(120).optional(),
  roundType: CompanyRoundTypeSchema.optional(),
  questionSetId: z.string().uuid().optional(),
  targetDurationSec: z.number().int().min(300).max(10800).default(2700),
  targetQuestionCount: z.number().int().min(3).max(25).default(6),
  maxFollowUpsPerQuestion: z.number().int().min(0).max(4).default(2),
  mandatoryTopics: z
    .array(z.string().trim().min(1).max(120))
    .min(1)
    .max(20)
    .default(["core-cs-fundamentals", "jd-requirements", "resume-projects"]),
  categories: z.array(InterviewQuestionFormatSchema).optional(),
  customJobDescription: z.string().max(20000).optional(),
  includeAiSynthesis: z.boolean().default(true)
}).superRefine((input, ctx) => {
  if (input.mode === "COMPANY" && (!input.companySlug || !input.roleNormalized)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["companySlug"], message: "Company practice requires a company and role" });
  }
  if (input.mode === "RESUME" && (input.companySlug || input.roleNormalized || input.questionSetId || input.customJobDescription || input.roundType)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["mode"], message: "Resume practice cannot include company context or an existing question set" });
  }
});
export type CreatePhase5SessionRequest = z.infer<typeof CreatePhase5SessionRequestSchema>;

export const InterviewSessionLifecycleActionSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  clientElapsedSec: z.number().int().min(0).max(43200).optional()
});
export type InterviewSessionLifecycleAction = z.infer<
  typeof InterviewSessionLifecycleActionSchema
>;

export const VOICE_INTERVIEW_CONSENTS = ["MICROPHONE_STREAMING", "TRANSCRIPT_RETENTION"] as const;
export const VoiceInterviewAccessSchema = z.object({
  allowed: z.boolean(),
  missingConsents: z.array(z.enum(VOICE_INTERVIEW_CONSENTS))
});
export type VoiceInterviewAccess = z.infer<typeof VoiceInterviewAccessSchema>;

export const SubmitInterviewAnswerRequestSchema = z.object({
  turnId: z.string().uuid().optional(),
  idempotencyKey: z.string().trim().min(8).max(120),
  answerText: z.string().trim().min(1).max(20000),
  answerMode: z.enum(["TEXT", "VOICE"]).optional(),
  codeSnippet: z.string().max(25000).optional(),
  codeLanguage: z.string().trim().max(40).optional(),
  requestAssistance: z.enum(["NONE", "CLARIFICATION", "HINT"]).default("NONE"),
  clientElapsedSec: z.number().int().min(0).max(43200).optional()
});
export type SubmitInterviewAnswerRequest = z.infer<
  typeof SubmitInterviewAnswerRequestSchema
>;

export const RubricCriterionScoreSchema = z.object({
  criterion: z.string(),
  weight: z.number().min(0).max(1),
  awardedRatio: z.number().min(0).max(1),
  awardedScore: z.number().min(0),
  maxScore: z.number().positive(),
  reasoning: z.string(),
  matchedSignals: z.array(z.string()).default([]),
  missingSignals: z.array(z.string()).default([])
});
export type RubricCriterionScore = z.infer<typeof RubricCriterionScoreSchema>;

export const EvaluationDimensionsSchema = z.object({
  technicalCorrectnessAndDepth: z.number().min(0).max(1),
  explanationAndReasoning: z.number().min(0).max(1),
  practicalApplication: z.number().min(0).max(1),
  problemSolvingApproach: z.number().min(0).max(1)
});
export type EvaluationDimensions = z.infer<typeof EvaluationDimensionsSchema>;

export const InternalPhraseQuestionRequestSchema = z.object({
  requestId: z.string().uuid(),
  companyName: z.string().min(1),
  roleTitle: z.string().min(1),
  questionCategory: InterviewQuestionFormatSchema,
  promptKind: TurnPromptKindSchema,
  basePrompt: z.string().min(1),
  previousAnswerSummary: z.string().nullable().optional(),
  missingSignals: z.array(z.string()).default([]),
  requestedAssistance: z.enum(["NONE", "CLARIFICATION", "HINT"]).default("NONE")
});
export type InternalPhraseQuestionRequest = z.infer<
  typeof InternalPhraseQuestionRequestSchema
>;

export const InternalPhraseQuestionResponseSchema = z.object({
  requestId: z.string().uuid(),
  phrasedPrompt: z.string().min(1),
  llmUsed: z.boolean(),
  providerUsed: z.string(),
  note: z.string().nullable().optional()
});
export type InternalPhraseQuestionResponse = z.infer<
  typeof InternalPhraseQuestionResponseSchema
>;

export const InternalEvaluateAnswerRequestSchema = z.object({
  requestId: z.string().uuid(),
  companyName: z.string().min(1),
  roleTitle: z.string().min(1),
  questionCategory: InterviewQuestionFormatSchema,
  questionPrompt: z.string().min(1),
  expectedAnswerSummary: z.string().min(1),
  expectedKeyPoints: z.array(z.string()).default([]),
  evaluationRubric: EvaluationRubricSchema,
  evidenceRequirements: z.array(z.string()).default([]),
  candidateAnswerText: z.string().min(1),
  codeSnippet: z.string().nullable().optional(),
  codeLanguage: z.string().nullable().optional()
});
export type InternalEvaluateAnswerRequest = z.infer<
  typeof InternalEvaluateAnswerRequestSchema
>;

export const InternalEvaluateAnswerResponseSchema = z.object({
  requestId: z.string().uuid(),
  score: z.number().min(0),
  maxScore: z.number().positive(),
  passingScore: z.number().min(0),
  dimensions: EvaluationDimensionsSchema,
  rubricBreakdown: z.array(RubricCriterionScoreSchema),
  observedEvidence: z.array(z.string()),
  missingSignals: z.array(z.string()),
  redFlagsTriggered: z.array(z.string()).default([]),
  recommendedAction: z.enum([
    "ADVANCE",
    "FOLLOW_UP_CLARIFICATION",
    "FOLLOW_UP_DEEPEN",
    "OFFER_HINT"
  ]),
  aiFeedback: z.string(),
  confidenceScore: z.number().min(0).max(1),
  providerUsed: z.string(),
  llmUsed: z.boolean()
});
export type InternalEvaluateAnswerResponse = z.infer<
  typeof InternalEvaluateAnswerResponseSchema
>;

export const InternalGenerateReportRequestSchema = z.object({
  requestId: z.string().uuid(),
  sessionId: z.string().uuid(),
  companyName: z.string(),
  roleTitle: z.string(),
  completionStatus: z.enum(["COMPLETED", "INCOMPLETE"]),
  incompletionReason: z.string().nullable().optional(),
  mandatoryTopics: z.array(z.string()),
  coveredTopics: z.array(z.string()),
  uncoveredMandatoryTopics: z.array(z.string()),
  elapsedActiveSec: z.number().int().nonnegative(),
  estimatedDurationSec: z.number().int().positive(),
  extensionSec: z.number().int().nonnegative(),
  turns: z.array(
    z.object({
      turnIndex: z.number().int().positive(),
      questionCategory: InterviewQuestionFormatSchema,
      sourceClassification: QuestionSourceClassificationSchema,
      promptDisplayed: z.string(),
      topicTags: z.array(z.string()),
      candidateAnswerText: z.string().nullable(),
      answerStatus: AnswerSubmissionStatusSchema,
      score: z.number().nullable(),
      maxScore: z.number(),
      observedEvidence: z.array(z.string()),
      missingSignals: z.array(z.string()),
      aiFeedback: z.string().nullable()
    })
  )
});
export type InternalGenerateReportRequest = z.infer<
  typeof InternalGenerateReportRequestSchema
>;

export const InternalGenerateReportResponseSchema = z.object({
  requestId: z.string().uuid(),
  summary: z.string(),
  overallScore: z.number().min(0),
  maxPossibleScore: z.number().min(0),
  observedStrengths: z.array(z.string()),
  aiFeedbackInsights: z.array(z.string()),
  improvementAreas: z.array(z.string()),
  technicalSkillsAssessment: z.array(
    z.object({
      topic: z.string(),
      scoreRatio: z.number().min(0).max(1).nullable(),
      status: z.enum(["DEMONSTRATED", "PARTIAL", "UNCOVERED", "EVALUATION_DEGRADED"]),
      observedEvidence: z.array(z.string())
    })
  ),
  companyRoleGaps: z.array(z.string()),
  recommendedLearningTopics: z.array(z.string()),
  providerUsed: z.string(),
  llmUsed: z.boolean()
});
export type InternalGenerateReportResponse = z.infer<
  typeof InternalGenerateReportResponseSchema
>;

export const InterviewTurnDtoSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  turnIndex: z.number().int().positive(),
  questionItemId: z.string().uuid().nullable(),
  parentTurnId: z.string().uuid().nullable(),
  promptKind: TurnPromptKindSchema,
  questionCategory: InterviewQuestionFormatSchema,
  sourceClassification: QuestionSourceClassificationSchema,
  promptDisplayed: z.string(),
  topicTags: z.array(z.string()),
  candidateAnswerText: z.string().nullable(),
  submittedCodeSnippet: z.string().nullable(),
  codeSandboxStatus: CodingSandboxHookStatusSchema,
  codeEvaluation: CodeEvaluationSchema.nullable().optional(),
  answerStatus: AnswerSubmissionStatusSchema,
  score: z.number().nullable(),
  maxScore: z.number(),
  rubricBreakdown: z.array(RubricCriterionScoreSchema),
  observedEvidence: z.array(z.string()),
  missingSignals: z.array(z.string()),
  aiFeedback: z.string().nullable(),
  evaluationConfidence: z.number().nullable(),
  evaluationProvider: z.string().nullable(),
  evaluationError: z.string().nullable(),
  answeredAt: z.string().datetime({ offset: true }).nullable(),
  createdAt: z.string().datetime({ offset: true })
});
export type InterviewTurnDto = z.infer<typeof InterviewTurnDtoSchema>;

export const InterviewReportDtoSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  completionStatus: z.enum(["COMPLETED", "INCOMPLETE"]),
  summary: z.string(),
  overallScore: z.number(),
  maxPossibleScore: z.number(),
  topicCoverage: z.object({
    mandatoryTopics: z.array(z.string()),
    coveredTopics: z.array(z.string()),
    uncoveredMandatoryTopics: z.array(z.string())
  }),
  observedStrengths: z.array(z.string()),
  aiFeedbackInsights: z.array(z.string()),
  improvementAreas: z.array(z.string()),
  technicalSkillsAssessment: z.array(
    z.object({
      topic: z.string(),
      scoreRatio: z.number().nullable(),
      status: z.enum(["DEMONSTRATED", "PARTIAL", "UNCOVERED", "EVALUATION_DEGRADED"]),
      observedEvidence: z.array(z.string())
    })
  ),
  companyRoleGaps: z.array(z.string()),
  recommendedLearningTopics: z.array(z.string()),
  questionAssessments: z.array(
    z.object({
      turnIndex: z.number().int().positive(),
      questionCategory: InterviewQuestionFormatSchema,
      sourceClassification: QuestionSourceClassificationSchema,
      promptDisplayed: z.string(),
      candidateAnswerText: z.string().nullable(),
      answerStatus: AnswerSubmissionStatusSchema,
      score: z.number().nullable(),
      maxScore: z.number(),
      observedEvidence: z.array(z.string()),
      missingSignals: z.array(z.string()),
      aiFeedback: z.string().nullable(),
      codeEvaluation: CodeEvaluationSchema.nullable().optional()
    })
  ),
  provenanceNote: z.string(),
  providerUsed: z.string(),
  generatedAt: z.string().datetime({ offset: true })
});
export type InterviewReportDto = z.infer<typeof InterviewReportDtoSchema>;

export const InterviewSessionDetailDtoSchema = z.object({
  id: z.string().uuid(),
  candidateId: z.string().uuid(),
  resumeId: z.string().uuid(),
  companyId: z.string().uuid().nullable(),
  jobRoleId: z.string().uuid().nullable(),
  questionSetId: z.string().uuid().nullable(),
  company: z
    .object({
      slug: z.string(),
      name: z.string(),
      isSynthetic: z.boolean()
    })
    .nullable(),
  role: z.object({
    normalizedRole: z.string(),
    title: z.string()
  }).nullable(),
  mode: z.enum(["RESUME", "COMPANY"]),
  status: SessionStatusSchema,
  estimatedDurationSec: z.number().int().positive(),
  elapsedActiveSec: z.number().int().nonnegative(),
  extensionSec: z.number().int().nonnegative(),
  targetQuestionCount: z.number().int().positive(),
  maxFollowUpsPerQuestion: z.number().int().nonnegative(),
  mandatoryTopics: z.array(z.string()),
  coveredTopics: z.array(z.string()),
  uncoveredMandatoryTopics: z.array(z.string()),
  currentTurnIndex: z.number().int().nonnegative(),
  currentPromptKind: TurnPromptKindSchema,
  currentPromptText: z.string().nullable(),
  codingChallenge: CodingChallengeSchema.nullable().optional(),
  currentQuestionMeta: z
    .object({
      questionItemId: z.string().uuid(),
      questionCategory: InterviewQuestionFormatSchema,
      sourceClassification: QuestionSourceClassificationSchema,
      reliabilityTier: CompanyReliabilityTierSchema,
      confidenceScore: z.number().min(0).max(1),
      sourceUrl: z.string().nullable(),
      sourceTitle: z.string().nullable(),
      starterCode: z.string().nullable(),
      language: z.string().nullable()
    })
    .nullable(),
  startedAt: z.string().datetime({ offset: true }).nullable(),
  pausedAt: z.string().datetime({ offset: true }).nullable(),
  endedAt: z.string().datetime({ offset: true }).nullable(),
  incompletionReason: z.string().nullable(),
  version: z.number().int().nonnegative(),
  turns: z.array(InterviewTurnDtoSchema),
  report: InterviewReportDtoSchema.nullable(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true })
});
export type InterviewSessionDetailDto = z.infer<typeof InterviewSessionDetailDtoSchema>;
