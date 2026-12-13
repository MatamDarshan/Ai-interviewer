import type { Prisma, PrismaClient } from "@prisma/client";
import type { UserRole } from "@interviewer/shared-contracts";
import { getEnv } from "../../config/env.js";
import { hashIpAddress } from "../../lib/crypto.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";

export type DbClient = PrismaClient | Prisma.TransactionClient;

export interface RecordAuditParams {
  actorUserId?: string | null;
  actorRole?: UserRole | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  ipAddress?: string;
  correlationId?: string;
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(
  params: RecordAuditParams,
  db: DbClient = prisma
): Promise<void> {
  const env = getEnv();
  try {
    await db.auditLog.create({
      data: {
        actorUserId: params.actorUserId ?? null,
        actorRole: params.actorRole ?? null,
        action: params.action,
        resourceType: params.resourceType,
        resourceId: params.resourceId ?? null,
        ipHash: hashIpAddress(params.ipAddress, env.JWT_REFRESH_SECRET),
        correlationId: params.correlationId ?? null,
        metadata: (params.metadata ?? {}) as Prisma.InputJsonValue
      }
    });
  } catch (err) {
    logger.warn(
      {
        err,
        action: params.action,
        resourceType: params.resourceType,
        correlationId: params.correlationId
      },
      "Failed to write audit log"
    );
  }
}
