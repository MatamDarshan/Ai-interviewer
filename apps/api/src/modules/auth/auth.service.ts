import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import type {
  AuthSessionItem,
  AuthSessionResponse,
  CandidateProfileDto,
  LoginRequest,
  RegisterRequest,
  UserSummary
} from "@interviewer/shared-contracts";
import { getEnv } from "../../config/env.js";
import {
  generateOpaqueToken,
  hashIpAddress,
  hashPassword,
  hashToken,
  signAccessToken,
  verifyPassword
} from "../../lib/crypto.js";
import { ConflictError, NotFoundError, UnauthorizedError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { getRedisClient } from "../../lib/redis.js";
import { recordAuditLog } from "../audit/audit.service.js";

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
  correlationId?: string;
}

export interface AuthResult {
  session: AuthSessionResponse;
  refreshToken: string;
  refreshExpiresAt: Date;
}

function toUserSummary(user: {
  id: string;
  email: string;
  role: "CANDIDATE" | "REVIEWER" | "ADMIN";
  isActive: boolean;
  createdAt: Date;
}): UserSummary {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString()
  };
}

export function toCandidateProfileDto(profile: {
  id: string;
  userId: string;
  fullName: string;
  yearsExperience: number | null;
  targetRoles: unknown;
  createdAt: Date;
  updatedAt: Date;
} | null): CandidateProfileDto | null {
  if (!profile) {
    return null;
  }
  return {
    id: profile.id,
    userId: profile.userId,
    fullName: profile.fullName,
    yearsExperience: profile.yearsExperience,
    targetRoles: Array.isArray(profile.targetRoles)
      ? profile.targetRoles.filter((v): v is string => typeof v === "string")
      : [],
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString()
  };
}

async function issueTokensForUser(params: {
  tx: Prisma.TransactionClient;
  user: {
    id: string;
    email: string;
    role: "CANDIDATE" | "REVIEWER" | "ADMIN";
    isActive: boolean;
    createdAt: Date;
    candidateProfile: {
      id: string;
      userId: string;
      fullName: string;
      yearsExperience: number | null;
      targetRoles: unknown;
      createdAt: Date;
      updatedAt: Date;
    } | null;
  };
  familyId?: string;
  meta: RequestMeta;
}): Promise<AuthResult & { refreshTokenId: string }> {
  const env = getEnv();
  const rawRefresh = generateOpaqueToken();
  const refreshHash = hashToken(rawRefresh);
  const refreshExpiresAt = new Date(
    Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000
  );
  const familyId = params.familyId ?? crypto.randomUUID();
  const jti = crypto.randomUUID();

  const createdRefresh = await params.tx.refreshToken.create({
    data: {
      userId: params.user.id,
      familyId,
      tokenHash: refreshHash,
      expiresAt: refreshExpiresAt,
      userAgent: params.meta.userAgent?.slice(0, 512) ?? null,
      ipHash: hashIpAddress(params.meta.ipAddress, env.JWT_REFRESH_SECRET)
    }
  });

  const accessToken = await signAccessToken({
    userId: params.user.id,
    email: params.user.email,
    role: params.user.role,
    jti,
    secret: env.JWT_ACCESS_SECRET,
    ttlSec: env.JWT_ACCESS_TTL_SEC
  });

  return {
    refreshTokenId: createdRefresh.id,
    refreshToken: rawRefresh,
    refreshExpiresAt,
    session: {
      accessToken,
      tokenType: "Bearer",
      expiresInSec: env.JWT_ACCESS_TTL_SEC,
      user: toUserSummary(params.user),
      candidateProfile: toCandidateProfileDto(params.user.candidateProfile)
    }
  };
}

export async function revokeAccessJti(jti: string, expUnixSec: number): Promise<void> {
  const remainingSec = expUnixSec - Math.floor(Date.now() / 1000);
  if (remainingSec <= 0) {
    return;
  }
  try {
    const redis = getRedisClient();
    if (redis.status === "wait") {
      await redis.connect();
    }
    await redis.set(`revoked:jti:${jti}`, "1", "EX", remainingSec);
  } catch {
    // Non-fatal if Redis is temporarily unavailable; short JWT TTL bounds exposure
  }
}

export async function registerCandidate(
  input: RegisterRequest,
  meta: RequestMeta
): Promise<AuthResult> {
  const email = input.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    throw new ConflictError("An account with this email already exists", "EMAIL_EXISTS");
  }

  const passwordHash = await hashPassword(input.password);

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email,
        passwordHash,
        role: "CANDIDATE",
        candidateProfile: {
          create: {
            fullName: input.fullName
          }
        }
      },
      include: {
        candidateProfile: true
      }
    });

    const issued = await issueTokensForUser({ tx, user, meta });

    await recordAuditLog(
      {
        actorUserId: user.id,
        actorRole: user.role,
        action: "AUTH_REGISTER",
        resourceType: "user",
        resourceId: user.id,
        ipAddress: meta.ipAddress,
        correlationId: meta.correlationId,
        metadata: { email: user.email }
      },
      tx
    );

    return {
      session: issued.session,
      refreshToken: issued.refreshToken,
      refreshExpiresAt: issued.refreshExpiresAt
    };
  });
}

export async function loginUser(
  input: LoginRequest,
  meta: RequestMeta
): Promise<AuthResult> {
  const email = input.email.toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email },
    include: { candidateProfile: true }
  });

  if (!user) {
    await recordAuditLog({
      action: "AUTH_LOGIN_FAILED",
      resourceType: "user",
      ipAddress: meta.ipAddress,
      correlationId: meta.correlationId,
      metadata: { reason: "invalid_credentials", email }
    });
    throw new UnauthorizedError("Invalid email or password", "INVALID_CREDENTIALS");
  }

  const passwordValid = await verifyPassword(user.passwordHash, input.password);
  if (!passwordValid) {
    await recordAuditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: "AUTH_LOGIN_FAILED",
      resourceType: "user",
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      correlationId: meta.correlationId,
      metadata: { reason: "invalid_credentials" }
    });
    throw new UnauthorizedError("Invalid email or password", "INVALID_CREDENTIALS");
  }

  if (!user.isActive) {
    await recordAuditLog({
      actorUserId: user.id,
      actorRole: user.role,
      action: "AUTH_LOGIN_FAILED",
      resourceType: "user",
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      correlationId: meta.correlationId,
      metadata: { reason: "account_inactive" }
    });
    throw new UnauthorizedError("Account is inactive", "ACCOUNT_INACTIVE");
  }

  return prisma.$transaction(async (tx) => {
    const issued = await issueTokensForUser({ tx, user, meta });

    await recordAuditLog(
      {
        actorUserId: user.id,
        actorRole: user.role,
        action: "AUTH_LOGIN_SUCCESS",
        resourceType: "session",
        resourceId: issued.refreshTokenId,
        ipAddress: meta.ipAddress,
        correlationId: meta.correlationId
      },
      tx
    );

    return {
      session: issued.session,
      refreshToken: issued.refreshToken,
      refreshExpiresAt: issued.refreshExpiresAt
    };
  });
}

export async function refreshSession(
  rawRefreshToken: string,
  meta: RequestMeta
): Promise<AuthResult> {
  const tokenHash = hashToken(rawRefreshToken);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: { candidateProfile: true }
      }
    }
  });

  if (!existing) {
    throw new UnauthorizedError("Invalid refresh token", "INVALID_REFRESH_TOKEN");
  }

  // Reuse detection: if a rotated/revoked token is replayed, revoke the entire token family.
  if (existing.revokedAt !== null) {
    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      await recordAuditLog(
        {
          actorUserId: existing.userId,
          actorRole: existing.user.role,
          action: "AUTH_TOKEN_REUSE_DETECTED",
          resourceType: "refresh_token_family",
          resourceId: existing.familyId,
          ipAddress: meta.ipAddress,
          correlationId: meta.correlationId
        },
        tx
      );
    });
    throw new UnauthorizedError("Refresh token reuse detected", "TOKEN_REUSE_DETECTED");
  }

  if (existing.expiresAt <= new Date()) {
    await prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() }
    });
    throw new UnauthorizedError("Refresh token expired", "REFRESH_TOKEN_EXPIRED");
  }

  if (!existing.user.isActive) {
    await prisma.refreshToken.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    throw new UnauthorizedError("Account is inactive", "ACCOUNT_INACTIVE");
  }

  return prisma.$transaction(async (tx) => {
    const issued = await issueTokensForUser({
      tx,
      user: existing.user,
      familyId: existing.familyId,
      meta
    });

    await tx.refreshToken.update({
      where: { id: existing.id },
      data: {
        revokedAt: new Date(),
        replacedByTokenId: issued.refreshTokenId
      }
    });

    await recordAuditLog(
      {
        actorUserId: existing.userId,
        actorRole: existing.user.role,
        action: "AUTH_TOKEN_REFRESH",
        resourceType: "session",
        resourceId: issued.refreshTokenId,
        ipAddress: meta.ipAddress,
        correlationId: meta.correlationId
      },
      tx
    );

    return {
      session: issued.session,
      refreshToken: issued.refreshToken,
      refreshExpiresAt: issued.refreshExpiresAt
    };
  });
}

export async function logoutSession(params: {
  rawRefreshToken?: string;
  authContext?: { userId: string; role: "CANDIDATE" | "REVIEWER" | "ADMIN"; jti: string; exp: number };
  meta: RequestMeta;
}): Promise<void> {
  if (params.authContext) {
    await revokeAccessJti(params.authContext.jti, params.authContext.exp);
  }

  let revokedUserId: string | null = params.authContext?.userId ?? null;
  let revokedTokenId: string | null = null;

  if (params.rawRefreshToken) {
    const tokenHash = hashToken(params.rawRefreshToken);
    const existing = await prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (existing && !existing.revokedAt) {
      await prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() }
      });
      revokedUserId = revokedUserId ?? existing.userId;
      revokedTokenId = existing.id;
    }
  }

  if (revokedUserId) {
    await recordAuditLog({
      actorUserId: revokedUserId,
      actorRole: params.authContext?.role ?? null,
      action: "AUTH_LOGOUT",
      resourceType: "session",
      resourceId: revokedTokenId,
      ipAddress: params.meta.ipAddress,
      correlationId: params.meta.correlationId
    });
  }
}

export async function logoutAllSessions(params: {
  userId: string;
  role: "CANDIDATE" | "REVIEWER" | "ADMIN";
  jti: string;
  exp: number;
  meta: RequestMeta;
}): Promise<void> {
  await revokeAccessJti(params.jti, params.exp);
  await prisma.$transaction(async (tx) => {
    const result = await tx.refreshToken.updateMany({
      where: { userId: params.userId, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    await recordAuditLog(
      {
        actorUserId: params.userId,
        actorRole: params.role,
        action: "AUTH_LOGOUT_ALL",
        resourceType: "user",
        resourceId: params.userId,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId,
        metadata: { revokedCount: result.count }
      },
      tx
    );
  });
}

export async function getCurrentUser(userId: string): Promise<{
  user: UserSummary;
  candidateProfile: CandidateProfileDto | null;
}> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { candidateProfile: true }
  });
  if (!user) {
    throw new NotFoundError("User not found");
  }
  return {
    user: toUserSummary(user),
    candidateProfile: toCandidateProfileDto(user.candidateProfile)
  };
}

export async function listActiveSessions(userId: string): Promise<AuthSessionItem[]> {
  const tokens = await prisma.refreshToken.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: new Date() }
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      createdAt: true,
      expiresAt: true,
      userAgent: true
    }
  });
  return tokens.map((t) => ({
    id: t.id,
    createdAt: t.createdAt.toISOString(),
    expiresAt: t.expiresAt.toISOString(),
    userAgent: t.userAgent
  }));
}

export async function revokeUserSessionById(params: {
  userId: string;
  role: "CANDIDATE" | "REVIEWER" | "ADMIN";
  sessionId: string;
  meta: RequestMeta;
}): Promise<void> {
  const existing = await prisma.refreshToken.findFirst({
    where: { id: params.sessionId, userId: params.userId, revokedAt: null }
  });
  if (!existing) {
    throw new NotFoundError("Active session not found");
  }

  await prisma.$transaction(async (tx) => {
    await tx.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() }
    });
    await recordAuditLog(
      {
        actorUserId: params.userId,
        actorRole: params.role,
        action: "AUTH_SESSION_REVOKED",
        resourceType: "session",
        resourceId: existing.id,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId
      },
      tx
    );
  });
}
