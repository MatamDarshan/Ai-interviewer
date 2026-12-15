import { Router, type Request } from "express";
import { z } from "zod";
import {
  AdminUpdateUserRoleRequestSchema,
  AdminUpdateUserStatusRequestSchema,
  UpsertSystemConfigRequestSchema
} from "@interviewer/shared-contracts";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import type { RequestMeta } from "../auth/auth.service.js";
import {
  listAuditLogs,
  listSystemConfigs,
  listUsers,
  updateUserRole,
  updateUserStatus,
  upsertSystemConfig
} from "./admin.service.js";
import { createInterviewSessionService } from "../interview-sessions/interviewSession.service.js";
import { createResumeService } from "../resumes/resumes.service.js";

const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0)
});

const AuditLogQuerySchema = PaginationQuerySchema.extend({
  action: z.string().trim().min(1).optional(),
  actorUserId: z.string().uuid().optional(),
  resourceType: z.string().trim().min(1).optional()
});

const UuidParamSchema = z.string().uuid();
const ConfigKeyParamSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9_.-]+$/i, "Invalid config key format");

function extractMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip,
    userAgent: req.header("user-agent"),
    correlationId: req.correlationId
  };
}

export function createAdminRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireRole("ADMIN"));

  router.get("/users", async (req, res, next) => {
    try {
      const query = PaginationQuerySchema.parse(req.query);
      const result = await listUsers(query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/users/:id/role", async (req, res, next) => {
    try {
      const targetUserId = UuidParamSchema.parse(req.params.id);
      const body = AdminUpdateUserRoleRequestSchema.parse(req.body);
      const updated = await updateUserRole({
        actorUserId: req.auth!.userId,
        targetUserId,
        role: body.role,
        meta: extractMeta(req)
      });
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/users/:id/status", async (req, res, next) => {
    try {
      const targetUserId = UuidParamSchema.parse(req.params.id);
      const body = AdminUpdateUserStatusRequestSchema.parse(req.body);
      const updated = await updateUserStatus({
        actorUserId: req.auth!.userId,
        targetUserId,
        isActive: body.isActive,
        meta: extractMeta(req)
      });
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.get("/audit-logs", async (req, res, next) => {
    try {
      const query = AuditLogQuerySchema.parse(req.query);
      const result = await listAuditLogs(query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/config", async (_req, res, next) => {
    try {
      const items = await listSystemConfigs();
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.put("/config/:key", async (req, res, next) => {
    try {
      const key = ConfigKeyParamSchema.parse(req.params.key);
      const input = UpsertSystemConfigRequestSchema.parse(req.body);
      const saved = await upsertSystemConfig({
        key,
        input,
        actorUserId: req.auth!.userId,
        meta: extractMeta(req)
      });
      res.status(200).json(saved);
    } catch (err) {
      next(err);
    }
  });

  router.post("/resumes/purge-expired", async (req, res, next) => {
    try {
      const resumeService = createResumeService();
      const result = await resumeService.purgeExpiredResumes({
        actorUserId: req.auth!.userId,
        meta: extractMeta(req)
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/retention/purge", async (req, res, next) => {
    try {
      const interviewSessionService = createInterviewSessionService();
      const result = await interviewSessionService.purgeExpiredRetentionData({
        actorUserId: req.auth!.userId,
        meta: extractMeta(req)
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
