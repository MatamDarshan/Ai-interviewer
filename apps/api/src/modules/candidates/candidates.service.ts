import type { Prisma } from "@prisma/client";
import type {
  CandidateConsentDto,
  CandidateProfileDto,
  ConsentType,
  RecordConsentRequest,
  UpdateCandidateProfileRequest,
  UserRole
} from "@interviewer/shared-contracts";
import { getEnv } from "../../config/env.js";
import { hashIpAddress } from "../../lib/crypto.js";
import { BadRequestError, NotFoundError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditLog } from "../audit/audit.service.js";
import { toCandidateProfileDto, type RequestMeta } from "../auth/auth.service.js";

function toConsentDto(row: {
  id: string;
  candidateId: string;
  sessionId: string | null;
  consentType: ConsentType;
  granted: boolean;
  grantedAt: Date;
}): CandidateConsentDto {
  return {
    id: row.id,
    candidateId: row.candidateId,
    sessionId: row.sessionId,
    consentType: row.consentType,
    granted: row.granted,
    grantedAt: row.grantedAt.toISOString()
  };
}

export async function getMyCandidateProfile(userId: string): Promise<CandidateProfileDto> {
  const profile = await prisma.candidateProfile.findFirst({
    where: { userId, deletedAt: null }
  });
  if (!profile) {
    throw new NotFoundError("Candidate profile not found", "CANDIDATE_PROFILE_NOT_FOUND");
  }
  return toCandidateProfileDto(profile)!;
}

export async function updateMyCandidateProfile(params: {
  userId: string;
  actorRole: UserRole;
  input: UpdateCandidateProfileRequest;
  meta: RequestMeta;
}): Promise<CandidateProfileDto> {
  const existing = await prisma.candidateProfile.findFirst({
    where: { userId: params.userId, deletedAt: null }
  });
  if (!existing) {
    throw new NotFoundError("Candidate profile not found", "CANDIDATE_PROFILE_NOT_FOUND");
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.candidateProfile.update({
      where: { id: existing.id },
      data: {
        ...(params.input.fullName !== undefined ? { fullName: params.input.fullName } : {}),
        ...(params.input.yearsExperience !== undefined
          ? { yearsExperience: params.input.yearsExperience }
          : {}),
        ...(params.input.targetRoles !== undefined
          ? { targetRoles: params.input.targetRoles as Prisma.InputJsonValue }
          : {})
      }
    });

    await recordAuditLog(
      {
        actorUserId: params.userId,
        actorRole: params.actorRole,
        action: "CANDIDATE_PROFILE_UPDATED",
        resourceType: "candidate_profile",
        resourceId: updated.id,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId,
        metadata: {
          updatedFields: Object.keys(params.input)
        }
      },
      tx
    );

    return toCandidateProfileDto(updated)!;
  });
}

export async function listMyConsents(userId: string): Promise<{
  latestByType: Partial<Record<ConsentType, CandidateConsentDto>>;
  history: CandidateConsentDto[];
}> {
  const profile = await prisma.candidateProfile.findFirst({
    where: { userId, deletedAt: null },
    select: { id: true }
  });
  if (!profile) {
    throw new NotFoundError("Candidate profile not found", "CANDIDATE_PROFILE_NOT_FOUND");
  }

  const rows = await prisma.candidateConsent.findMany({
    where: { candidateId: profile.id },
    orderBy: { grantedAt: "desc" },
    take: 100
  });

  const history = rows.map(toConsentDto);
  const latestByType: Partial<Record<ConsentType, CandidateConsentDto>> = {};
  for (const item of history) {
    if (!latestByType[item.consentType]) {
      latestByType[item.consentType] = item;
    }
  }

  return { latestByType, history };
}

export async function recordMyConsent(params: {
  userId: string;
  actorRole: UserRole;
  input: RecordConsentRequest;
  meta: RequestMeta;
}): Promise<CandidateConsentDto> {
  const profile = await prisma.candidateProfile.findFirst({
    where: { userId: params.userId, deletedAt: null },
    select: { id: true }
  });
  if (!profile) {
    throw new NotFoundError("Candidate profile not found", "CANDIDATE_PROFILE_NOT_FOUND");
  }

  if (params.input.sessionId) {
    const ownedSession = await prisma.interviewSession.findFirst({
      where: { id: params.input.sessionId, candidateId: profile.id },
      select: { id: true }
    });
    if (!ownedSession) {
      throw new BadRequestError("Session does not belong to this candidate", "INVALID_SESSION_ID");
    }
  }

  const env = getEnv();
  return prisma.$transaction(async (tx) => {
    const created = await tx.candidateConsent.create({
      data: {
        candidateId: profile.id,
        sessionId: params.input.sessionId ?? null,
        consentType: params.input.consentType,
        granted: params.input.granted,
        ipHash: hashIpAddress(params.meta.ipAddress, env.JWT_REFRESH_SECRET)
      }
    });

    await recordAuditLog(
      {
        actorUserId: params.userId,
        actorRole: params.actorRole,
        action: "CANDIDATE_CONSENT_RECORDED",
        resourceType: "candidate_consent",
        resourceId: created.id,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId,
        metadata: {
          consentType: created.consentType,
          granted: created.granted,
          sessionId: created.sessionId
        }
      },
      tx
    );

    return toConsentDto(created);
  });
}
