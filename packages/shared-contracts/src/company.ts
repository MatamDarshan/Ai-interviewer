import { z } from "zod";
import { SafeSourceUrlSchema } from "./kb.js";

export const CompanyIntelligenceOriginSchema = z.enum([
  "OFFICIAL_COMPANY_INFO",
  "CANDIDATE_REPORTED",
  "THIRD_PARTY_ARTICLE",
  "AI_GENERATED_SUGGESTION"
]);
export type CompanyIntelligenceOrigin = z.infer<typeof CompanyIntelligenceOriginSchema>;

export const CompanyReliabilityTierSchema = z.enum(["HIGH", "MEDIUM", "LOW", "UNVERIFIED"]);
export type CompanyReliabilityTier = z.infer<typeof CompanyReliabilityTierSchema>;

export const CompanyRoundTypeSchema = z.enum([
  "PHONE_SCREEN",
  "CODING",
  "SYSTEM_DESIGN",
  "DEBUGGING",
  "BEHAVIORAL",
  "HIRING_MANAGER",
  "ONSITE_PANEL",
  "TAKE_HOME",
  "OTHER"
]);
export type CompanyRoundType = z.infer<typeof CompanyRoundTypeSchema>;

export const CompanyExperienceOutcomeSchema = z.enum([
  "OFFER",
  "REJECTED",
  "WITHDREW",
  "PENDING",
  "UNKNOWN"
]);
export type CompanyExperienceOutcome = z.infer<typeof CompanyExperienceOutcomeSchema>;

export const CompanyQuestionCategorySchema = z.enum([
  "CONCEPTUAL",
  "CODING",
  "DEBUGGING",
  "SYSTEM_DESIGN",
  "BEHAVIORAL",
  "SCENARIO",
  "OTHER"
]);
export type CompanyQuestionCategory = z.infer<typeof CompanyQuestionCategorySchema>;

export const OptionalIsoDateTimeSchema = z.string().datetime({ offset: true }).nullable().optional();

const PublicUrlOnlyHostSchema = z
  .string()
  .trim()
  .min(3)
  .max(255)
  .regex(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/, "Must be a valid domain hostname");

function validateProvenanceFields(
  data: {
    provenanceType: CompanyIntelligenceOrigin;
    sourceUrl?: string | null;
    sourceTitle?: string | null;
    publicationDate?: string | null;
    reportedInterviewDate?: string | null;
    publisher?: string | null;
    reliabilityTier?: CompanyReliabilityTier | null;
  },
  ctx: z.RefinementCtx
): void {
  if (data.provenanceType === "AI_GENERATED_SUGGESTION") {
    if (data.sourceUrl != null || data.sourceTitle != null || data.publisher != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "AI_GENERATED_SUGGESTION cannot carry external sourceUrl, sourceTitle, or publisher",
        path: ["sourceUrl"]
      });
    }
    if (data.publicationDate != null || data.reportedInterviewDate != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "AI_GENERATED_SUGGESTION cannot carry fabricated publication or interview dates",
        path: ["publicationDate"]
      });
    }
    if (data.reliabilityTier != null && data.reliabilityTier !== "UNVERIFIED") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "AI_GENERATED_SUGGESTION must have reliabilityTier UNVERIFIED",
        path: ["reliabilityTier"]
      });
    }
    return;
  }

  if (!data.sourceUrl || !data.sourceTitle || data.sourceTitle.trim().length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `${data.provenanceType} requires both a valid public sourceUrl and sourceTitle`,
      path: ["sourceUrl"]
    });
  }
}

export const UpsertCompanyRequestSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "slug must use lowercase alphanumeric and hyphens only"),
  name: z.string().trim().min(2).max(160),
  officialDomain: PublicUrlOnlyHostSchema.nullable().optional(),
  engineeringBlogUrl: SafeSourceUrlSchema.nullable().optional(),
  isSynthetic: z.boolean().default(false)
});
export type UpsertCompanyRequest = z.infer<typeof UpsertCompanyRequestSchema>;

export const UpsertCompanyRoleRequestSchema = z.object({
  title: z.string().trim().min(2).max(160),
  normalizedRole: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9-]+$/),
  department: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(12000).nullable().optional(),
  expectations: z.record(z.unknown()).default({}),
  isSynthetic: z.boolean().default(false)
});
export type UpsertCompanyRoleRequest = z.infer<typeof UpsertCompanyRoleRequestSchema>;

export const IngestJobDescriptionRequestSchema = z
  .object({
    roleNormalized: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/),
    roleTitle: z.string().trim().min(2).max(160).optional(),
    title: z.string().trim().min(3).max(250),
    content: z.string().trim().min(20).max(25000),
    expectations: z.record(z.unknown()).default({}),
    provenanceType: CompanyIntelligenceOriginSchema,
    sourceUrl: SafeSourceUrlSchema.nullable().optional(),
    sourceTitle: z.string().trim().min(1).max(250).nullable().optional(),
    publisher: z.string().trim().min(1).max(160).nullable().optional(),
    publicationDate: OptionalIsoDateTimeSchema,
    reliabilityTier: CompanyReliabilityTierSchema.optional(),
    confidenceScore: z.number().min(0).max(1).optional(),
    isSynthetic: z.boolean().default(false)
  })
  .superRefine((data, ctx) => validateProvenanceFields(data, ctx));
export type IngestJobDescriptionRequest = z.infer<typeof IngestJobDescriptionRequestSchema>;

export const UpsertInterviewRoundRequestSchema = z
  .object({
    roleNormalized: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/).nullable().optional(),
    roundOrder: z.number().int().min(1).max(20),
    roundType: CompanyRoundTypeSchema,
    title: z.string().trim().min(2).max(200),
    typicalDurationMin: z.number().int().min(5).max(480).nullable().optional(),
    description: z.string().trim().min(5).max(8000),
    focusAreas: z.array(z.string().trim().min(1).max(120)).default([]),
    kbDomainHints: z.array(z.string().trim().min(1).max(80)).default([]),
    provenanceType: CompanyIntelligenceOriginSchema,
    sourceUrl: SafeSourceUrlSchema.nullable().optional(),
    sourceTitle: z.string().trim().min(1).max(250).nullable().optional(),
    publicationDate: OptionalIsoDateTimeSchema,
    reliabilityTier: CompanyReliabilityTierSchema.optional(),
    isSynthetic: z.boolean().default(false)
  })
  .superRefine((data, ctx) => validateProvenanceFields(data, ctx));
export type UpsertInterviewRoundRequest = z.infer<typeof UpsertInterviewRoundRequestSchema>;

export const IngestCompanySourceRequestSchema = z
  .object({
    roleNormalized: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/).nullable().optional(),
    provenanceType: CompanyIntelligenceOriginSchema,
    sourceUrl: SafeSourceUrlSchema.nullable().optional(),
    sourceTitle: z.string().trim().min(1).max(300).nullable().optional(),
    publisher: z.string().trim().min(1).max(160).nullable().optional(),
    searchProvider: z.string().trim().min(1).max(80).default("MANUAL_CURATED"),
    publicationDate: OptionalIsoDateTimeSchema,
    rawSnippet: z.string().trim().min(10).max(20000),
    reliabilityTier: CompanyReliabilityTierSchema.optional(),
    confidenceScore: z.number().min(0).max(1).optional(),
    isSynthetic: z.boolean().default(false),
    metadata: z.record(z.unknown()).default({})
  })
  .superRefine((data, ctx) => validateProvenanceFields(data, ctx));
export type IngestCompanySourceRequest = z.infer<typeof IngestCompanySourceRequestSchema>;

export const ReportedQuestionInputSchema = z
  .object({
    questionText: z.string().trim().min(8).max(4000),
    questionCategory: CompanyQuestionCategorySchema.default("OTHER"),
    provenanceType: CompanyIntelligenceOriginSchema,
    sourceUrl: SafeSourceUrlSchema.nullable().optional(),
    sourceTitle: z.string().trim().min(1).max(300).nullable().optional(),
    publicationDate: OptionalIsoDateTimeSchema,
    reportedInterviewDate: OptionalIsoDateTimeSchema,
    reliabilityTier: CompanyReliabilityTierSchema.optional(),
    confidenceScore: z.number().min(0).max(1).optional(),
    kbDomainHints: z.array(z.string().trim().min(1).max(80)).default([]),
    isSynthetic: z.boolean().default(false)
  })
  .superRefine((data, ctx) => validateProvenanceFields(data, ctx));
export type ReportedQuestionInput = z.infer<typeof ReportedQuestionInputSchema>;

export const IngestInterviewExperienceRequestSchema = z
  .object({
    roleNormalized: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/).nullable().optional(),
    roundType: CompanyRoundTypeSchema,
    roundName: z.string().trim().max(160).nullable().optional(),
    outcome: CompanyExperienceOutcomeSchema.default("UNKNOWN"),
    reportedDifficultyLabel: z.string().trim().max(60).nullable().optional(),
    reportedInterviewDate: OptionalIsoDateTimeSchema,
    publicationDate: OptionalIsoDateTimeSchema,
    provenanceType: CompanyIntelligenceOriginSchema,
    sourceUrl: SafeSourceUrlSchema.nullable().optional(),
    sourceTitle: z.string().trim().min(1).max(300).nullable().optional(),
    publisher: z.string().trim().min(1).max(160).nullable().optional(),
    summary: z.string().trim().min(15).max(15000),
    reportedQuestions: z.array(ReportedQuestionInputSchema).default([]),
    reliabilityTier: CompanyReliabilityTierSchema.optional(),
    confidenceScore: z.number().min(0).max(1).optional(),
    isSynthetic: z.boolean().default(false)
  })
  .superRefine((data, ctx) => validateProvenanceFields(data, ctx));
export type IngestInterviewExperienceRequest = z.infer<
  typeof IngestInterviewExperienceRequestSchema
>;

export const DiscoverCompanySourcesRequestSchema = z.object({
  query: z.string().trim().min(2).max(500),
  roleNormalized: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/).optional(),
  roleTitle: z.string().trim().min(2).max(160).optional(),
  provenanceHint: z
    .enum(["OFFICIAL_COMPANY_INFO", "CANDIDATE_REPORTED", "THIRD_PARTY_ARTICLE"])
    .optional(),
  maxResults: z.number().int().min(1).max(15).default(5)
});
export type DiscoverCompanySourcesRequest = z.infer<typeof DiscoverCompanySourcesRequestSchema>;

export const CompanySearchRequestSchema = z.object({
  query: z.string().trim().max(200).optional(),
  roleQuery: z.string().trim().max(120).optional(),
  includeSynthetic: z.boolean().default(true),
  limit: z.number().int().min(1).max(50).default(20)
});
export type CompanySearchRequest = z.infer<typeof CompanySearchRequestSchema>;

export const CompanyRetrieveRequestSchema = z.object({
  companySlug: z.string().trim().min(1).max(80).optional(),
  roleNormalized: z.string().trim().min(1).max(120).optional(),
  query: z.string().trim().max(500).optional(),
  provenanceTypes: z.array(CompanyIntelligenceOriginSchema).optional(),
  roundTypes: z.array(CompanyRoundTypeSchema).optional(),
  questionCategories: z.array(CompanyQuestionCategorySchema).optional(),
  minConfidence: z.number().min(0).max(1).default(0),
  includeAiSuggestions: z.boolean().default(false),
  includeSynthetic: z.boolean().default(true),
  limit: z.number().int().min(1).max(50).default(20)
});
export type CompanyRetrieveRequest = z.infer<typeof CompanyRetrieveRequestSchema>;

export const InternalCompanySearchRequestSchema = z.object({
  requestId: z.string().uuid(),
  companyName: z.string().min(1).max(160),
  officialDomain: z.string().nullable().optional(),
  roleTitle: z.string().nullable().optional(),
  query: z.string().min(2).max(500),
  maxResults: z.number().int().min(1).max(15).default(5)
});
export type InternalCompanySearchRequest = z.infer<typeof InternalCompanySearchRequestSchema>;

export const InternalCompanySearchHitSchema = z.object({
  url: SafeSourceUrlSchema,
  title: z.string().min(1),
  snippet: z.string(),
  publisher: z.string().nullable().optional(),
  publicationDate: z.string().nullable().optional(),
  provenanceType: z.enum(["OFFICIAL_COMPANY_INFO", "CANDIDATE_REPORTED", "THIRD_PARTY_ARTICLE"]),
  reliabilityTier: CompanyReliabilityTierSchema,
  confidenceScore: z.number().min(0).max(1),
  injectionFlags: z.array(z.string()).default([])
});
export type InternalCompanySearchHit = z.infer<typeof InternalCompanySearchHitSchema>;

export const InternalCompanySearchResponseSchema = z.object({
  requestId: z.string().uuid(),
  providerUsed: z.string(),
  retrievedAt: z.string().datetime({ offset: true }),
  hits: z.array(InternalCompanySearchHitSchema)
});
export type InternalCompanySearchResponse = z.infer<typeof InternalCompanySearchResponseSchema>;
