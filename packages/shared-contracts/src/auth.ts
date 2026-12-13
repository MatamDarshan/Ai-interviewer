import { z } from "zod";
import { ConsentTypeSchema, UserRoleSchema } from "./enums.js";
import { CandidateProfileDtoSchema, UserSummarySchema } from "./core-entities.js";

export const PasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters")
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter")
  .regex(/[0-9]/, "Password must contain at least one digit");

export const RegisterRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: PasswordSchema,
  fullName: z.string().trim().min(1).max(200)
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128)
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const RefreshRequestSchema = z.object({
  refreshToken: z.string().min(16).optional()
});
export type RefreshRequest = z.infer<typeof RefreshRequestSchema>;

export const AuthSessionResponseSchema = z.object({
  accessToken: z.string().min(1),
  tokenType: z.literal("Bearer"),
  expiresInSec: z.number().int().positive(),
  user: UserSummarySchema,
  candidateProfile: CandidateProfileDtoSchema.nullable()
});
export type AuthSessionResponse = z.infer<typeof AuthSessionResponseSchema>;

export const AuthSessionItemSchema = z.object({
  id: z.string().uuid(),
  createdAt: z.string().datetime({ offset: true }),
  expiresAt: z.string().datetime({ offset: true }),
  userAgent: z.string().nullable()
});
export type AuthSessionItem = z.infer<typeof AuthSessionItemSchema>;

export const UpdateCandidateProfileRequestSchema = z
  .object({
    fullName: z.string().trim().min(1).max(200).optional(),
    yearsExperience: z.number().min(0).max(70).nullable().optional(),
    targetRoles: z.array(z.string().trim().min(1).max(100)).max(20).optional()
  })
  .refine(
    (data) =>
      data.fullName !== undefined ||
      data.yearsExperience !== undefined ||
      data.targetRoles !== undefined,
    { message: "At least one field must be provided to update" }
  );
export type UpdateCandidateProfileRequest = z.infer<typeof UpdateCandidateProfileRequestSchema>;

export const RecordConsentRequestSchema = z.object({
  consentType: ConsentTypeSchema,
  granted: z.boolean(),
  sessionId: z.string().uuid().optional()
});
export type RecordConsentRequest = z.infer<typeof RecordConsentRequestSchema>;

export const CandidateConsentDtoSchema = z.object({
  id: z.string().uuid(),
  candidateId: z.string().uuid(),
  sessionId: z.string().uuid().nullable(),
  consentType: ConsentTypeSchema,
  granted: z.boolean(),
  grantedAt: z.string().datetime({ offset: true })
});
export type CandidateConsentDto = z.infer<typeof CandidateConsentDtoSchema>;

export const AdminUpdateUserRoleRequestSchema = z.object({
  role: UserRoleSchema
});
export type AdminUpdateUserRoleRequest = z.infer<typeof AdminUpdateUserRoleRequestSchema>;

export const AdminUpdateUserStatusRequestSchema = z.object({
  isActive: z.boolean()
});
export type AdminUpdateUserStatusRequest = z.infer<typeof AdminUpdateUserStatusRequestSchema>;

export const AuditLogDtoSchema = z.object({
  id: z.string(),
  actorUserId: z.string().uuid().nullable(),
  actorRole: UserRoleSchema.nullable(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: z.string().nullable(),
  correlationId: z.string().nullable(),
  metadata: z.record(z.unknown()),
  createdAt: z.string().datetime({ offset: true })
});
export type AuditLogDto = z.infer<typeof AuditLogDtoSchema>;

export const SystemConfigDtoSchema = z.object({
  key: z.string(),
  value: z.record(z.unknown()),
  description: z.string().nullable(),
  updatedByUserId: z.string().uuid().nullable(),
  updatedAt: z.string().datetime({ offset: true })
});
export type SystemConfigDto = z.infer<typeof SystemConfigDtoSchema>;

export const UpsertSystemConfigRequestSchema = z.object({
  value: z.record(z.unknown()),
  description: z.string().max(500).optional()
});
export type UpsertSystemConfigRequest = z.infer<typeof UpsertSystemConfigRequestSchema>;
