import { Router, type Request } from "express";
import { z } from "zod";
import {
  CreatePhase5SessionRequestSchema,
  InterviewSessionLifecycleActionSchema,
  SubmitInterviewAnswerRequestSchema
} from "@interviewer/shared-contracts";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rateLimiter.js";
import type { RequestMeta } from "../auth/auth.service.js";
import {
  createInterviewSessionService,
  type InterviewSessionDeps
} from "./interviewSession.service.js";

const UuidSchema = z.string().uuid();

function extractMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip,
    userAgent: req.header("user-agent"),
    correlationId: req.correlationId
  };
}

export interface InterviewSessionRouterOptions extends InterviewSessionDeps {
  rateLimitStore?: RateLimitStore;
  disableRateLimit?: boolean;
}

export function createInterviewSessionRouter(
  options: InterviewSessionRouterOptions = {}
): Router {
  const router = Router();
  const service = createInterviewSessionService(options);

  const limiter = createRateLimiter({
    keyPrefix: "rl:interviews",
    windowSec: 60,
    maxRequests: 60,
    store: options.rateLimitStore,
    disabled: options.disableRateLimit
  });

  router.use(requireAuth, limiter);

  router.post("/sessions", async (req, res, next) => {
    try {
      const input = CreatePhase5SessionRequestSchema.parse(req.body);
      const created = await service.createAndPrepareSession({
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.get("/sessions", async (req, res, next) => {
    try {
      const items = await service.listSessions({
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role
      });
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.get("/sessions/:id", async (req, res, next) => {
    try {
      const sessionId = UuidSchema.parse(req.params.id);
      const found = await service.getSessionById({
        sessionId,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role
      });
      res.status(200).json(found);
    } catch (err) {
      next(err);
    }
  });

  router.post("/sessions/:id/start", async (req, res, next) => {
    try {
      const sessionId = UuidSchema.parse(req.params.id);
      const updated = await service.startSession({
        sessionId,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.post("/sessions/:id/pause", async (req, res, next) => {
    try {
      const sessionId = UuidSchema.parse(req.params.id);
      const input = InterviewSessionLifecycleActionSchema.parse(req.body ?? {});
      const updated = await service.pauseSession({
        sessionId,
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role
      });
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.post("/sessions/:id/resume", async (req, res, next) => {
    try {
      const sessionId = UuidSchema.parse(req.params.id);
      const input = InterviewSessionLifecycleActionSchema.parse(req.body ?? {});
      const updated = await service.resumeSession({
        sessionId,
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role
      });
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.post("/sessions/:id/cancel", async (req, res, next) => {
    try {
      const sessionId = UuidSchema.parse(req.params.id);
      const input = InterviewSessionLifecycleActionSchema.parse(req.body ?? {});
      const updated = await service.cancelSession({
        sessionId,
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.post("/sessions/:id/complete", async (req, res, next) => {
    try {
      const sessionId = UuidSchema.parse(req.params.id);
      const input = InterviewSessionLifecycleActionSchema.parse(req.body ?? {});
      const updated = await service.completeSession({
        sessionId,
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.post("/sessions/:id/answers", async (req, res, next) => {
    try {
      const sessionId = UuidSchema.parse(req.params.id);
      const input = SubmitInterviewAnswerRequestSchema.parse(req.body);
      const result = await service.submitAnswer({
        sessionId,
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/sessions/:id/voice-access", async (req, res, next) => {
    try {
      const result = await service.getVoiceAccess({
        sessionId: UuidSchema.parse(req.params.id), actorUserId: req.auth!.userId
      });
      res.status(200).set("Cache-Control", "no-store").json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/sessions/:id/report", async (req, res, next) => {
    try {
      const sessionId = UuidSchema.parse(req.params.id);
      const report = await service.getOrGenerateReport({
        sessionId,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(200).json(report);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
