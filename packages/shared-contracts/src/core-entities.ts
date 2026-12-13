import { z } from "zod";
import {
  ParseStatusSchema,
  ScanStatusSchema,
  SessionStatusSchema,
  UserRoleSchema
} from "./enums.js";

export const UserSummarySchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  role: UserRoleSchema,
  isActive: z.boolean(),
  createdAt: z.string().datetime({ offset: true })
});
export type UserSummary = z.infer<typeof UserSummarySchema>;

export const CandidateProfileDtoSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  fullName: z.string().min(1).max(200),
  yearsExperience: z.number().min(0).max(70).nullable(),
  targetRoles: z.array(z.string()),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true })
});
export type CandidateProfileDto = z.infer<typeof CandidateProfileDtoSchema>;

export const ResumeSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  candidateId: z.string().uuid(),
  originalFilename: z.string().min(1),
  mimeType: z.string().min(1),
  fileSizeBytes: z.number().int().positive(),
  scanStatus: ScanStatusSchema,
  parseStatus: ParseStatusSchema,
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime()
});
export type ResumeSummaryDto = z.infer<typeof ResumeSummaryDtoSchema>;

export const CompanySummaryDtoSchema = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1),
  name: z.string().min(1),
  officialDomain: z.string().nullable(),
  engineeringBlogUrl: z.string().url().nullable()
});
export type CompanySummaryDto = z.infer<typeof CompanySummaryDtoSchema>;

export const JobRoleSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid().nullable(),
  title: z.string().min(1),
  normalizedRole: z.string().min(1),
  description: z.string().nullable()
});
export type JobRoleSummaryDto = z.infer<typeof JobRoleSummaryDtoSchema>;

export const CreateInterviewSessionRequestSchema = z.object({
  candidateId: z.string().uuid(),
  resumeId: z.string().uuid(),
  companyId: z.string().uuid().nullable().optional(),
  jobRoleId: z.string().uuid(),
  customJobDescription: z.string().max(20000).optional()
});
export type CreateInterviewSessionRequest = z.infer<typeof CreateInterviewSessionRequestSchema>;

export const InterviewSessionDtoSchema = z.object({
  id: z.string().uuid(),
  candidateId: z.string().uuid(),
  resumeId: z.string().uuid(),
  companyId: z.string().uuid().nullable(),
  jobRoleId: z.string().uuid(),
  status: SessionStatusSchema,
  estimatedDurationSec: z.number().int().positive(),
  elapsedActiveSec: z.number().int().nonnegative(),
  extensionSec: z.number().int().nonnegative(),
  startedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  incompletionReason: z.string().nullable(),
  version: z.number().int().nonnegative(),
  createdAt: z.string().datetime()
});
export type InterviewSessionDto = z.infer<typeof InterviewSessionDtoSchema>;

export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    correlationId: z.string().optional(),
    details: z.unknown().optional()
  })
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
