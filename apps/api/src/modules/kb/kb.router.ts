import { Router, type Request } from "express";
import { z } from "zod";
import {
  CreateKbConceptRequestSchema,
  CreateKbTopicRequestSchema,
  IngestKbDocumentRequestSchema,
  IngestKbQuestionRequestSchema,
  KbIntelligentRetrieveRequestSchema,
  KbQuestionSearchRequestSchema,
  KbSearchRequestSchema,
  UpsertStructuredConceptContentRequestSchema
} from "@interviewer/shared-contracts";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import type { RequestMeta } from "../auth/auth.service.js";
import { createKbService, type KbServiceDeps } from "./kb.service.js";
import {
  createKbIntelligenceService,
  type KbIntelligenceDeps
} from "./kbIntelligence.service.js";

const CreateDomainSchema = z.object({
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(2).max(160),
  description: z.string().max(1000).optional()
});

const UuidSchema = z.string().uuid();

function extractMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip,
    userAgent: req.header("user-agent"),
    correlationId: req.correlationId
  };
}

export function createKbRouter(
  deps: KbServiceDeps & KbIntelligenceDeps = {}
): Router {
  const router = Router();
  const service = createKbService(deps);
  const intelligence = createKbIntelligenceService(deps);

  router.use(requireAuth);

  router.get("/domains", async (_req, res, next) => {
    try {
      const items = await service.listDomains();
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post("/domains", requireRole("ADMIN"), async (req, res, next) => {
    try {
      const body = CreateDomainSchema.parse(req.body);
      const created = await service.createDomain({
        ...body,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.get("/topics", async (req, res, next) => {
    try {
      const domainSlug =
        typeof req.query.domainSlug === "string" && req.query.domainSlug.trim().length > 0
          ? req.query.domainSlug.trim()
          : undefined;
      const items = await service.listTopics(domainSlug);
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post("/topics", requireRole("ADMIN", "REVIEWER"), async (req, res, next) => {
    try {
      const input = CreateKbTopicRequestSchema.parse(req.body);
      const created = await service.createTopic({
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

  router.post("/concepts", requireRole("ADMIN", "REVIEWER"), async (req, res, next) => {
    try {
      const input = CreateKbConceptRequestSchema.parse(req.body);
      const created = await service.createConcept({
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

  router.get("/concepts/:slug", async (req, res, next) => {
    try {
      const concept = await service.getConceptBySlug(String(req.params.slug));
      res.status(200).json(concept);
    } catch (err) {
      next(err);
    }
  });

  router.post("/documents/ingest", requireRole("ADMIN", "REVIEWER"), async (req, res, next) => {
    try {
      const input = IngestKbDocumentRequestSchema.parse(req.body);
      const result = await service.ingestDocument({
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      const statusCode = result.status === "INGESTED" ? 201 : 200;
      res.status(statusCode).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/documents/:id/reindex", requireRole("ADMIN"), async (req, res, next) => {
    try {
      const documentId = UuidSchema.parse(req.params.id);
      const result = await service.reindexDocument({
        documentId,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/reindex", requireRole("ADMIN"), async (req, res, next) => {
    try {
      const domainSlug =
        typeof req.body?.domainSlug === "string" && req.body.domainSlug.trim().length > 0
          ? req.body.domainSlug.trim()
          : undefined;
      const result = await service.reindexAll({
        domainSlug,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.delete("/documents/:id", requireRole("ADMIN"), async (req, res, next) => {
    try {
      const documentId = UuidSchema.parse(req.params.id);
      await service.deleteDocument({
        documentId,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.post("/search", async (req, res, next) => {
    try {
      const input = KbSearchRequestSchema.parse(req.body);
      const result = await service.searchKb({
        input,
        correlationId: req.correlationId
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.put(
    "/concepts/:slug/structured",
    requireRole("ADMIN", "REVIEWER"),
    async (req, res, next) => {
      try {
        const input = UpsertStructuredConceptContentRequestSchema.parse(req.body);
        const saved = await intelligence.upsertStructuredConceptContent({
          conceptSlug: String(req.params.slug),
          input,
          actorUserId: req.auth!.userId,
          actorRole: req.auth!.role,
          meta: extractMeta(req)
        });
        res.status(200).json(saved);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/questions/ingest",
    requireRole("ADMIN", "REVIEWER"),
    async (req, res, next) => {
      try {
        const input = IngestKbQuestionRequestSchema.parse(req.body);
        const result = await intelligence.ingestQuestion({
          input,
          actorUserId: req.auth!.userId,
          actorRole: req.auth!.role,
          meta: extractMeta(req)
        });
        res.status(result.status === "INGESTED" ? 201 : 200).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post("/questions/search", async (req, res, next) => {
    try {
      const input = KbQuestionSearchRequestSchema.parse(req.body);
      const items = await intelligence.searchQuestions(input);
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post("/retrieve", async (req, res, next) => {
    try {
      const input = KbIntelligentRetrieveRequestSchema.parse(req.body);
      const result = await intelligence.intelligentRetrieve({
        input,
        correlationId: req.correlationId
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
