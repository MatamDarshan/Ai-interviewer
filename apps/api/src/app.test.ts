import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";

process.env.DATABASE_URL ??= "postgresql://interviewer:pass@localhost:5432/autonomous_interviewer";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.QDRANT_URL ??= "http://localhost:6333";
process.env.AI_SERVICE_URL ??= "http://localhost:8100";
process.env.INTERNAL_SERVICE_HMAC_SECRET ??= "unit-test-hmac-secret-123456";
process.env.JWT_ACCESS_SECRET ??= "unit-test-jwt-access-secret-123456";
process.env.JWT_REFRESH_SECRET ??= "unit-test-jwt-refresh-secret-123456";
process.env.FILE_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.CLAMAV_ENABLED ??= "false";

import { createApp } from "./app.js";

describe("API health endpoints", () => {
  beforeAll(() => {
    process.env.NODE_ENV = "test";
  });

  it("GET /health returns 200 healthy", async () => {
    const app = createApp({ disableHttpLogging: true });
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.service).toBe("api");
    expect(res.body.status).toBe("healthy");
    expect(res.headers["x-correlation-id"]).toBeTruthy();
  });

  it("GET /health/ready returns 200 when all dependencies are healthy", async () => {
    const app = createApp({
      disableHttpLogging: true,
      healthDeps: {
        checkPostgres: async () => ({ status: "healthy", latencyMs: 2 }),
        checkRedis: async () => ({ status: "healthy", latencyMs: 1 }),
        checkQdrant: async () => ({ status: "healthy", latencyMs: 3 }),
        checkAiService: async () => ({ dependency: { status: "healthy", latencyMs: 5 } }),
        pingAiService: async () => ({})
      }
    });

    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("healthy");
    expect(res.body.dependencies.postgres.status).toBe("healthy");
  });

  it("GET /health/ready returns 503 degraded when one dependency fails", async () => {
    const app = createApp({
      disableHttpLogging: true,
      healthDeps: {
        checkPostgres: async () => ({ status: "healthy", latencyMs: 2 }),
        checkRedis: async () => ({ status: "unhealthy", latencyMs: 10, detail: "ECONNREFUSED" }),
        checkQdrant: async () => ({ status: "healthy", latencyMs: 3 }),
        checkAiService: async () => ({ dependency: { status: "healthy", latencyMs: 5 } }),
        pingAiService: async () => ({})
      }
    });

    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.body.status).toBe("degraded");
  });
});
