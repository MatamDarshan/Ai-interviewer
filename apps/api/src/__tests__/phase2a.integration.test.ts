import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { createApp } from "../app.js";
import { hashPassword } from "../lib/crypto.js";
import { prisma } from "../lib/prisma.js";
import { closeRedisClient } from "../lib/redis.js";

function extractCookie(setCookieHeader: string[] | string | undefined, name: string): string | null {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  for (const raw of list) {
    const match = raw.match(new RegExp(`^${name}=([^;]+)`));
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

describe("Phase 2A live integration tests (Postgres + Redis)", () => {
  const testRunId = crypto.randomUUID().slice(0, 8);
  const candidateEmail = `candidate-${testRunId}@example.com`;
  const adminEmail = `admin-${testRunId}@example.com`;
  const createdEmails = [candidateEmail, adminEmail];

  const app = createApp({ disableHttpLogging: true, disableRateLimit: true });

  beforeAll(async () => {
    const passwordHash = await hashPassword("AdminStrong123");
    await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash,
        role: "ADMIN",
        isActive: true
      }
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { in: createdEmails } }
    });
    await closeRedisClient();
    await prisma.$disconnect();
  });

  it("handles candidate registration, login, refresh rotation, reuse detection, logout, profile, consents, RBAC, and admin audit", async () => {
    // 1. Register candidate (attempting to pass role=ADMIN must be ignored; forced CANDIDATE)
    const regRes = await request(app).post("/api/v1/auth/register").send({
      email: candidateEmail,
      password: "CandidatePass123",
      fullName: "Grace Hopper",
      role: "ADMIN"
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.user.role).toBe("CANDIDATE");
    expect(regRes.body.candidateProfile.fullName).toBe("Grace Hopper");
    const initialCookie = extractCookie(regRes.headers["set-cookie"], "rt_session");
    expect(initialCookie).toBeTruthy();

    // 2. Duplicate registration rejected with 409
    const dupRes = await request(app).post("/api/v1/auth/register").send({
      email: candidateEmail,
      password: "CandidatePass123",
      fullName: "Grace Hopper"
    });
    expect(dupRes.status).toBe(409);

    // 3. Invalid login rejected with 401
    const badLogin = await request(app).post("/api/v1/auth/login").send({
      email: candidateEmail,
      password: "WrongPassword1"
    });
    expect(badLogin.status).toBe(401);

    // 4. Valid login returns accessToken + rotated cookie
    const loginRes = await request(app).post("/api/v1/auth/login").send({
      email: candidateEmail,
      password: "CandidatePass123"
    });
    expect(loginRes.status).toBe(200);
    const candidateToken = loginRes.body.accessToken as string;
    const loginRefreshCookie = extractCookie(loginRes.headers["set-cookie"], "rt_session");
    expect(loginRefreshCookie).toBeTruthy();

    // 5. Refresh rotates token
    const refreshRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("cookie", `rt_session=${loginRefreshCookie}`)
      .send({});
    expect(refreshRes.status).toBe(200);
    const rotatedCookie = extractCookie(refreshRes.headers["set-cookie"], "rt_session");
    expect(rotatedCookie).toBeTruthy();
    expect(rotatedCookie).not.toBe(loginRefreshCookie);

    // 6. Replaying old rotated refresh token triggers reuse detection & revokes family
    const reuseRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("cookie", `rt_session=${loginRefreshCookie}`)
      .send({});
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe("TOKEN_REUSE_DETECTED");

    // Even the newer token in that family is now revoked
    const postReuseRes = await request(app)
      .post("/api/v1/auth/refresh")
      .set("cookie", `rt_session=${rotatedCookie}`)
      .send({});
    expect(postReuseRes.status).toBe(401);

    // 7. Candidate profile GET & PATCH
    const profRes = await request(app)
      .get("/api/v1/candidates/me")
      .set("authorization", `Bearer ${candidateToken}`);
    expect(profRes.status).toBe(200);

    const patchRes = await request(app)
      .patch("/api/v1/candidates/me")
      .set("authorization", `Bearer ${candidateToken}`)
      .send({ yearsExperience: 6.5, targetRoles: ["Staff Backend Engineer"] });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.yearsExperience).toBe(6.5);
    expect(patchRes.body.targetRoles).toEqual(["Staff Backend Engineer"]);

    // 8. Candidate consents POST & GET
    const consentRes = await request(app)
      .post("/api/v1/candidates/me/consents")
      .set("authorization", `Bearer ${candidateToken}`)
      .send({ consentType: "MICROPHONE_STREAMING", granted: true });
    expect(consentRes.status).toBe(201);
    expect(consentRes.body.granted).toBe(true);

    const listConsentsRes = await request(app)
      .get("/api/v1/candidates/me/consents")
      .set("authorization", `Bearer ${candidateToken}`);
    expect(listConsentsRes.status).toBe(200);
    expect(listConsentsRes.body.latestByType.MICROPHONE_STREAMING.granted).toBe(true);

    // 9. Candidate blocked from Admin routes (403)
    const forbiddenAdmin = await request(app)
      .get("/api/v1/admin/users")
      .set("authorization", `Bearer ${candidateToken}`);
    expect(forbiddenAdmin.status).toBe(403);

    // 10. Logout blacklists current access JTI in Redis
    const logoutRes = await request(app)
      .post("/api/v1/auth/logout")
      .set("authorization", `Bearer ${candidateToken}`)
      .set("cookie", `rt_session=${initialCookie}`)
      .send({});
    expect(logoutRes.status).toBe(204);

    const afterLogoutMe = await request(app)
      .get("/api/v1/auth/me")
      .set("authorization", `Bearer ${candidateToken}`);
    expect(afterLogoutMe.status).toBe(401);
    expect(afterLogoutMe.body.error.code).toBe("TOKEN_REVOKED");

    // 11. Admin login + RBAC + user status + audit logs + system config
    const adminLogin = await request(app).post("/api/v1/auth/login").send({
      email: adminEmail,
      password: "AdminStrong123"
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.accessToken as string;

    const adminUsersRes = await request(app)
      .get("/api/v1/admin/users")
      .set("authorization", `Bearer ${adminToken}`);
    expect(adminUsersRes.status).toBe(200);
    expect(adminUsersRes.body.items.some((u: { email: string }) => u.email === candidateEmail)).toBe(
      true
    );

    const candidateUserId = regRes.body.user.id as string;
    const statusRes = await request(app)
      .patch(`/api/v1/admin/users/${candidateUserId}/status`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.isActive).toBe(false);

    const auditRes = await request(app)
      .get("/api/v1/admin/audit-logs?action=AUTH_TOKEN_REUSE_DETECTED")
      .set("authorization", `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.items.length).toBeGreaterThanOrEqual(1);

    const cfgKey = `retention_policy_${testRunId}`;
    const cfgRes = await request(app)
      .put(`/api/v1/admin/config/${cfgKey}`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        value: { resumeDays: 30, transcriptDays: 90, rawAudioRetention: false },
        description: "Test retention config"
      });
    expect(cfgRes.status).toBe(200);
    await prisma.systemConfig.delete({ where: { key: cfgKey } });
  });
});
