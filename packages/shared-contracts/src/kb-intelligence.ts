import { z } from "zod";
import { ContentOriginSchema, KbSourceTypeSchema, SafeSourceUrlSchema } from "./kb.js";

export const KbQuestionTypeSchema = z.enum([
  "CONCEPTUAL",
  "CODING",
  "DEBUGGING",
  "OUTPUT_BASED",
  "SCENARIO",
  "ARCHITECTURE",
  "COMPARISON"
]);
export type KbQuestionType = z.infer<typeof KbQuestionTypeSchema>;

export const StructuredAlgorithmSchema = z.object({
  name: z.string().min(1),
  timeComplexity: z.string().min(1),
  spaceComplexity: z.string().min(1),
  steps: z.array(z.string().min(1)).min(1)
});

export const StructuredExampleSchema = z.object({
  title: z.string().min(1),
  language: z.string().nullable().optional(),
  snippetOrTrace: z.string().min(1),
  explanation: z.string().min(1)
});

export const StructuredMisconceptionSchema = z.object({
  misconception: z.string().min(1),
  correction: z.string().min(1)
});

export const StructuredDebuggingGuideSchema = z.object({
  symptom: z.string().min(1),
  rootCause: z.string().min(1),
  diagnosticSteps: z.array(z.string().min(1)).min(1),
  fix: z.string().min(1)
});

export const StructuredTradeoffSchema = z.object({
  dimension: z.string().min(1),
  optionA: z.string().min(1),
  optionB: z.string().min(1),
  guidance: z.string().min(1)
});

export const UpsertStructuredConceptContentRequestSchema = z
  .object({
    definition: z.string().trim().min(10).max(5000),
    prerequisitesSummary: z.string().trim().max(3000).nullable().optional(),
    internals: z.string().trim().min(10).max(15000),
    algorithms: z.array(StructuredAlgorithmSchema).default([]),
    examples: z.array(StructuredExampleSchema).default([]),
    applications: z.array(z.string().min(1)).default([]),
    limitations: z.array(z.string().min(1)).default([]),
    misconceptions: z.array(StructuredMisconceptionSchema).default([]),
    debuggingGuides: z.array(StructuredDebuggingGuideSchema).default([]),
    tradeoffs: z.array(StructuredTradeoffSchema).default([]),
    contentOrigin: ContentOriginSchema,
    sourceName: z.string().trim().min(1).max(250).nullable().optional(),
    sourceUrl: SafeSourceUrlSchema.nullable().optional(),
    sourceType: KbSourceTypeSchema,
    verifiedAt: z.string().datetime({ offset: true }).nullable().optional()
  })
  .refine(
    (d) =>
      d.contentOrigin !== "SOURCE_BACKED" ||
      (typeof d.sourceName === "string" && d.sourceName.trim().length > 0),
    { message: "SOURCE_BACKED structured content requires sourceName", path: ["sourceName"] }
  )
  .refine(
    (d) => d.contentOrigin !== "SOURCE_BACKED" || d.sourceType !== "AI_SYNTHESIZED",
    { message: "SOURCE_BACKED content cannot use AI_SYNTHESIZED", path: ["sourceType"] }
  )
  .refine(
    (d) => d.contentOrigin !== "AI_GENERATED" || d.sourceType === "AI_SYNTHESIZED",
    { message: "AI_GENERATED content must use AI_SYNTHESIZED", path: ["sourceType"] }
  )
  .refine(
    (d) =>
      d.contentOrigin !== "AI_GENERATED" ||
      (d.verifiedAt == null && d.sourceName == null && d.sourceUrl == null),
    {
      message: "AI_GENERATED content cannot carry external verification or source attribution",
      path: ["verifiedAt"]
    }
  );
export type UpsertStructuredConceptContentRequest = z.infer<
  typeof UpsertStructuredConceptContentRequestSchema
>;

export const ExpectedAnswerSchema = z.object({
  summary: z.string().min(1),
  keyPoints: z.array(z.string().min(1)).min(1),
  expectedComplexity: z.string().nullable().optional(),
  referenceSolution: z.string().nullable().optional()
});

export const RubricCriterionSchema = z.object({
  criterion: z.string().min(1),
  weight: z.number().positive().max(1),
  requiredSignals: z.array(z.string().min(1)).min(1),
  redFlags: z.array(z.string().min(1)).default([])
});

export const EvaluationRubricSchema = z.object({
  maxScore: z.number().positive().default(10),
  passingScore: z.number().nonnegative().default(6),
  criteria: z.array(RubricCriterionSchema).min(1)
});

export const AdaptiveFollowUpSchema = z.object({
  triggerCondition: z.enum([
    "IF_VAGUE",
    "IF_MISSING_EDGE_CASE",
    "IF_MISCONCEPTION_DETECTED",
    "IF_STRONG_PROBE_DEEPER"
  ]),
  prompt: z.string().min(1),
  targetConceptSlug: z.string().nullable().optional()
});

export const IngestKbQuestionRequestSchema = z
  .object({
    domainSlug: z.string().trim().min(1).max(80),
    topicSlug: z.string().trim().min(1).max(120).nullable().optional(),
    conceptSlug: z.string().trim().min(1).max(120).nullable().optional(),
    questionType: KbQuestionTypeSchema,
    prompt: z.string().trim().min(10).max(8000),
    starterCode: z.string().max(20000).nullable().optional(),
    language: z.string().trim().max(40).nullable().optional(),
    expectedOutput: z.string().max(5000).nullable().optional(),
    expectedAnswer: ExpectedAnswerSchema,
    evaluationRubric: EvaluationRubricSchema,
    evidenceRequirements: z.array(z.string().min(1)).min(1),
    adaptiveFollowUps: z.array(AdaptiveFollowUpSchema).default([]),
    contentOrigin: ContentOriginSchema,
    sourceName: z.string().trim().min(1).max(250).nullable().optional(),
    sourceUrl: SafeSourceUrlSchema.nullable().optional(),
    sourceType: KbSourceTypeSchema,
    verifiedAt: z.string().datetime({ offset: true }).nullable().optional()
  })
  .refine(
    (d) =>
      d.contentOrigin !== "SOURCE_BACKED" ||
      (typeof d.sourceName === "string" && d.sourceName.trim().length > 0),
    { message: "SOURCE_BACKED questions require sourceName", path: ["sourceName"] }
  )
  .refine(
    (d) => d.contentOrigin !== "SOURCE_BACKED" || d.sourceType !== "AI_SYNTHESIZED",
    { message: "SOURCE_BACKED questions cannot use AI_SYNTHESIZED", path: ["sourceType"] }
  )
  .refine(
    (d) => d.contentOrigin !== "AI_GENERATED" || d.sourceType === "AI_SYNTHESIZED",
    { message: "AI_GENERATED questions must use AI_SYNTHESIZED", path: ["sourceType"] }
  )
  .refine(
    (d) =>
      d.contentOrigin !== "AI_GENERATED" ||
      (d.verifiedAt == null && d.sourceName == null && d.sourceUrl == null),
    {
      message: "AI_GENERATED questions cannot carry external verification or source attribution",
      path: ["verifiedAt"]
    }
  );
export type IngestKbQuestionRequest = z.infer<typeof IngestKbQuestionRequestSchema>;

export const KbQuestionDtoSchema = z.object({
  id: z.string().uuid(),
  domainSlug: z.string(),
  topicSlug: z.string().nullable(),
  conceptSlug: z.string().nullable(),
  questionType: KbQuestionTypeSchema,
  prompt: z.string(),
  starterCode: z.string().nullable(),
  language: z.string().nullable(),
  expectedOutput: z.string().nullable(),
  expectedAnswer: ExpectedAnswerSchema,
  evaluationRubric: EvaluationRubricSchema,
  evidenceRequirements: z.array(z.string()),
  adaptiveFollowUps: z.array(AdaptiveFollowUpSchema),
  contentOrigin: ContentOriginSchema,
  sourceName: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  sourceType: KbSourceTypeSchema,
  version: z.number().int().positive(),
  verifiedAt: z.string().datetime({ offset: true }).nullable(),
  createdAt: z.string().datetime({ offset: true })
});
export type KbQuestionDto = z.infer<typeof KbQuestionDtoSchema>;

export const KbQuestionSearchRequestSchema = z.object({
  domainSlug: z.string().trim().min(1).optional(),
  topicSlug: z.string().trim().min(1).optional(),
  conceptSlug: z.string().trim().min(1).optional(),
  questionTypes: z.array(KbQuestionTypeSchema).optional(),
  contentOrigin: ContentOriginSchema.optional(),
  verifiedOnly: z.boolean().default(false),
  limit: z.number().int().min(1).max(50).default(20)
});
export type KbQuestionSearchRequest = z.infer<typeof KbQuestionSearchRequestSchema>;

export const KbIntelligentRetrieveRequestSchema = z.object({
  query: z.string().trim().min(2).max(1000),
  domainSlug: z.string().trim().min(1).optional(),
  topicSlug: z.string().trim().min(1).optional(),
  conceptSlug: z.string().trim().min(1).optional(),
  contentOrigin: ContentOriginSchema.optional(),
  version: z.number().int().positive().optional(),
  verifiedOnly: z.boolean().default(false),
  useHybrid: z.boolean().default(true),
  useReranker: z.boolean().default(true),
  includePrerequisites: z.boolean().default(true),
  maxPrerequisiteDepth: z.number().int().min(1).max(4).default(2),
  includeQuestions: z.boolean().default(true),
  questionTypes: z.array(KbQuestionTypeSchema).optional(),
  limit: z.number().int().min(1).max(30).default(8)
});
export type KbIntelligentRetrieveRequest = z.infer<typeof KbIntelligentRetrieveRequestSchema>;

export const KbHybridHitDtoSchema = z.object({
  chunkId: z.string().uuid(),
  documentId: z.string().uuid(),
  content: z.string(),
  chunkIndex: z.number().int().nonnegative(),
  domainSlug: z.string(),
  topicSlug: z.string().nullable(),
  conceptSlug: z.string().nullable(),
  prerequisiteSlugs: z.array(z.string()),
  contentOrigin: ContentOriginSchema,
  sourceName: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  sourceType: KbSourceTypeSchema,
  version: z.number().int().positive(),
  verifiedAt: z.string().datetime({ offset: true }).nullable(),
  denseScore: z.number().nullable(),
  sparseScore: z.number().nullable(),
  fusedScore: z.number(),
  rerankScore: z.number().nullable(),
  relevanceConfidence: z.number().min(0).max(1),
  metadata: z.record(z.unknown())
});
export type KbHybridHitDto = z.infer<typeof KbHybridHitDtoSchema>;

export const InternalKbHybridRetrieveRequestSchema = z.object({
  requestId: z.string().uuid(),
  query: z.string().min(1),
  domainSlug: z.string().nullable().optional(),
  topicSlug: z.string().nullable().optional(),
  conceptSlug: z.string().nullable().optional(),
  contentOrigin: ContentOriginSchema.nullable().optional(),
  version: z.number().int().positive().nullable().optional(),
  verifiedOnly: z.boolean().default(false),
  useHybrid: z.boolean().default(true),
  useReranker: z.boolean().default(true),
  limit: z.number().int().min(1).max(30).default(8)
});
export type InternalKbHybridRetrieveRequest = z.infer<
  typeof InternalKbHybridRetrieveRequestSchema
>;

export const InternalKbHybridRetrieveResponseSchema = z.object({
  requestId: z.string().uuid(),
  collectionName: z.string(),
  sparseCollectionName: z.string(),
  embeddingModel: z.string(),
  embeddingDim: z.number().int().positive(),
  rerankerMode: z.string(),
  hits: z.array(KbHybridHitDtoSchema)
});
export type InternalKbHybridRetrieveResponse = z.infer<
  typeof InternalKbHybridRetrieveResponseSchema
>;
