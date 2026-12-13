import { Router, type Request } from "express";
import { z } from "zod";
import {
  CompanyRetrieveRequestSchema,
  CompanySearchRequestSchema,
  DiscoverCompanySourcesRequestSchema,
  IngestCompanySourceRequestSchema,
  IngestInterviewExperienceRequestSchema,
  IngestJobDescriptionRequestSchema,
  UpsertCompanyRequestSchema,
  UpsertCompanyRoleRequestSchema,
  UpsertInterviewRoundRequestSchema
} from "@interviewer/shared-contracts";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rateLimiter.js";
import type { RequestMeta } from "../auth/auth.service.js";
import { createCompanyService, type CompanyServiceDeps } from "./company.service.js";

const SlugSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9-]+$/);

function extractMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip,
    userAgent: req.header("user-agent"),
    correlationId: req.correlationId
  };
}

export interface CompanyRouterOptions extends CompanyServiceDeps {
  rateLimitStore?: RateLimitStore;
  disableRateLimit?: boolean;
}

export function createCompanyRouter(options: CompanyRouterOptions = {}): Router {
  const router = Router();
  const service = createCompanyService(options);

  const companyLimiter = createRateLimiter({
    keyPrefix: "rl:company",
    windowSec: 60,
    maxRequests: 60,
    store: options.rateLimitStore,
    disabled: options.disableRateLimit
  });

  router.use(requireAuth, companyLimiter);

  router.get("/", async (req, res, next) => {
    try {
      const input = CompanySearchRequestSchema.parse({
        query: typeof req.query.query === "string" ? req.query.query : undefined,
        roleQuery: typeof req.query.roleQuery === "string" ? req.query.roleQuery : undefined,
        includeSynthetic:
          typeof req.query.includeSynthetic === "string"
            ? req.query.includeSynthetic !== "false"
            : true,
        limit: typeof req.query.limit === "string" ? Number(req.query.limit) : undefined
      });
      const items = await service.searchCompanies(input);
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", requireRole("ADMIN", "REVIEWER"), async (req, res, next) => {
    try {
      const input = UpsertCompanyRequestSchema.parse(req.body);
      const company = await service.upsertCompany({
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(201).json(company);
    } catch (err) {
      next(err);
    }
  });

  router.post("/retrieve", async (req, res, next) => {
    try {
      const input = CompanyRetrieveRequestSchema.parse(req.body);
      const result = await service.retrieveCompanyIntelligence(input);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:slug", async (req, res, next) => {
    try {
      const slug = SlugSchema.parse(req.params.slug);
      const company = await service.getCompanyBySlug(slug);
      res.status(200).json(company);
    } catch (err) {
      next(err);
    }
  });

  router.put("/:slug/roles", requireRole("ADMIN", "REVIEWER"), async (req, res, next) => {
    try {
      const companySlug = SlugSchema.parse(req.params.slug);
      const input = UpsertCompanyRoleRequestSchema.parse(req.body);
      const role = await service.upsertRole({
        companySlug,
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(200).json(role);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/:slug/job-descriptions",
    requireRole("ADMIN", "REVIEWER"),
    async (req, res, next) => {
      try {
        const companySlug = SlugSchema.parse(req.params.slug);
        const input = IngestJobDescriptionRequestSchema.parse(req.body);
        const result = await service.ingestJobDescription({
          companySlug,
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

  router.post("/:slug/rounds", requireRole("ADMIN", "REVIEWER"), async (req, res, next) => {
    try {
      const companySlug = SlugSchema.parse(req.params.slug);
      const input = UpsertInterviewRoundRequestSchema.parse(req.body);
      const round = await service.upsertInterviewRound({
        companySlug,
        input,
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role,
        meta: extractMeta(req)
      });
      res.status(200).json(round);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/:slug/sources/ingest",
    requireRole("ADMIN", "REVIEWER"),
    async (req, res, next) => {
      try {
        const companySlug = SlugSchema.parse(req.params.slug);
        const input = IngestCompanySourceRequestSchema.parse(req.body);
        const result = await service.ingestSource({
          companySlug,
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

  router.post(
    "/:slug/experiences/ingest",
    requireRole("ADMIN", "REVIEWER"),
    async (req, res, next) => {
      try {
        const companySlug = SlugSchema.parse(req.params.slug);
        const input = IngestInterviewExperienceRequestSchema.parse(req.body);
        const result = await service.ingestExperience({
          companySlug,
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

  router.post("/:slug/discover", requireRole("ADMIN", "REVIEWER"), async (req, res, next) => {
    try {
      const companySlug = SlugSchema.parse(req.params.slug);
      const input = DiscoverCompanySourcesRequestSchema.parse(req.body);
      const result = await service.discoverPublicSources({
        companySlug,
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

  return router;
}
