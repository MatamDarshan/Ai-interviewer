import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { createApp } from "../app.js";
import { hashPassword } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { closeRedisClient } from "../lib/redis.js";
import { correlationIdMiddleware } from "../middleware/correlationId.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { createCompanyRouter } from "../modules/company/company.router.js";

describe("Phase 4A final security & provenance audit (SSRF, anti-inflation, provider failure atomicity, AI isolation)", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const adminEmail = `comp-audit-admin-${runId}@example.com`;
  const candEmail = `comp-audit-cand-${runId}@example.com`;
  const companySlug = `audit-co-synthetic-${runId}`;
  let adminUserId = "";
  let adminToken = "";
  let candToken = "";

  const baseApp = createApp({ disableHttpLogging: true, disableRateLimit: true });

  beforeAll(async () => {
    const adminHash = await hashPassword("AdminStrong123");
    const admin = await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: adminHash,
        role: "ADMIN",
        isActive: true
      }
    });
    adminUserId = admin.id;

    const adminLogin = await request(baseApp).post("/api/v1/auth/login").send({
      email: adminEmail,
      password: "AdminStrong123"
    });
    adminToken = adminLogin.body.accessToken as string;

    const candReg = await request(baseApp).post("/api/v1/auth/register").send({
      email: candEmail,
      password: "Candidate123",
      fullName: "Phase4A Audit Candidate"
    });
    candToken = candReg.body.accessToken as string;
  });

  afterAll(async () => {
    await prisma.company.deleteMany({ where: { slug: companySlug } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: adminUserId } });
    await prisma.user.deleteMany({ where: { email: { in: [adminEmail, candEmail] } } });
    await closeRedisClient();
    await prisma.$disconnect();
  });

  it("blocks DNS rebinding/private DNS, prevents score inflation, ensures zero partial records on provider errors, and isolates AI suggestions", async () => {
    const companyRes = await request(baseApp)
      .post("/api/v1/companies")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        slug: companySlug,
        name: `Audit Co Synthetic ${runId}`,
        officialDomain: "audit-co.example.edu",
        isSynthetic: true
      });
    expect(companyRes.status).toBe(201);
    const companyId = companyRes.body.id as string;

    // 1. Mount router with DNS resolver simulating private DNS & DNS rebinding
    let rebindAttempt = 0;
    const ssrfApp = express();
    ssrfApp.use(express.json());
    ssrfApp.use(correlationIdMiddleware);
    ssrfApp.use(
      "/api/v1/companies",
      createCompanyRouter({
        disableRateLimit: true,
        dnsLookupFn: async (host) => {
          if (host === "rebind.evil-public.org") {
            rebindAttempt += 1;
            return [{ address: rebindAttempt === 1 ? "93.184.216.34" : "127.0.0.1", family: 4 }];
          }
          if (host === "internal-alias.evil-public.org") {
            return [{ address: "10.0.0.42", family: 4 }];
          }
          return [{ address: "93.184.216.34", family: 4 }];
        },
        publicSearchFn: async () => {
          throw new AppError(504, "COMPANY_SEARCH_FAILED", "Upstream search timed out");
        }
      })
    );
    ssrfApp.use(errorHandler);

    const ssrfPrivateDns = await request(ssrfApp)
      .post(`/api/v1/companies/${companySlug}/sources/ingest`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        provenanceType: "THIRD_PARTY_ARTICLE",
        sourceUrl: "https://internal-alias.evil-public.org/post",
        sourceTitle: "Internal Alias SSRF",
        rawSnippet: "Should be blocked before DB persistence.",
        isSynthetic: true
      });
    expect(ssrfPrivateDns.status).toBe(400);

    const ssrfRebind = await request(ssrfApp)
      .post(`/api/v1/companies/${companySlug}/sources/ingest`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        provenanceType: "THIRD_PARTY_ARTICLE",
        sourceUrl: "https://rebind.evil-public.org/post",
        sourceTitle: "DNS Rebind SSRF",
        rawSnippet: "Should be blocked on second DNS check.",
        isSynthetic: true
      });
    expect(ssrfRebind.status).toBe(400);

    // Provider timeout/failure creates zero partial source records
    const timeoutDiscover = await request(ssrfApp)
      .post(`/api/v1/companies/${companySlug}/discover`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({ query: "backend systems", maxResults: 3 });
    expect(timeoutDiscover.status).toBe(504);

    expect(
      await prisma.companySourceDocument.count({ where: { companyId } })
    ).toBe(0);

    // 2. Anti-inflation check: CANDIDATE_REPORTED requesting HIGH + 0.99 is clamped down
    const inflatedAttempt = await request(baseApp)
      .post(`/api/v1/companies/${companySlug}/sources/ingest`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        provenanceType: "CANDIDATE_REPORTED",
        sourceUrl: "https://community-reports.example.edu/thread-99",
        sourceTitle: "Candidate Thread 99 (Synthetic)",
        rawSnippet: "I interviewed here and was asked about Raft leader election timeouts.",
        reliabilityTier: "HIGH",
        confidenceScore: 0.99,
        isSynthetic: true
      });
    expect(inflatedAttempt.status).toBe(201);
    expect(inflatedAttempt.body.source.reliabilityTier).toBe("LOW");
    expect(inflatedAttempt.body.source.confidenceScore).toBeLessThanOrEqual(0.55);

    // 3. Nested AI_GENERATED_SUGGESTION inside a CANDIDATE_REPORTED experience NEVER inherits parent sourceId/URL/dates
    const mixedExp = await request(baseApp)
      .post(`/api/v1/companies/${companySlug}/experiences/ingest`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        roundType: "SYSTEM_DESIGN",
        outcome: "UNKNOWN",
        reportedInterviewDate: "2026-10-10T00:00:00Z",
        publicationDate: "2026-10-15T00:00:00Z",
        provenanceType: "CANDIDATE_REPORTED",
        sourceUrl: "https://community-reports.example.edu/exp-500",
        sourceTitle: "Candidate Experience 500 (Synthetic)",
        summary: "Synthetic experience testing AI question isolation from parent source.",
        isSynthetic: true,
        reportedQuestions: [
          {
            questionText: "AI practice suggestion (UNVERIFIED): Compare paxos vs raft snapshots.",
            questionCategory: "SYSTEM_DESIGN",
            provenanceType: "AI_GENERATED_SUGGESTION",
            reliabilityTier: "UNVERIFIED",
            confidenceScore: 0.95,
            isSynthetic: true
          }
        ]
      });
    expect(mixedExp.status).toBe(201);

    const aiQuestionRow = await prisma.companyReportedQuestion.findFirst({
      where: { companyId, provenanceType: "AI_GENERATED_SUGGESTION" }
    });
    expect(aiQuestionRow).not.toBeNull();
    expect(aiQuestionRow!.sourceId).toBeNull();
    expect(aiQuestionRow!.sourceUrl).toBeNull();
    expect(aiQuestionRow!.sourceTitle).toBeNull();
    expect(aiQuestionRow!.publicationDate).toBeNull();
    expect(aiQuestionRow!.reportedInterviewDate).toBeNull();
    expect(aiQuestionRow!.reliabilityTier).toBe("UNVERIFIED");
    expect(aiQuestionRow!.confidenceScore).toBeLessThanOrEqual(0.35);

    // Candidate role still cannot mutate (403 RBAC check)
    const candForbidden = await request(baseApp)
      .post(`/api/v1/companies/${companySlug}/discover`)
      .set("authorization", `Bearer ${candToken}`)
      .send({ query: "systems" });
    expect(candForbidden.status).toBe(403);
  });
});
