import crypto from "node:crypto";
import fs from "node:fs";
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
import { prisma } from "../lib/prisma.js";
import { closeRedisClient } from "../lib/redis.js";
import { correlationIdMiddleware } from "../middleware/correlationId.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { createInterviewSessionRouter } from "../modules/interview-sessions/interviewSession.router.js";

describe("Phase 5 live end-to-end interview lifecycle, deterministic engine, resilience & reporting tests", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const adminEmail = `p5-admin-${runId}@example.com`;
  const candAEmail = `p5-canda-${runId}@example.com`;
  const candBEmail = `p5-candb-${runId}@example.com`;

  const companySlug = `acme-p5-${runId}`;
  const roleNormalized = "backend-distributed-systems-engineer";
  const topicSlug = `p5-topic-${runId}`;
  const conceptSlug = `p5-concept-${runId}`;
  const createdDocIds: string[] = [];
  const createdKbQuestionIds: string[] = [];

  let adminUserId = "";
  let candAUserId = "";
  let candBUserId = "";
  let resumeAId = "";
  let adminToken = "";
  let candAToken = "";
  let candBToken = "";

  const app = createApp({ disableHttpLogging: true, disableRateLimit: true });

  const samplePath = path.resolve(
    __dirname,
    "../../../../knowledge-base/samples/company_intelligence_synthetic_samples.json"
  );
  const companySample = JSON.parse(fs.readFileSync(samplePath, "utf-8"));

  beforeAll(async () => {
    const admin = await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: await hashPassword("AdminStrong123"),
        role: "ADMIN",
        isActive: true
      }
    });
    adminUserId = admin.id;
    adminToken = (
      await request(app).post("/api/v1/auth/login").send({
        email: adminEmail,
        password: "AdminStrong123"
      })
    ).body.accessToken as string;

    const regA = await request(app).post("/api/v1/auth/register").send({
      email: candAEmail,
      password: "Candidate123",
      fullName: "Phase5 Candidate A"
    });
    candAUserId = regA.body.user.id as string;
    candAToken = regA.body.accessToken as string;

    const regB = await request(app).post("/api/v1/auth/register").send({
      email: candBEmail,
      password: "Candidate123",
      fullName: "Phase5 Candidate B"
    });
    candBUserId = regB.body.user.id as string;
    candBToken = regB.body.accessToken as string;

    const candAProfile = await prisma.candidateProfile.findUniqueOrThrow({
      where: { userId: candAUserId }
    });
    const resume = await prisma.resume.create({
      data: {
        candidateId: candAProfile.id,
        originalFilename: `p5_resume_${runId}.pdf`,
        storageKey: `synthetic/p5-${runId}.enc`,
        sha256: crypto.createHash("sha256").update(`p5-resume-${runId}`).digest("hex"),
        mimeType: "application/pdf",
        fileSizeBytes: 2048,
        scanStatus: "CLEAN",
        parseStatus: "COMPLETED",
        isActive: true,
        extractedText:
          "Built PostgreSQL outbox relay service in TypeScript processing 10k webhooks/sec with exponential backoff.",
        parsedAt: new Date(),
        expiresAt: new Date(Date.now() + 30 * 86_400_000)
      }
    });
    resumeAId = resume.id;

    await prisma.resumeAnalysis.create({
      data: {
        resumeId: resume.id,
        summary: "Backend systems engineer experienced in PostgreSQL outboxes and distributed retries.",
        explicitData: { skills: ["TypeScript", "PostgreSQL", "Redis"] },
        inferredInsights: { themes: ["Event durability"] },
        providerUsed: "synthetic-fixture",
        modelUsed: "synthetic-fixture",
        promptVersion: "resume-v1"
      }
    });

    await prisma.resumeClaim.create({
      data: {
        resumeId: resume.id,
        claimType: "PROJECT",
        sourceType: "EXPLICITLY_STATED",
        statement: "Built PostgreSQL outbox relay service with idempotent consumers.",
        evidenceExcerpt:
          "Built PostgreSQL outbox relay service in TypeScript processing 10k webhooks/sec with exponential backoff.",
        evidenceVerified: true,
        confidenceScore: 0.9,
        technicalConcepts: ["PostgreSQL", "Idempotency"],
        verificationPriority: "HIGH",
        probingAngles: ["How did you handle poison pills and duplicate deliveries?"]
      }
    });

    // Seed Phase 3B KB Concept, Document & Question
    await request(app).get("/api/v1/kb/domains").set("authorization", `Bearer ${adminToken}`);
    await request(app)
      .post("/api/v1/kb/topics")
      .set("authorization", `Bearer ${adminToken}`)
      .send({ domainSlug: "dbms", slug: topicSlug, name: `Outbox ${runId}`, sortOrder: 1 });
    await request(app)
      .post("/api/v1/kb/concepts")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dbms",
        topicSlug,
        slug: conceptSlug,
        title: `Transactional Outbox ${runId}`,
        summary: "Atomic state and event table persistence inside one ACID transaction.",
        prerequisiteSlugs: [],
        verifiedAt: "2026-12-13T00:00:00Z"
      });
    const kbQRes = await request(app)
      .post("/api/v1/kb/questions/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dbms",
        topicSlug,
        conceptSlug,
        questionType: "CODING",
        prompt: `Run-${runId}: Implement an idempotent outbox dispatcher worker supporting exponential backoff.`,
        starterCode: "async function dispatchNext() {}",
        language: "typescript",
        expectedAnswer: {
          summary: "Use SELECT FOR UPDATE SKIP LOCKED + idempotency key table.",
          keyPoints: ["skip locked concurrency", "idempotency key deduplication", "exponential backoff"]
        },
        evaluationRubric: {
          maxScore: 10,
          passingScore: 6,
          criteria: [
            {
              criterion: "Concurrency & Idempotency",
              weight: 1,
              requiredSignals: ["skip locked concurrency", "idempotency key deduplication"],
              redFlags: []
            }
          ]
        },
        evidenceRequirements: ["Prevent double-claiming across multiple worker pods."],
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic DBMS Corpus",
        sourceUrl: "https://example.edu/dbms/q-outbox-coding",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z"
      });
    if (kbQRes.body.question?.id) createdKbQuestionIds.push(kbQRes.body.question.id as string);

    // Seed Phase 4A Company + Role + Experience
    await request(app)
      .post("/api/v1/companies")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        ...companySample.company,
        slug: companySlug,
        name: `Acme P5 Synthetic ${runId}`
      });
    await request(app)
      .put(`/api/v1/companies/${companySlug}/roles`)
      .set("authorization", `Bearer ${adminToken}`)
      .send(companySample.role);
    await request(app)
      .post(`/api/v1/companies/${companySlug}/job-descriptions`)
      .set("authorization", `Bearer ${adminToken}`)
      .send(companySample.officialJobDescription);
    await request(app)
      .post(`/api/v1/companies/${companySlug}/experiences/ingest`)
      .set("authorization", `Bearer ${adminToken}`)
      .send(companySample.candidateReportedExperience);
  });

  afterAll(async () => {
    if (resumeAId) {
      await prisma.interviewSession.deleteMany({ where: { resumeId: resumeAId } });
    }
    for (const docId of createdDocIds) {
      await request(app)
        .delete(`/api/v1/kb/documents/${docId}`)
        .set("authorization", `Bearer ${adminToken}`);
    }
    if (createdKbQuestionIds.length > 0) {
      await prisma.kbQuestion.deleteMany({ where: { id: { in: createdKbQuestionIds } } });
    }
    await prisma.kbConcept.deleteMany({ where: { slug: conceptSlug } });
    await prisma.kbTopic.deleteMany({ where: { slug: topicSlug } });
    await prisma.company.deleteMany({ where: { slug: companySlug } });
    await prisma.auditLog.deleteMany({
      where: { actorUserId: { in: [adminUserId, candAUserId, candBUserId] } }
    });
    await prisma.user.deleteMany({
      where: { id: { in: [adminUserId, candAUserId, candBUserId] } }
    });
    await closeRedisClient();
    await prisma.$disconnect();
  });

  it("orchestrates full session lifecycle, deterministic transitions, refresh recovery, duplicate prevention, extensions, incomplete vs completed reports, ownership isolation, and evaluator failure resilience", async () => {
    // 1. Create & Prepare Session #1 (short budget to test dynamic mandatory extension & completion)
    const createRes = await request(app)
      .post("/api/v1/interviews/sessions")
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        resumeId: resumeAId,
        companySlug,
        roleNormalized,
        targetDurationSec: 300,
        targetQuestionCount: 3,
        maxFollowUpsPerQuestion: 1,
        mandatoryTopics: ["resume-projects", "core-cs-fundamentals"]
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.status).toBe("READY");
    const sessionId = createRes.body.id as string;

    // Cross-candidate ownership isolation (Candidate B gets 403)
    expect(
      (
        await request(app)
          .get(`/api/v1/interviews/sessions/${sessionId}`)
          .set("authorization", `Bearer ${candBToken}`)
      ).status
    ).toBe(403);

    // 2. Start Session -> IN_PROGRESS + Pause -> PAUSED -> Reject answer while PAUSED -> Resume -> IN_PROGRESS
    const startRes = await request(app)
      .post(`/api/v1/interviews/sessions/${sessionId}/start`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({});
    expect(startRes.status).toBe(200);
    expect(startRes.body.status).toBe("IN_PROGRESS");
    expect(startRes.body.currentTurnIndex).toBe(1);
    expect(startRes.body.currentPromptText).toBeTruthy();

    const pauseRes = await request(app)
      .post(`/api/v1/interviews/sessions/${sessionId}/pause`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({ clientElapsedSec: 45 });
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.status).toBe("PAUSED");

    const blockedAnsWhilePaused = await request(app)
      .post(`/api/v1/interviews/sessions/${sessionId}/answers`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        idempotencyKey: "paused-should-fail",
        answerText: "Trying to submit while paused"
      });
    expect(blockedAnsWhilePaused.status).toBe(409);

    const resumeRes = await request(app)
      .post(`/api/v1/interviews/sessions/${sessionId}/resume`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({});
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.status).toBe("IN_PROGRESS");

    // 3. Submit Answer #1 with elapsed >= targetDurationSec (350 >= 300) BEFORE mandatory topics are covered -> MUST extend budget instead of skipping!
    const ans1Key = `ans-1-${runId}`;
    const ans1Res = await request(app)
      .post(`/api/v1/interviews/sessions/${sessionId}/answers`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        idempotencyKey: ans1Key,
        answerText:
          "We insert webhook events into a PostgreSQL transactional outbox table inside the same ACID transaction because partial network crashes occur, and use idempotency key deduplication with exponential backoff.",
        clientElapsedSec: 350
      });
    expect(ans1Res.status).toBe(200);
    expect(ans1Res.body.duplicateIgnored).toBe(false);
    expect(ans1Res.body.session.status).toBe("IN_PROGRESS");

    // Duplicate idempotency replay is ignored cleanly
    const dupRes = await request(app)
      .post(`/api/v1/interviews/sessions/${sessionId}/answers`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        idempotencyKey: ans1Key,
        answerText:
          "We insert webhook events into a PostgreSQL transactional outbox table inside the same ACID transaction."
      });
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.duplicateIgnored).toBe(true);
    expect(dupRes.body.session.turns.length).toBe(ans1Res.body.session.turns.length);

    // Refresh Recovery Check via GET /sessions/:id
    const recoverRes = await request(app)
      .get(`/api/v1/interviews/sessions/${sessionId}`)
      .set("authorization", `Bearer ${candAToken}`);
    expect(recoverRes.status).toBe(200);
    expect(recoverRes.body.id).toBe(sessionId);
    expect(recoverRes.body.turns[0].answerStatus).toBe("EVALUATED");
    expect(recoverRes.body.turns[0].observedEvidence.length).toBeGreaterThan(0);

    // Continue answering remaining turns until all mandatory topics covered -> COMPLETED + Report
    let current = recoverRes.body as {
      status: string;
      currentTurnIndex: number;
      extensionSec: number;
      uncoveredMandatoryTopics: string[];
    };
    let stepCounter = 2;
    while (current.status === "IN_PROGRESS" && stepCounter <= 8) {
      const nextAns = await request(app)
        .post(`/api/v1/interviews/sessions/${sessionId}/answers`)
        .set("authorization", `Bearer ${candAToken}`)
        .send({
          idempotencyKey: `ans-${stepCounter}-${runId}`,
          answerText:
            "In my transactional outbox project I used SELECT FOR UPDATE SKIP LOCKED concurrency, idempotency key deduplication, exponential backoff, and dead letter queues to preserve invariants and bound WAL latency.",
          codeSnippet: "SELECT * FROM outbox FOR UPDATE SKIP LOCKED LIMIT 50;",
          codeLanguage: "sql",
          clientElapsedSec: 400 + stepCounter * 30
        });
      expect(nextAns.status).toBe(200);
      current = nextAns.body.session;
      stepCounter += 1;
    }

    expect(current.status).toBe("COMPLETED");
    expect(current.uncoveredMandatoryTopics).toEqual([]);
    expect(current.extensionSec).toBeGreaterThan(0);

    const reportRes = await request(app)
      .get(`/api/v1/interviews/sessions/${sessionId}/report`)
      .set("authorization", `Bearer ${candAToken}`);
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.completionStatus).toBe("COMPLETED");
    expect(reportRes.body.observedStrengths.length).toBeGreaterThan(0);
    expect(reportRes.body.aiFeedbackInsights.length).toBeGreaterThan(0);

    // 4. Create Session #2 and finish BEFORE mandatory topics are covered -> MUST become INCOMPLETE (never COMPLETED)!
    const incompleteCreate = await request(app)
      .post("/api/v1/interviews/sessions")
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        resumeId: resumeAId,
        companySlug,
        roleNormalized,
        targetDurationSec: 1800,
        targetQuestionCount: 4,
        mandatoryTopics: ["resume-projects", "core-cs-fundamentals", "unreached-mandatory-topic"]
      });
    const incId = incompleteCreate.body.id as string;
    await request(app)
      .post(`/api/v1/interviews/sessions/${incId}/start`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({});

    const finishEarly = await request(app)
      .post(`/api/v1/interviews/sessions/${incId}/complete`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({});
    expect(finishEarly.status).toBe(200);
    expect(finishEarly.body.status).toBe("INCOMPLETE");
    expect(finishEarly.body.incompletionReason).toContain("Mandatory topics uncovered");
    expect(finishEarly.body.report.completionStatus).toBe("INCOMPLETE");

    // Cannot transition terminal INCOMPLETE session back to IN_PROGRESS
    const reopenBlocked = await request(app)
      .post(`/api/v1/interviews/sessions/${incId}/resume`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({});
    expect(reopenBlocked.status).toBe(409);

    // 5. Cancel workflow check on Session #3
    const cancelCreate = await request(app)
      .post("/api/v1/interviews/sessions")
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        resumeId: resumeAId,
        companySlug,
        roleNormalized
      });
    const cancelId = cancelCreate.body.id as string;
    const cancelRes = await request(app)
      .post(`/api/v1/interviews/sessions/${cancelId}/cancel`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({ reason: "Candidate rescheduled" });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe("CANCELLED");

    // 6. AI Provider Failure Resilience: answer safely recorded as EVALUATION_DEGRADED without loss
    const degradedApp = express();
    degradedApp.use(express.json());
    degradedApp.use(correlationIdMiddleware);
    degradedApp.use(
      "/api/v1/interviews",
      createInterviewSessionRouter({
        disableRateLimit: true,
        evaluateAnswerFn: async () => {
          throw new Error("Simulated Gemini API 504 timeout");
        }
      })
    );
    degradedApp.use(errorHandler);

    const degradedSess = await request(degradedApp)
      .post("/api/v1/interviews/sessions")
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        resumeId: resumeAId,
        companySlug,
        roleNormalized
      });
    const degId = degradedSess.body.id as string;
    await request(degradedApp)
      .post(`/api/v1/interviews/sessions/${degId}/start`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({});

    const submitOnFailure = await request(degradedApp)
      .post(`/api/v1/interviews/sessions/${degId}/answers`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        idempotencyKey: `degraded-${runId}`,
        answerText: "Preserved answer even when evaluator provider fails."
      });
    expect(submitOnFailure.status).toBe(200);
    const firstTurn = submitOnFailure.body.session.turns[0];
    expect(firstTurn.candidateAnswerText).toBe(
      "Preserved answer even when evaluator provider fails."
    );
    expect(firstTurn.answerStatus).toBe("EVALUATION_DEGRADED");
    expect(firstTurn.score).toBeNull();
    expect(firstTurn.evaluationError).toContain("Simulated Gemini API 504 timeout");
  });
});
