import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import type {
  InternalResumeAnalyzeResponse,
  ResumeAnalysisDto,
  ResumeClaimDto,
  ResumeDetailDto,
  ResumeExplicitData,
  ResumeInferredInsight,
  ResumeListItemDto,
  UserRole
} from "@interviewer/shared-contracts";
import { analyzeResumeWithAiService } from "../../clients/aiServiceClient.js";
import { getEnv } from "../../config/env.js";
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditLog } from "../audit/audit.service.js";
import type { RequestMeta } from "../auth/auth.service.js";
import { createDefaultMalwareScanner, type MalwareScanner } from "./clamavScanner.js";
import {
  normalizeOriginalFilename,
  validateResumeFile,
  type AllowedResumeMime
} from "./fileValidator.js";
import { createDefaultResumeStorage, type ResumeStorage } from "./resumeStorage.js";

export type ResumeAnalyzeFn = (params: {
  resumeId: string;
  mimeType: AllowedResumeMime;
  filename: string;
  contentBuffer: Buffer;
  correlationId: string;
}) => Promise<InternalResumeAnalyzeResponse>;

export interface ResumeServiceDeps {
  storage?: ResumeStorage;
  scanner?: MalwareScanner;
  analyzeFn?: ResumeAnalyzeFn;
}

function toStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function toResumeListItemDto(row: {
  id: string;
  candidateId: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  scanStatus: "PENDING" | "CLEAN" | "INFECTED" | "FAILED";
  parseStatus: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  isActive: boolean;
  replacedByResumeId: string | null;
  quarantineReason: string | null;
  parseError: string | null;
  injectionFlags: unknown;
  parsedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}): ResumeListItemDto {
  return {
    id: row.id,
    candidateId: row.candidateId,
    originalFilename: row.originalFilename,
    mimeType: row.mimeType,
    fileSizeBytes: row.fileSizeBytes,
    scanStatus: row.scanStatus,
    parseStatus: row.parseStatus,
    isActive: row.isActive,
    replacedByResumeId: row.replacedByResumeId,
    quarantineReason: row.quarantineReason,
    parseError: row.parseError,
    injectionFlags: toStringArray(row.injectionFlags),
    parsedAt: row.parsedAt ? row.parsedAt.toISOString() : null,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function toAnalysisDto(
  row: {
    id: string;
    resumeId: string;
    summary: string;
    explicitData: unknown;
    inferredInsights: unknown;
    providerUsed: string;
    modelUsed: string;
    promptVersion: string;
    createdAt: Date;
  } | null
): ResumeAnalysisDto | null {
  if (!row) return null;
  return {
    id: row.id,
    resumeId: row.resumeId,
    summary: row.summary,
    explicitData: row.explicitData as ResumeExplicitData,
    inferredInsights: (Array.isArray(row.inferredInsights)
      ? row.inferredInsights
      : []) as ResumeInferredInsight[],
    providerUsed: row.providerUsed,
    modelUsed: row.modelUsed,
    promptVersion: row.promptVersion,
    createdAt: row.createdAt.toISOString()
  };
}

function toClaimDto(row: {
  id: string;
  resumeId: string;
  claimType:
    | "EDUCATION"
    | "SKILL"
    | "LANGUAGE"
    | "EXPERIENCE"
    | "PROJECT"
    | "TECHNOLOGY"
    | "CERTIFICATION"
    | "ACHIEVEMENT"
    | "CONCEPT";
  sourceType: "EXPLICITLY_STATED" | "AI_INFERRED";
  statement: string;
  evidenceExcerpt: string;
  evidenceVerified: boolean;
  confidenceScore: number;
  technicalConcepts: unknown;
  verificationPriority: "HIGH" | "MEDIUM" | "LOW";
  probingAngles: unknown;
  createdAt: Date;
}): ResumeClaimDto {
  return {
    id: row.id,
    resumeId: row.resumeId,
    claimType: row.claimType,
    sourceType: row.sourceType,
    statement: row.statement,
    evidenceExcerpt: row.evidenceExcerpt,
    evidenceVerified: row.evidenceVerified,
    confidenceScore: row.confidenceScore,
    technicalConcepts: toStringArray(row.technicalConcepts),
    verificationPriority: row.verificationPriority,
    probingAngles: toStringArray(row.probingAngles),
    createdAt: row.createdAt.toISOString()
  };
}

async function resolveCandidateIdForUser(userId: string): Promise<string> {
  const profile = await prisma.candidateProfile.findFirst({
    where: { userId, deletedAt: null },
    select: { id: true }
  });
  if (!profile) {
    throw new NotFoundError("Candidate profile not found", "CANDIDATE_PROFILE_NOT_FOUND");
  }
  return profile.id;
}

async function assertResumeOwnership(params: {
  resumeId: string;
  userId: string;
  actorRole: UserRole;
  allowExpired?: boolean;
}) {
  const resume = await prisma.resume.findFirst({
    where: {
      id: params.resumeId,
      deletedAt: null,
      ...(params.allowExpired ? {} : { expiresAt: { gt: new Date() } })
    },
    include: {
      candidate: { select: { userId: true } },
      analysis: true,
      claims: { orderBy: [{ sourceType: "asc" }, { verificationPriority: "asc" }] }
    }
  });
  if (!resume) {
    throw new NotFoundError("Resume not found", "RESUME_NOT_FOUND");
  }
  if (params.actorRole !== "ADMIN" && resume.candidate.userId !== params.userId) {
    throw new ForbiddenError("You do not have access to this resume", "RESUME_FORBIDDEN");
  }
  return resume;
}

async function persistAnalysisResult(params: {
  resumeId: string;
  userId: string;
  actorRole: UserRole;
  result: InternalResumeAnalyzeResponse;
  meta: RequestMeta;
}): Promise<ResumeDetailDto> {
  const updated = await prisma.$transaction(async (tx) => {
    await tx.resumeClaim.deleteMany({ where: { resumeId: params.resumeId } });

    await tx.resumeAnalysis.upsert({
      where: { resumeId: params.resumeId },
      update: {
        summary: params.result.summary,
        explicitData: params.result.explicitData as unknown as Prisma.InputJsonValue,
        inferredInsights: params.result.inferredInsights as unknown as Prisma.InputJsonValue,
        providerUsed: params.result.providerUsed,
        modelUsed: params.result.modelUsed,
        promptVersion: params.result.promptVersion
      },
      create: {
        resumeId: params.resumeId,
        summary: params.result.summary,
        explicitData: params.result.explicitData as unknown as Prisma.InputJsonValue,
        inferredInsights: params.result.inferredInsights as unknown as Prisma.InputJsonValue,
        providerUsed: params.result.providerUsed,
        modelUsed: params.result.modelUsed,
        promptVersion: params.result.promptVersion
      }
    });

    if (params.result.claims.length > 0) {
      await tx.resumeClaim.createMany({
        data: params.result.claims.map((claim) => ({
          resumeId: params.resumeId,
          claimType: claim.claimType,
          sourceType: claim.sourceType,
          statement: claim.statement,
          evidenceExcerpt: claim.evidenceExcerpt,
          evidenceVerified: claim.evidenceVerified,
          confidenceScore: claim.confidenceScore,
          technicalConcepts: claim.technicalConcepts as Prisma.InputJsonValue,
          verificationPriority: claim.verificationPriority,
          probingAngles: claim.probingAngles as Prisma.InputJsonValue
        }))
      });
    }

    const row = await tx.resume.update({
      where: { id: params.resumeId },
      data: {
        parseStatus: "COMPLETED",
        parseError: null,
        parsedAt: new Date(),
        extractedText: params.result.extractedText,
        injectionFlags: params.result.injectionFlags as Prisma.InputJsonValue,
        extractedProfile: params.result.explicitData as unknown as Prisma.InputJsonValue
      },
      include: {
        analysis: true,
        claims: { orderBy: [{ sourceType: "asc" }, { verificationPriority: "asc" }] }
      }
    });

    await recordAuditLog(
      {
        actorUserId: params.userId,
        actorRole: params.actorRole,
        action: "RESUME_ANALYZED",
        resourceType: "resume",
        resourceId: params.resumeId,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId,
        metadata: {
          providerUsed: params.result.providerUsed,
          modelUsed: params.result.modelUsed,
          claimCount: params.result.claims.length,
          injectionFlags: params.result.injectionFlags
        }
      },
      tx
    );

    if (params.result.injectionFlags.length > 0) {
      await recordAuditLog(
        {
          actorUserId: params.userId,
          actorRole: params.actorRole,
          action: "RESUME_INJECTION_FLAGGED",
          resourceType: "resume",
          resourceId: params.resumeId,
          ipAddress: params.meta.ipAddress,
          correlationId: params.meta.correlationId,
          metadata: { flags: params.result.injectionFlags }
        },
        tx
      );
    }

    return row;
  });

  return {
    ...toResumeListItemDto(updated),
    analysis: toAnalysisDto(updated.analysis),
    claims: updated.claims.map(toClaimDto)
  };
}

export function createResumeService(deps: ResumeServiceDeps = {}) {
  const storage = deps.storage ?? createDefaultResumeStorage();
  const scanner = deps.scanner ?? createDefaultMalwareScanner();
  const analyzeFn = deps.analyzeFn ?? analyzeResumeWithAiService;

  return {
    async uploadResume(params: {
      userId: string;
      actorRole: UserRole;
      originalFilename: string;
      declaredMime: string;
      buffer: Buffer;
      replaceResumeId?: string;
      meta: RequestMeta;
    }): Promise<ResumeDetailDto> {
      const env = getEnv();
      const candidateId = await resolveCandidateIdForUser(params.userId);
      const safeFilename = normalizeOriginalFilename(params.originalFilename);
      const sha256 = crypto.createHash("sha256").update(params.buffer).digest("hex");
      const resumeId = crypto.randomUUID();
      const expiresAt = new Date(
        Date.now() + env.RESUME_RETENTION_DAYS * 24 * 60 * 60 * 1000
      );

      if (params.replaceResumeId) {
        const toReplace = await prisma.resume.findFirst({
          where: { id: params.replaceResumeId, candidateId, deletedAt: null },
          select: { id: true }
        });
        if (!toReplace) {
          throw new NotFoundError(
            "Target resume to replace was not found",
            "REPLACE_TARGET_NOT_FOUND"
          );
        }
      }

      const validation = await validateResumeFile({
        filename: safeFilename,
        declaredMime: params.declaredMime,
        buffer: params.buffer,
        maxSizeBytes: env.MAX_RESUME_SIZE_BYTES
      });

      if (!validation.valid) {
        if (validation.suspicious) {
          const quarantineKey = await storage.quarantineSuspiciousFile(
            candidateId,
            resumeId,
            params.buffer
          );
          await prisma.$transaction(async (tx) => {
            await tx.resume.create({
              data: {
                id: resumeId,
                candidateId,
                originalFilename: safeFilename,
                storageKey: "",
                sha256,
                mimeType: params.declaredMime,
                fileSizeBytes: params.buffer.length,
                scanStatus: "INFECTED",
                parseStatus: "FAILED",
                isActive: false,
                quarantineKey,
                quarantineReason: validation.reason ?? "Suspicious file structure",
                parseError: validation.reason ?? "Suspicious file quarantined",
                expiresAt
              }
            });
            await recordAuditLog(
              {
                actorUserId: params.userId,
                actorRole: params.actorRole,
                action: "RESUME_SUSPICIOUS_QUARANTINED",
                resourceType: "resume",
                resourceId: resumeId,
                ipAddress: params.meta.ipAddress,
                correlationId: params.meta.correlationId,
                metadata: { reason: validation.reason, sha256 }
              },
              tx
            );
          });
          throw new AppError(
            422,
            "SUSPICIOUS_FILE_QUARANTINED",
            validation.reason ?? "Suspicious file quarantined"
          );
        }
        throw new BadRequestError(validation.reason ?? "Invalid resume file", "INVALID_RESUME_FILE");
      }

      const detectedMime = validation.detectedMime!;
      const scanResult = await scanner.scanBuffer(params.buffer);

      if (scanResult.status === "INFECTED") {
        const quarantineKey = await storage.quarantineSuspiciousFile(
          candidateId,
          resumeId,
          params.buffer
        );
        const reason = scanResult.signature
          ? `Malware detected: ${scanResult.signature}`
          : "Malware detected by ClamAV";

        await prisma.$transaction(async (tx) => {
          await tx.resume.create({
            data: {
              id: resumeId,
              candidateId,
              originalFilename: safeFilename,
              storageKey: "",
              sha256,
              mimeType: detectedMime,
              fileSizeBytes: params.buffer.length,
              scanStatus: "INFECTED",
              parseStatus: "FAILED",
              isActive: false,
              quarantineKey,
              quarantineReason: reason,
              parseError: reason,
              expiresAt
            }
          });
          await recordAuditLog(
            {
              actorUserId: params.userId,
              actorRole: params.actorRole,
              action: "RESUME_MALWARE_DETECTED",
              resourceType: "resume",
              resourceId: resumeId,
              ipAddress: params.meta.ipAddress,
              correlationId: params.meta.correlationId,
              metadata: { signature: scanResult.signature, sha256 }
            },
            tx
          );
        });
        throw new AppError(422, "MALWARE_DETECTED", reason);
      }

      if (scanResult.status === "ERROR") {
        await recordAuditLog({
          actorUserId: params.userId,
          actorRole: params.actorRole,
          action: "RESUME_SCAN_FAILED",
          resourceType: "resume",
          resourceId: resumeId,
          ipAddress: params.meta.ipAddress,
          correlationId: params.meta.correlationId,
          metadata: { detail: scanResult.detail }
        });
        throw new AppError(
          503,
          "MALWARE_SCANNER_UNAVAILABLE",
          scanResult.detail ?? "ClamAV malware scanner is unavailable"
        );
      }

      // Store clean file encrypted separately from extracted data
      const storageKey = await storage.saveCleanResume(candidateId, resumeId, params.buffer);

      await prisma.$transaction(async (tx) => {
        await tx.resume.create({
          data: {
            id: resumeId,
            candidateId,
            originalFilename: safeFilename,
            storageKey,
            sha256,
            mimeType: detectedMime,
            fileSizeBytes: params.buffer.length,
            scanStatus: "CLEAN",
            parseStatus: "PROCESSING",
            isActive: true,
            expiresAt
          }
        });

        if (params.replaceResumeId) {
          await tx.resume.update({
            where: { id: params.replaceResumeId },
            data: {
              isActive: false,
              replacedByResumeId: resumeId
            }
          });
        }

        await recordAuditLog(
          {
            actorUserId: params.userId,
            actorRole: params.actorRole,
            action: params.replaceResumeId ? "RESUME_REPLACED" : "RESUME_UPLOADED",
            resourceType: "resume",
            resourceId: resumeId,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: {
              filename: safeFilename,
              mimeType: detectedMime,
              fileSizeBytes: params.buffer.length,
              replacedResumeId: params.replaceResumeId ?? null
            }
          },
          tx
        );
      });

      // Run text extraction and Gemini analysis
      try {
        const analysisResult = await analyzeFn({
          resumeId,
          mimeType: detectedMime,
          filename: safeFilename,
          contentBuffer: params.buffer,
          correlationId: params.meta.correlationId ?? resumeId
        });

        return await persistAnalysisResult({
          resumeId,
          userId: params.userId,
          actorRole: params.actorRole,
          result: analysisResult,
          meta: params.meta
        });
      } catch (err) {
        const errMessage =
          err instanceof Error ? err.message : "Resume analysis failed";
        const failedRow = await prisma.resume.update({
          where: { id: resumeId },
          data: {
            parseStatus: "FAILED",
            parseError: errMessage.slice(0, 1000)
          }
        });
        return {
          ...toResumeListItemDto(failedRow),
          analysis: null,
          claims: []
        };
      }
    },

    async listMyResumes(userId: string): Promise<ResumeListItemDto[]> {
      const candidateId = await resolveCandidateIdForUser(userId);
      const rows = await prisma.resume.findMany({
        where: {
          candidateId,
          deletedAt: null,
          expiresAt: { gt: new Date() }
        },
        orderBy: { createdAt: "desc" }
      });
      return rows.map(toResumeListItemDto);
    },

    async getResumeDetail(params: {
      userId: string;
      actorRole: UserRole;
      resumeId: string;
    }): Promise<ResumeDetailDto> {
      const resume = await assertResumeOwnership(params);
      return {
        ...toResumeListItemDto(resume),
        analysis: toAnalysisDto(resume.analysis),
        claims: resume.claims.map(toClaimDto)
      };
    },

    async downloadResume(params: {
      userId: string;
      actorRole: UserRole;
      resumeId: string;
      meta: RequestMeta;
    }): Promise<{ filename: string; mimeType: string; buffer: Buffer }> {
      const resume = await assertResumeOwnership(params);
      if (resume.scanStatus !== "CLEAN" || !resume.storageKey) {
        throw new BadRequestError("Resume file is not available for download", "RESUME_NOT_CLEAN");
      }
      const buffer = await storage.readCleanResume(resume.storageKey);
      await recordAuditLog({
        actorUserId: params.userId,
        actorRole: params.actorRole,
        action: "RESUME_DOWNLOADED",
        resourceType: "resume",
        resourceId: resume.id,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId
      });
      return {
        filename: resume.originalFilename,
        mimeType: resume.mimeType,
        buffer
      };
    },

    async reparseResume(params: {
      userId: string;
      actorRole: UserRole;
      resumeId: string;
      meta: RequestMeta;
    }): Promise<ResumeDetailDto> {
      const resume = await assertResumeOwnership(params);
      if (resume.scanStatus !== "CLEAN" || !resume.storageKey) {
        throw new BadRequestError("Only clean resumes can be re-analyzed", "RESUME_NOT_CLEAN");
      }

      const buffer = await storage.readCleanResume(resume.storageKey);
      await prisma.resume.update({
        where: { id: resume.id },
        data: { parseStatus: "PROCESSING", parseError: null }
      });

      try {
        const analysisResult = await analyzeFn({
          resumeId: resume.id,
          mimeType: resume.mimeType as AllowedResumeMime,
          filename: resume.originalFilename,
          contentBuffer: buffer,
          correlationId: params.meta.correlationId ?? resume.id
        });
        return await persistAnalysisResult({
          resumeId: resume.id,
          userId: params.userId,
          actorRole: params.actorRole,
          result: analysisResult,
          meta: params.meta
        });
      } catch (err) {
        const errMessage = err instanceof Error ? err.message : "Resume analysis failed";
        const failed = await prisma.resume.update({
          where: { id: resume.id },
          data: { parseStatus: "FAILED", parseError: errMessage.slice(0, 1000) },
          include: {
            analysis: true,
            claims: { orderBy: [{ sourceType: "asc" }, { verificationPriority: "asc" }] }
          }
        });
        return {
          ...toResumeListItemDto(failed),
          analysis: toAnalysisDto(failed.analysis),
          claims: failed.claims.map(toClaimDto)
        };
      }
    },

    async deleteResume(params: {
      userId: string;
      actorRole: UserRole;
      resumeId: string;
      meta: RequestMeta;
    }): Promise<void> {
      const resume = await assertResumeOwnership({ ...params, allowExpired: true });
      if (resume.storageKey) {
        await storage.deleteStoredFile(resume.storageKey);
      }
      if (resume.quarantineKey) {
        await storage.deleteStoredFile(resume.quarantineKey);
      }

      const sessionRefCount = await prisma.interviewSession.count({
        where: { resumeId: resume.id }
      });

      await prisma.$transaction(async (tx) => {
        if (sessionRefCount === 0) {
          await tx.resume.delete({ where: { id: resume.id } });
        } else {
          await tx.resumeClaim.deleteMany({ where: { resumeId: resume.id } });
          await tx.resumeAnalysis.deleteMany({ where: { resumeId: resume.id } });
          await tx.resume.update({
            where: { id: resume.id },
            data: {
              deletedAt: new Date(),
              isActive: false,
              storageKey: "",
              quarantineKey: null,
              extractedText: null,
              extractedProfile: Prisma.DbNull
            }
          });
        }

        await recordAuditLog(
          {
            actorUserId: params.userId,
            actorRole: params.actorRole,
            action: "RESUME_DELETED",
            resourceType: "resume",
            resourceId: resume.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId
          },
          tx
        );
      });
    },

    async purgeExpiredResumes(params: {
      actorUserId?: string;
      meta?: RequestMeta;
    } = {}): Promise<{ purgedCount: number }> {
      const now = new Date();
      const expired = await prisma.resume.findMany({
        where: {
          expiresAt: { lte: now }
        },
        select: {
          id: true,
          storageKey: true,
          quarantineKey: true,
          deletedAt: true,
          _count: { select: { interviewSessions: true } }
        }
      });

      let purgedCount = 0;
      for (const item of expired) {
        try {
          if (item.storageKey) {
            await storage.deleteStoredFile(item.storageKey);
          }
          if (item.quarantineKey) {
            await storage.deleteStoredFile(item.quarantineKey);
          }

          if (item._count.interviewSessions === 0) {
            await prisma.resume.delete({ where: { id: item.id } });
            purgedCount += 1;
          } else if (!item.deletedAt) {
            await prisma.$transaction(async (tx) => {
              await tx.resumeClaim.deleteMany({ where: { resumeId: item.id } });
              await tx.resumeAnalysis.deleteMany({ where: { resumeId: item.id } });
              await tx.resume.update({
                where: { id: item.id },
                data: {
                  deletedAt: now,
                  isActive: false,
                  storageKey: "",
                  quarantineKey: null,
                  extractedText: null,
                  extractedProfile: Prisma.DbNull
                }
              });
            });
            purgedCount += 1;
          }
        } catch (err) {
          logger.warn({ err, resumeId: item.id }, "Failed to purge expired resume");
        }
      }

      if (purgedCount > 0) {
        await recordAuditLog({
          actorUserId: params.actorUserId ?? null,
          actorRole: params.actorUserId ? "ADMIN" : null,
          action: "RESUME_RETENTION_PURGED",
          resourceType: "resume",
          ipAddress: params.meta?.ipAddress,
          correlationId: params.meta?.correlationId,
          metadata: { purgedCount }
        });
      }

      return { purgedCount };
    }
  };
}

export type ResumeService = ReturnType<typeof createResumeService>;
