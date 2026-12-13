import { z } from "zod";
import { CompanyReliabilityTierSchema, CompanyRoundTypeSchema } from "./company.js";
import { SafeSourceUrlSchema } from "./kb.js";
import {
  AdaptiveFollowUpSchema,
  EvaluationRubricSchema,
  ExpectedAnswerSchema
} from "./kb-intelligence.js";

export const InterviewQuestionFormatSchema = z.enum([
  "CONCEPTUAL",
  "CODING",
  "DEBUGGING",
  "OUTPUT_BASED",
  "SCENARIO",
  "ARCHITECTURE",
  "COMPARISON",
  "PROJECT_BASED"
]);
export type InterviewQuestionFormat = z.infer<typeof InterviewQuestionFormatSchema>;

export const QuestionSourceClassificationSchema = z.enum([
  "REPORTED_COMPANY_QUESTION",
  "ADAPTED_COMPANY_QUESTION",
  "RESUME_PROJECT_QUESTION",
  "STANDARD_ROLE_FALLBACK",
  "AI_GENERATED_SUGGESTION"
]);
export type QuestionSourceClassification = z.infer<
  typeof QuestionSourceClassificationSchema
>;

export const QuestionSourceReferenceSchema = z
  .object({
    sourceUrl: SafeSourceUrlSchema.nullable().optional(),
    sourceTitle: z.string().nullable().optional(),
    sourceName: z.string().nullable().optional(),
    publicationDate: z.string().datetime({ offset: true }).nullable().optional(),
    reportedInterviewDate: z.string().datetime({ offset: true }).nullable().optional(),
    companyReportedQuestionId: z.string().uuid().nullable().optional(),
    kbQuestionId: z.string().uuid().nullable().optional(),
    resumeClaimId: z.string().uuid().nullable().optional(),
    resumeEvidenceExcerpt: z.string().nullable().optional(),
    adaptedFromLabel: z.string().nullable().optional()
  })
  .default({});
export type QuestionSourceReference = z.infer<typeof QuestionSourceReferenceSchema>;

export const GenerateCompanyQuestionSetRequestSchema = z.object({
  resumeId: z.string().uuid(),
  companySlug: z.string().trim().min(2).max(80),
  roleNormalized: z.string().trim().min(2).max(120),
  roundType: CompanyRoundTypeSchema.optional(),
  targetDurationSec: z.number().int().min(300).max(10800).default(3600),
  targetQuestionCount: z.number().int().min(3).max(25).default(8),
  mandatoryTopics: z
    .array(z.string().trim().min(1).max(120))
    .min(1)
    .max(20)
    .default(["core-cs-fundamentals", "jd-requirements", "resume-projects"]),
  categories: z.array(InterviewQuestionFormatSchema).optional(),
  preferReportedQuestions: z.boolean().default(true),
  includeAiSynthesis: z.boolean().default(true),
  includeSyntheticCompanyData: z.boolean().default(true)
});
export type GenerateCompanyQuestionSetRequest = z.infer<
  typeof GenerateCompanyQuestionSetRequestSchema
>;

export const InternalQuestionResumeClaimInputSchema = z.object({
  id: z.string().uuid(),
  claimType: z.string(),
  sourceType: z.string(),
  statement: z.string(),
  evidenceExcerpt: z.string(),
  technicalConcepts: z.array(z.string()).default([]),
  probingAngles: z.array(z.string()).default([]),
  verificationPriority: z.string()
});

export const InternalQuestionReportedInputSchema = z.object({
  id: z.string().uuid(),
  questionText: z.string(),
  questionCategory: z.string(),
  provenanceType: z.string(),
  sourceUrl: z.string().nullable().optional(),
  sourceTitle: z.string().nullable().optional(),
  publicationDate: z.string().nullable().optional(),
  reportedInterviewDate: z.string().nullable().optional(),
  reliabilityTier: CompanyReliabilityTierSchema,
  confidenceScore: z.number().min(0).max(1),
  kbDomainHints: z.array(z.string()).default([])
});

export const InternalQuestionKbInputSchema = z.object({
  id: z.string().uuid(),
  domainSlug: z.string(),
  questionType: z.string(),
  prompt: z.string(),
  starterCode: z.string().nullable().optional(),
  language: z.string().nullable().optional(),
  expectedOutput: z.string().nullable().optional(),
  expectedAnswer: ExpectedAnswerSchema,
  evaluationRubric: EvaluationRubricSchema,
  evidenceRequirements: z.array(z.string()).default([]),
  adaptiveFollowUps: z.array(AdaptiveFollowUpSchema).default([]),
  contentOrigin: z.string(),
  sourceName: z.string().nullable().optional(),
  sourceUrl: z.string().nullable().optional()
});

export const InternalQuestionConceptSummarySchema = z.object({
  slug: z.string(),
  title: z.string(),
  definition: z.string().nullable().optional(),
  misconceptions: z.array(z.string()).default([])
});

export const InternalGenerateCompanyQuestionsRequestSchema = z.object({
  requestId: z.string().uuid(),
  companyName: z.string().min(1),
  roleTitle: z.string().min(1),
  roundType: CompanyRoundTypeSchema.nullable().optional(),
  jobDescriptionText: z.string().default(""),
  jdFocusAreas: z.array(z.string()).default([]),
  resumeSummary: z.string().default(""),
  resumeClaims: z.array(InternalQuestionResumeClaimInputSchema).default([]),
  reportedQuestions: z.array(InternalQuestionReportedInputSchema).default([]),
  kbQuestions: z.array(InternalQuestionKbInputSchema).default([]),
  kbConcepts: z.array(InternalQuestionConceptSummarySchema).default([]),
  mandatoryTopics: z.array(z.string()).default([]),
  categories: z.array(InterviewQuestionFormatSchema).default([]),
  targetQuestionCount: z.number().int().min(3).max(25).default(8),
  targetDurationSec: z.number().int().min(300).max(10800).default(3600),
  preferReportedQuestions: z.boolean().default(true),
  includeAiSynthesis: z.boolean().default(true)
});
export type InternalGenerateCompanyQuestionsRequest = z.infer<
  typeof InternalGenerateCompanyQuestionsRequestSchema
>;

export const InternalGeneratedQuestionItemSchema = z.object({
  questionCategory: InterviewQuestionFormatSchema,
  sourceClassification: QuestionSourceClassificationSchema,
  prompt: z.string().min(8),
  starterCode: z.string().nullable().optional(),
  language: z.string().nullable().optional(),
  expectedOutput: z.string().nullable().optional(),
  expectedAnswer: ExpectedAnswerSchema,
  evaluationRubric: EvaluationRubricSchema,
  evidenceRequirements: z.array(z.string()).min(1),
  adaptiveFollowUps: z.array(AdaptiveFollowUpSchema).default([]),
  topicTags: z.array(z.string()).min(1),
  estimatedDurationSec: z.number().int().min(60).max(3600).default(360),
  sourceReference: QuestionSourceReferenceSchema,
  reliabilityTier: CompanyReliabilityTierSchema,
  confidenceScore: z.number().min(0).max(1),
  isFallback: z.boolean().default(false)
});
export type InternalGeneratedQuestionItem = z.infer<
  typeof InternalGeneratedQuestionItemSchema
>;

export const InternalGenerateCompanyQuestionsResponseSchema = z.object({
  requestId: z.string().uuid(),
  usedFallbackStrategy: z.boolean(),
  fallbackReason: z.string().nullable(),
  llmSynthesisUsed: z.boolean(),
  llmProviderUsed: z.string().nullable(),
  llmModelUsed: z.string().nullable(),
  llmStatusNote: z.string(),
  questions: z.array(InternalGeneratedQuestionItemSchema)
});
export type InternalGenerateCompanyQuestionsResponse = z.infer<
  typeof InternalGenerateCompanyQuestionsResponseSchema
>;

export const CompanyQuestionSetItemDtoSchema = z.object({
  id: z.string().uuid(),
  orderIndex: z.number().int().positive(),
  questionCategory: InterviewQuestionFormatSchema,
  sourceClassification: QuestionSourceClassificationSchema,
  prompt: z.string(),
  starterCode: z.string().nullable(),
  language: z.string().nullable(),
  expectedOutput: z.string().nullable(),
  expectedAnswer: ExpectedAnswerSchema,
  evaluationRubric: EvaluationRubricSchema,
  evidenceRequirements: z.array(z.string()),
  adaptiveFollowUps: z.array(AdaptiveFollowUpSchema),
  topicTags: z.array(z.string()),
  estimatedDurationSec: z.number().int().positive(),
  sourceUrl: z.string().nullable(),
  sourceTitle: z.string().nullable(),
  sourceName: z.string().nullable(),
  publicationDate: z.string().datetime({ offset: true }).nullable(),
  reportedInterviewDate: z.string().datetime({ offset: true }).nullable(),
  reliabilityTier: CompanyReliabilityTierSchema,
  confidenceScore: z.number().min(0).max(1),
  isFallback: z.boolean(),
  companyReportedQuestionId: z.string().uuid().nullable(),
  kbQuestionId: z.string().uuid().nullable(),
  resumeClaimId: z.string().uuid().nullable(),
  resumeEvidenceExcerpt: z.string().nullable()
});
export type CompanyQuestionSetItemDto = z.infer<typeof CompanyQuestionSetItemDtoSchema>;

export const SelectNextQuestionRequestSchema = z.object({
  currentQuestionId: z.string().uuid().optional(),
  askedQuestionIds: z.array(z.string().uuid()).default([]),
  coveredTopics: z.array(z.string().trim().min(1)).default([]),
  elapsedDurationSec: z.number().int().min(0).default(0),
  previousAnswerSummary: z.string().trim().max(4000).optional(),
  rubricEvaluation: z
    .object({
      overallScoreRatio: z.number().min(0).max(1),
      missingSignals: z.array(z.string()).default([]),
      vagueAnswer: z.boolean().default(false),
      misconceptionDetected: z.boolean().default(false),
      strongAnswer: z.boolean().default(false)
    })
    .optional(),
  allowFollowUp: z.boolean().default(true)
});
export type SelectNextQuestionRequest = z.infer<typeof SelectNextQuestionRequestSchema>;

export const SelectNextQuestionResponseSchema = z.object({
  decision: z.enum(["NEXT_QUESTION", "FOLLOW_UP_RECOMMENDED", "PLAN_COMPLETED"]),
  reason: z.string(),
  nextQuestion: CompanyQuestionSetItemDtoSchema.nullable(),
  recommendedFollowUp: AdaptiveFollowUpSchema.nullable(),
  coveredTopics: z.array(z.string()),
  uncoveredMandatoryTopics: z.array(z.string()),
  askedCount: z.number().int().nonnegative(),
  totalPlannedCount: z.number().int().nonnegative(),
  remainingDurationSec: z.number().int(),
  budgetExtendedForMandatoryCoverage: z.boolean()
});
export type SelectNextQuestionResponse = z.infer<typeof SelectNextQuestionResponseSchema>;
