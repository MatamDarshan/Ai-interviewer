import { Router } from "express";
import {
  ApiHealthResponseSchema,
  type DependencyHealth,
  type HealthStatus
} from "@interviewer/shared-contracts";
import { checkAiServiceHealth, sendInternalEcho } from "../../clients/aiServiceClient.js";
import { checkPostgresHealth } from "../../lib/prisma.js";
import { checkQdrantHealth } from "../../lib/qdrant.js";
import { checkRedisHealth } from "../../lib/redis.js";

export interface HealthCheckDeps {
  checkPostgres: () => Promise<DependencyHealth>;
  checkRedis: () => Promise<DependencyHealth>;
  checkQdrant: () => Promise<DependencyHealth>;
  checkAiService: (correlationId: string) => Promise<{ dependency: DependencyHealth }>;
  pingAiService: (message: string, correlationId: string) => Promise<unknown>;
}

const defaultDeps: HealthCheckDeps = {
  checkPostgres: checkPostgresHealth,
  checkRedis: checkRedisHealth,
  checkQdrant: checkQdrantHealth,
  checkAiService: checkAiServiceHealth,
  pingAiService: sendInternalEcho
};

function computeOverallStatus(deps: DependencyHealth[]): HealthStatus {
  const unhealthyCount = deps.filter((d) => d.status === "unhealthy").length;
  if (unhealthyCount === 0) {
    return "healthy";
  }
  if (unhealthyCount < deps.length) {
    return "degraded";
  }
  return "unhealthy";
}

export function createHealthRouter(deps: HealthCheckDeps = defaultDeps): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.status(200).json({
      service: "api",
      status: "healthy",
      timestamp: new Date().toISOString(),
      uptimeSec: Math.round(process.uptime())
    });
  });

  router.get("/health/ready", async (req, res, next) => {
    try {
      const [postgres, redis, qdrant, ai] = await Promise.all([
        deps.checkPostgres(),
        deps.checkRedis(),
        deps.checkQdrant(),
        deps.checkAiService(req.correlationId)
      ]);

      const overallStatus = computeOverallStatus([
        postgres,
        redis,
        qdrant,
        ai.dependency
      ]);

      const payload = ApiHealthResponseSchema.parse({
        service: "api",
        status: overallStatus,
        version: "0.1.0",
        timestamp: new Date().toISOString(),
        uptimeSec: Math.round(process.uptime()),
        dependencies: {
          postgres,
          redis,
          qdrant,
          aiService: ai.dependency
        }
      });

      const httpStatus = overallStatus === "healthy" ? 200 : 503;
      res.status(httpStatus).json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.post("/api/v1/system/ai-ping", async (req, res, next) => {
    try {
      const message =
        typeof req.body?.message === "string" && req.body.message.trim().length > 0
          ? req.body.message.trim()
          : "foundation-ping";
      const result = await deps.pingAiService(message, req.correlationId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
