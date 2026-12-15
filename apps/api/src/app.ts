import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { getEnv } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { metricsMiddleware } from "./lib/metrics.js";
import { correlationIdMiddleware } from "./middleware/correlationId.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import type { RateLimitStore } from "./middleware/rateLimiter.js";
import { createAdminRouter } from "./modules/admin/admin.router.js";
import { createAuthRouter } from "./modules/auth/auth.router.js";
import { createCandidatesRouter } from "./modules/candidates/candidates.router.js";
import { createCompanyRouter } from "./modules/company/company.router.js";
import type { CompanyServiceDeps } from "./modules/company/company.service.js";
import { createHealthRouter, type HealthCheckDeps } from "./modules/health/health.router.js";
import { createInterviewIntelligenceRouter } from "./modules/interview-intelligence/interviewIntelligence.router.js";
import type { InterviewIntelligenceDeps } from "./modules/interview-intelligence/interviewIntelligence.service.js";
import { createInterviewSessionRouter } from "./modules/interview-sessions/interviewSession.router.js";
import type { InterviewSessionDeps } from "./modules/interview-sessions/interviewSession.service.js";
import { createKbRouter } from "./modules/kb/kb.router.js";
import type { KbServiceDeps } from "./modules/kb/kb.service.js";
import type { KbIntelligenceDeps } from "./modules/kb/kbIntelligence.service.js";
import { createResumesRouter } from "./modules/resumes/resumes.router.js";
import type { ResumeServiceDeps } from "./modules/resumes/resumes.service.js";

export interface CreateAppOptions {
  healthDeps?: HealthCheckDeps;
  resumeDeps?: ResumeServiceDeps;
  kbDeps?: KbServiceDeps & KbIntelligenceDeps;
  companyDeps?: CompanyServiceDeps;
  interviewIntelligenceDeps?: InterviewIntelligenceDeps;
  interviewSessionDeps?: InterviewSessionDeps;
  disableHttpLogging?: boolean;
  rateLimitStore?: RateLimitStore;
  disableRateLimit?: boolean;
}

export function createApp(options: CreateAppOptions = {}) {
  const env = getEnv();
  const app = express();

  const allowedOrigins = env.CORS_ORIGIN.split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins.length <= 1 ? allowedOrigins[0] : allowedOrigins,
      credentials: true
    })
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(correlationIdMiddleware);
  app.use(metricsMiddleware);

  if (!options.disableHttpLogging) {
    app.use(
      pinoHttp({
        logger,
        customProps: (req) => ({
          correlationId: req.correlationId
        }),
        // Never serialize raw inbound headers: they contain cookies (refresh
        // tokens) and credentials. Only log non-sensitive request metadata.
        serializers: {
          req: (req) => ({
            id: req.id,
            method: req.method,
            url: req.url,
            remoteAddress: req.remoteAddress,
            remotePort: req.remotePort
          }),
          res: (res) => ({
            statusCode: res.statusCode
          })
        }
      })
    );
  }

  app.use(createHealthRouter(options.healthDeps));
  app.use(
    "/api/v1/auth",
    createAuthRouter({
      rateLimitStore: options.rateLimitStore,
      disableRateLimit: options.disableRateLimit
    })
  );
  app.use("/api/v1/candidates", createCandidatesRouter());
  app.use("/api/v1/resumes", createResumesRouter(options.resumeDeps));
  app.use("/api/v1/kb", createKbRouter(options.kbDeps));
  app.use(
    "/api/v1/companies",
    createCompanyRouter({
      ...options.companyDeps,
      rateLimitStore: options.rateLimitStore,
      disableRateLimit: options.disableRateLimit
    })
  );
  app.use(
    "/api/v1/interview-intelligence",
    createInterviewIntelligenceRouter({
      ...options.interviewIntelligenceDeps,
      rateLimitStore: options.rateLimitStore,
      disableRateLimit: options.disableRateLimit
    })
  );
  app.use(
    "/api/v1/interviews",
    createInterviewSessionRouter({
      ...options.interviewSessionDeps,
      rateLimitStore: options.rateLimitStore,
      disableRateLimit: options.disableRateLimit
    })
  );
  app.use("/api/v1/admin", createAdminRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
