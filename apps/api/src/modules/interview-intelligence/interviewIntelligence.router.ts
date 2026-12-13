import { Router, type Request } from "express";
import { z } from "zod";
import {
  GenerateCompanyQuestionSetRequestSchema,
  SelectNextQuestionRequestSchema
} from "@interviewer/shared-contracts";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rateLimiter.js";
import type { RequestMeta } from "../auth/auth.service.js";
import {
  createInterviewIntelligenceService,
  type InterviewIntelligenceDeps
} from "./interviewIntelligence.service.js";

const UuidSchema = z.string().uuid();

function extractMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip,
    userAgent: req.header("user-agent"),
    correlationId: req.correlationId
  };
}

export interface InterviewIntelligenceRouterOptions extends InterviewIntelligenceDeps {
  rateLimitStore?: RateLimitStore;
  disableRateLimit?: boolean;
}

export function createInterviewIntelligenceRouter(
  options: InterviewIntelligenceRouterOptions = {}
): Router {
  const router = Router();
  const service = createInterviewIntelligenceService(options);

  const limiter = createRateLimiter({
    keyPrefix: "rl:interview-intel",
    windowSec: 60,
    maxRequests: 40,
    store: options.rateLimitStore,
    disabled: options.disableRateLimit
  });

  router.use(requireAuth, limiter);

  router.post("/question-sets/generate", async (req, res, next) => {
    try {
      const input = GenerateCompanyQuestionSetRequestSchema.parse(req.body);
      const created = await service.generateQuestionSet({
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

  router.get("/question-sets", async (req, res, next) => {
    try {
      const items = await service.listQuestionSets({
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role
      });
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.get("/question-sets/:id", async (req, res, next) => {
    try {
      const questionSetId = UuidSchema.parse(req.params.id);
      const found = await service.getQuestionSetById({
        questionSetId,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role
      });
      res.status(200).json(found);
    } catch (err) {
      next(err);
    }
  });

  router.post("/question-sets/:id/next-question", async (req, res, next) => {
    try {
      const questionSetId = UuidSchema.parse(req.params.id);
      const input = SelectNextQuestionRequestSchema.parse(req.body);
      const result = await service.selectNextQuestion({
        questionSetId,
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
