import express from "express";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";

process.env.DATABASE_URL ??= "postgresql://interviewer:pass@localhost:5433/autonomous_interviewer";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.QDRANT_URL ??= "http://localhost:6333";
process.env.AI_SERVICE_URL ??= "http://127.0.0.1:8100";
process.env.INTERNAL_SERVICE_HMAC_SECRET ??= "unit-test-hmac-secret-123456";
process.env.JWT_ACCESS_SECRET ??= "unit-test-jwt-access-secret-123456";
process.env.JWT_REFRESH_SECRET ??= "unit-test-jwt-refresh-secret-123456";
process.env.FILE_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.CLAMAV_ENABLED ??= "false";

import { createApp } from "./app.js";
import {
  hashIpAddress,
  hashPassword,
  hashToken,
  signAccessToken,
  verifyAccessToken,
  verifyPassword
} from "./lib/crypto.js";
import { createRequireAuth, requireRole } from "./middleware/auth.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createRateLimiter, InMemoryRateLimitStore } from "./middleware/rateLimiter.js";

describe("Phase 2A security unit tests", () => {
  beforeAll(() => {
    process.env.NODE_ENV = "test";
  });

  it("hashes passwords with Argon2id and verifies correctly", async () => {
    const hash = await hashPassword("StrongPass123");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(hash, "StrongPass123")).toBe(true);
    expect(await verifyPassword(hash, "WrongPass123")).toBe(false);
  });

  it("hashes tokens and IP addresses deterministically without storing raw values", () => {
    const tHash = hashToken("opaque-token-value");
    expect(tHash).toHaveLength(64);
    expect(tHash).not.toContain("opaque-token-value");

    const ipHash = hashIpAddress("203.0.113.10", "salt-secret-123456");
    expect(ipHash).toHaveLength(64);
    expect(ipHash).not.toContain("203.0.113.10");
  });

  it("signs and verifies JWT access tokens and rejects tampered tokens", async () => {
    const secret = process.env.JWT_ACCESS_SECRET!;
    const jwt = await signAccessToken({
      userId: "11111111-1111-4111-8111-111111111111",
      email: "ada@example.com",
      role: "CANDIDATE",
      jti: "jti-1",
      secret,
      ttlSec: 300
    });

    const claims = await verifyAccessToken(jwt, secret);
    expect(claims.userId).toBe("11111111-1111-4111-8111-111111111111");
    expect(claims.role).toBe("CANDIDATE");

    await expect(verifyAccessToken(`${jwt}tampered`, secret)).rejects.toThrow();
  });

  it("enforces authentication, JTI revocation, inactive account, and RBAC", async () => {
    const secret = process.env.JWT_ACCESS_SECRET!;
    const revokedSet = new Set<string>(["revoked-jti"]);
    const userState = { active: true, role: "CANDIDATE" as "CANDIDATE" | "ADMIN" };

    const authMw = createRequireAuth({
      isTokenRevoked: async (jti) => revokedSet.has(jti),
      findActiveUser: async (id) => ({
        id,
        email: "user@example.com",
        role: userState.role,
        isActive: userState.active
      })
    });

    const testApp = express();
    testApp.get("/protected", authMw, (_req, res) => res.status(200).json({ ok: true }));
    testApp.get("/admin-only", authMw, requireRole("ADMIN"), (_req, res) =>
      res.status(200).json({ admin: true })
    );
    testApp.use(errorHandler);

    // Missing token -> 401
    const noToken = await request(testApp).get("/protected");
    expect(noToken.status).toBe(401);

    // Revoked JTI -> 401
    const revokedToken = await signAccessToken({
      userId: "11111111-1111-4111-8111-111111111111",
      email: "user@example.com",
      role: "CANDIDATE",
      jti: "revoked-jti",
      secret,
      ttlSec: 300
    });
    const revokedRes = await request(testApp)
      .get("/protected")
      .set("authorization", `Bearer ${revokedToken}`);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error.code).toBe("TOKEN_REVOKED");

    // Candidate accessing Admin endpoint -> 403 Forbidden
    const candToken = await signAccessToken({
      userId: "11111111-1111-4111-8111-111111111111",
      email: "user@example.com",
      role: "CANDIDATE",
      jti: "valid-jti",
      secret,
      ttlSec: 300
    });
    const forbiddenRes = await request(testApp)
      .get("/admin-only")
      .set("authorization", `Bearer ${candToken}`);
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.error.code).toBe("FORBIDDEN");

    // Admin accessing Admin endpoint -> 200
    userState.role = "ADMIN";
    const okRes = await request(testApp)
      .get("/admin-only")
      .set("authorization", `Bearer ${candToken}`);
    expect(okRes.status).toBe(200);

    // Inactive user -> 401
    userState.active = false;
    const inactiveRes = await request(testApp)
      .get("/protected")
      .set("authorization", `Bearer ${candToken}`);
    expect(inactiveRes.status).toBe(401);
  });

  it("enforces rate limiting and returns 429 RATE_LIMITED", async () => {
    const store = new InMemoryRateLimitStore();
    const limiter = createRateLimiter({
      keyPrefix: "test-rl",
      windowSec: 60,
      maxRequests: 2,
      store
    });

    const app = express();
    app.post("/limited", limiter, (_req, res) => res.status(200).json({ ok: true }));

    expect((await request(app).post("/limited")).status).toBe(200);
    expect((await request(app).post("/limited")).status).toBe(200);
    const blocked = await request(app).post("/limited");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(blocked.headers["retry-after"]).toBeTruthy();
  });

  it("rejects invalid registration input at API boundary", async () => {
    const app = createApp({ disableHttpLogging: true, disableRateLimit: true });
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "not-an-email", password: "short", fullName: "" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});
