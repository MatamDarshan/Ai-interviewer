import { z } from "zod";

export const UserRoleSchema = z.enum(["CANDIDATE", "REVIEWER", "ADMIN"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const SessionStatusSchema = z.enum([
  "CREATED",
  "READY",
  "ACTIVE",
  "IN_PROGRESS",
  "PAUSED",
  "INTERRUPTED",
  "COMPLETED",
  "INCOMPLETE",
  "ABORTED",
  "CANCELLED",
  "FAILED"
]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const SectionStatusSchema = z.enum([
  "PENDING",
  "IN_PROGRESS",
  "EXTENDED",
  "COMPLETED",
  "SKIPPED_DISALLOWED"
]);
export type SectionStatus = z.infer<typeof SectionStatusSchema>;

export const QuestionProvenanceSchema = z.enum([
  "OFFICIAL_COMPANY",
  "CANDIDATE_REPORTED",
  "OBSERVED_PATTERN",
  "INDUSTRY_STANDARD",
  "AI_GENERATED",
  "N_A"
]);
export type QuestionProvenance = z.infer<typeof QuestionProvenanceSchema>;

export const ScanStatusSchema = z.enum(["PENDING", "CLEAN", "INFECTED", "FAILED"]);
export type ScanStatus = z.infer<typeof ScanStatusSchema>;

export const ParseStatusSchema = z.enum(["PENDING", "PROCESSING", "COMPLETED", "FAILED"]);
export type ParseStatus = z.infer<typeof ParseStatusSchema>;

export const ConsentTypeSchema = z.enum([
  "MICROPHONE_STREAMING",
  "TRANSCRIPT_RETENTION",
  "DATA_PROCESSING"
]);
export type ConsentType = z.infer<typeof ConsentTypeSchema>;

export const HealthStatusSchema = z.enum(["healthy", "degraded", "unhealthy"]);
export type HealthStatus = z.infer<typeof HealthStatusSchema>;
