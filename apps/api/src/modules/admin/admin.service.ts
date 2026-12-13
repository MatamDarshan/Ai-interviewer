import type { Prisma } from "@prisma/client";
import type {
  AuditLogDto,
  SystemConfigDto,
  UpsertSystemConfigRequest,
  UserRole,
  UserSummary
} from "@interviewer/shared-contracts";
import { BadRequestError, NotFoundError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditLog } from "../audit/audit.service.js";
import type { RequestMeta } from "../auth/auth.service.js";

export async function listUsers(params: { limit: number; offset: number }): Promise<{
  items: UserSummary[];
  total: number;
}> {
  const [users, total] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      take: params.limit,
      skip: params.offset,
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true
      }
    }),
    prisma.user.count()
  ]);

  return {
    items: users.map((u) => ({
      id: u.id,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      createdAt: u.createdAt.toISOString()
    })),
    total
  };
}

export async function updateUserRole(params: {
  actorUserId: string;
  targetUserId: string;
  role: UserRole;
  meta: RequestMeta;
}): Promise<UserSummary> {
  const target = await prisma.user.findUnique({ where: { id: params.targetUserId } });
  if (!target) {
    throw new NotFoundError("Target user not found");
  }

  if (target.role === "ADMIN" && params.role !== "ADMIN") {
    const activeAdminCount = await prisma.user.count({
      where: { role: "ADMIN", isActive: true }
    });
    if (activeAdminCount <= 1) {
      throw new BadRequestError(
        "Cannot demote the last active administrator",
        "LAST_ADMIN_PROTECTED"
      );
    }
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: target.id },
      data: { role: params.role },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true
      }
    });

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        actorRole: "ADMIN",
        action: "ADMIN_USER_ROLE_UPDATED",
        resourceType: "user",
        resourceId: updated.id,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId,
        metadata: { previousRole: target.role, newRole: updated.role }
      },
      tx
    );

    return {
      id: updated.id,
      email: updated.email,
      role: updated.role,
      isActive: updated.isActive,
      createdAt: updated.createdAt.toISOString()
    };
  });
}

export async function updateUserStatus(params: {
  actorUserId: string;
  targetUserId: string;
  isActive: boolean;
  meta: RequestMeta;
}): Promise<UserSummary> {
  if (params.actorUserId === params.targetUserId && !params.isActive) {
    throw new BadRequestError("Administrators cannot deactivate their own account", "SELF_DEACTIVATION_FORBIDDEN");
  }

  const target = await prisma.user.findUnique({ where: { id: params.targetUserId } });
  if (!target) {
    throw new NotFoundError("Target user not found");
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: target.id },
      data: { isActive: params.isActive },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true
      }
    });

    if (!params.isActive) {
      await tx.refreshToken.updateMany({
        where: { userId: updated.id, revokedAt: null },
        data: { revokedAt: new Date() }
      });
    }

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        actorRole: "ADMIN",
        action: "ADMIN_USER_STATUS_UPDATED",
        resourceType: "user",
        resourceId: updated.id,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId,
        metadata: { previousIsActive: target.isActive, isActive: updated.isActive }
      },
      tx
    );

    return {
      id: updated.id,
      email: updated.email,
      role: updated.role,
      isActive: updated.isActive,
      createdAt: updated.createdAt.toISOString()
    };
  });
}

export async function listAuditLogs(params: {
  action?: string;
  actorUserId?: string;
  resourceType?: string;
  limit: number;
  offset: number;
}): Promise<{ items: AuditLogDto[]; total: number }> {
  const where: Prisma.AuditLogWhereInput = {
    ...(params.action ? { action: params.action } : {}),
    ...(params.actorUserId ? { actorUserId: params.actorUserId } : {}),
    ...(params.resourceType ? { resourceType: params.resourceType } : {})
  };

  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: params.limit,
      skip: params.offset
    }),
    prisma.auditLog.count({ where })
  ]);

  return {
    items: rows.map((row) => ({
      id: row.id.toString(),
      actorUserId: row.actorUserId,
      actorRole: row.actorRole,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      correlationId: row.correlationId,
      metadata:
        typeof row.metadata === "object" && row.metadata !== null && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : {},
      createdAt: row.createdAt.toISOString()
    })),
    total
  };
}

export async function listSystemConfigs(): Promise<SystemConfigDto[]> {
  const rows = await prisma.systemConfig.findMany({ orderBy: { key: "asc" } });
  return rows.map((row) => ({
    key: row.key,
    value:
      typeof row.value === "object" && row.value !== null && !Array.isArray(row.value)
        ? (row.value as Record<string, unknown>)
        : {},
    description: row.description,
    updatedByUserId: row.updatedByUserId,
    updatedAt: row.updatedAt.toISOString()
  }));
}

export async function upsertSystemConfig(params: {
  key: string;
  input: UpsertSystemConfigRequest;
  actorUserId: string;
  meta: RequestMeta;
}): Promise<SystemConfigDto> {
  return prisma.$transaction(async (tx) => {
    const saved = await tx.systemConfig.upsert({
      where: { key: params.key },
      update: {
        value: params.input.value as Prisma.InputJsonValue,
        ...(params.input.description !== undefined ? { description: params.input.description } : {}),
        updatedByUserId: params.actorUserId
      },
      create: {
        key: params.key,
        value: params.input.value as Prisma.InputJsonValue,
        description: params.input.description ?? null,
        updatedByUserId: params.actorUserId
      }
    });

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        actorRole: "ADMIN",
        action: "ADMIN_CONFIG_UPDATED",
        resourceType: "system_config",
        resourceId: saved.key,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId,
        metadata: { key: saved.key }
      },
      tx
    );

    return {
      key: saved.key,
      value:
        typeof saved.value === "object" && saved.value !== null && !Array.isArray(saved.value)
          ? (saved.value as Record<string, unknown>)
          : {},
      description: saved.description,
      updatedByUserId: saved.updatedByUserId,
      updatedAt: saved.updatedAt.toISOString()
    };
  });
}
