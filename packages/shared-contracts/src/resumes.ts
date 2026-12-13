import { z } from "zod";
import { ParseStatusSchema, ScanStatusSchema } from "./enums.js";

export const ClaimTypeSchema = z.enum([
  "EDUCATION",
  "SKILL",
  "LANGUAGE",
  "EXPERIENCE",
  "PROJECT",
  "TECHNOLOGY",
  "CERTIFICATION",
  "ACHIEVEMENT",
  "CONCEPT"
]);
export type ClaimType = z.infer<typeof ClaimTypeSchema>;

export const ClaimSourceTypeSchema = z.enum(["EXPLICITLY_STATED", "AI_INFERRED"]);
export type ClaimSourceType = z.infer<typeof ClaimSourceTypeSchema>;

export const VerificationPrioritySchema = z.enum(["HIGH", "MEDIUM", "LOW"]);
export type VerificationPriority = z.infer<typeof VerificationPrioritySchema>;

export const ExplicitEvidenceItemSchema = z.object({
  label: z.string().min(1),
  detail: z.string().nullable().optional(),
  evidenceExcerpt: z.string().min(1),
  evidenceVerified: z.boolean().default(false),
  confidence: z.number().min(0).max(1)
});
export type ExplicitEvidenceItem = z.infer<typeof ExplicitEvidenceItemSchema>;

export const ExtractedProjectSchema = z.object({
  name: z.string().min(1),
  summary: z.string().min(1),
  technologies: z.array(z.string()),
  technicalConceptsExplicit: z.array(z.string()),
  technicalConceptsInferred: z.array(
    z.object({
      concept: z.string().min(1),
      rationale: z.string().min(1),
      confidence: z.number().min(0).max(1)
    })
  ),
  evidenceExcerpt: z.string().min(1),
  evidenceVerified: z.boolean().default(false),
  confidence: z.number().min(0).max(1)
});
export type ExtractedProject = z.infer<typeof ExtractedProjectSchema>;

export const ResumeExplicitDataSchema = z.object({
  education: z.array(ExplicitEvidenceItemSchema),
  skills: z.array(ExplicitEvidenceItemSchema),
  programmingLanguages: z.array(ExplicitEvidenceItemSchema),
  experience: z.array(ExplicitEvidenceItemSchema),
  projects: z.array(ExtractedProjectSchema),
  technologies: z.array(ExplicitEvidenceItemSchema),
  certifications: z.array(ExplicitEvidenceItemSchema),
  achievements: z.array(ExplicitEvidenceItemSchema)
});
export type ResumeExplicitData = z.infer<typeof ResumeExplicitDataSchema>;

export const ResumeInferredInsightSchema = z.object({
  concept: z.string().min(1),
  category: z.string().min(1),
  rationale: z.string().min(1),
  evidenceExcerpt: z.string().min(1),
  evidenceVerified: z.boolean().default(false),
  confidence: z.number().min(0).max(1)
});
export type ResumeInferredInsight = z.infer<typeof ResumeInferredInsightSchema>;

export const ResumeClaimDtoSchema = z.object({
  id: z.string().uuid(),
  resumeId: z.string().uuid(),
  claimType: ClaimTypeSchema,
  sourceType: ClaimSourceTypeSchema,
  statement: z.string(),
  evidenceExcerpt: z.string(),
  evidenceVerified: z.boolean(),
  confidenceScore: z.number().min(0).max(1),
  technicalConcepts: z.array(z.string()),
  verificationPriority: VerificationPrioritySchema,
  probingAngles: z.array(z.string()),
  createdAt: z.string().datetime({ offset: true })
});
export type ResumeClaimDto = z.infer<typeof ResumeClaimDtoSchema>;

export const ResumeAnalysisDtoSchema = z.object({
  id: z.string().uuid(),
  resumeId: z.string().uuid(),
  summary: z.string(),
  explicitData: ResumeExplicitDataSchema,
  inferredInsights: z.array(ResumeInferredInsightSchema),
  providerUsed: z.string(),
  modelUsed: z.string(),
  promptVersion: z.string(),
  createdAt: z.string().datetime({ offset: true })
});
export type ResumeAnalysisDto = z.infer<typeof ResumeAnalysisDtoSchema>;

export const ResumeListItemDtoSchema = z.object({
  id: z.string().uuid(),
  candidateId: z.string().uuid(),
  originalFilename: z.string(),
  mimeType: z.string(),
  fileSizeBytes: z.number().int().positive(),
  scanStatus: ScanStatusSchema,
  parseStatus: ParseStatusSchema,
  isActive: z.boolean(),
  replacedByResumeId: z.string().uuid().nullable(),
  quarantineReason: z.string().nullable(),
  parseError: z.string().nullable(),
  injectionFlags: z.array(z.string()),
  parsedAt: z.string().datetime({ offset: true }).nullable(),
  expiresAt: z.string().datetime({ offset: true }),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true })
});
export type ResumeListItemDto = z.infer<typeof ResumeListItemDtoSchema>;

export const ResumeDetailDtoSchema = ResumeListItemDtoSchema.extend({
  analysis: ResumeAnalysisDtoSchema.nullable(),
  claims: z.array(ResumeClaimDtoSchema)
});
export type ResumeDetailDto = z.infer<typeof ResumeDetailDtoSchema>;

export const InternalResumeAnalyzeRequestSchema = z.object({
  requestId: z.string().uuid(),
  resumeId: z.string().uuid(),
  mimeType: z.enum([
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ]),
  filename: z.string().min(1).max(255),
  contentBase64: z.string().min(1)
});
export type InternalResumeAnalyzeRequest = z.infer<typeof InternalResumeAnalyzeRequestSchema>;

export const InternalResumeClaimInputSchema = z.object({
  claimType: ClaimTypeSchema,
  sourceType: ClaimSourceTypeSchema,
  statement: z.string().min(1),
  evidenceExcerpt: z.string().min(1),
  evidenceVerified: z.boolean(),
  confidenceScore: z.number().min(0).max(1),
  technicalConcepts: z.array(z.string()),
  verificationPriority: VerificationPrioritySchema,
  probingAngles: z.array(z.string())
});

export const InternalResumeAnalyzeResponseSchema = z.object({
  requestId: z.string().uuid(),
  resumeId: z.string().uuid(),
  extractedText: z.string(),
  injectionFlags: z.array(z.string()),
  summary: z.string(),
  explicitData: ResumeExplicitDataSchema,
  inferredInsights: z.array(ResumeInferredInsightSchema),
  claims: z.array(InternalResumeClaimInputSchema),
  providerUsed: z.string(),
  modelUsed: z.string(),
  promptVersion: z.string()
});
export type InternalResumeAnalyzeResponse = z.infer<typeof InternalResumeAnalyzeResponseSchema>;
