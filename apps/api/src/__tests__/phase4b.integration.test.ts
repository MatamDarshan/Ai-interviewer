import crypto from "node:crypto";
import fs from "node:fs";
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

describe("Phase 4B end-to-end live integration tests (Resume + Company + KB + Deterministic Selection)", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const adminEmail = `p4b-admin-${runId}@example.com`;
  const candAEmail = `p4b-canda-${runId}@example.com`;
  const candBEmail = `p4b-candb-${runId}@example.com`;

  const richCompanySlug = `acme-4b-rich-${runId}`;
  const sparseCompanySlug = `stealth-4b-sparse-${runId}`;
  const roleNormalized = "backend-distributed-systems-engineer";
  const topicSlug = `p4b-topic-${runId}`;
  const conceptSlug = `p4b-mvcc-${runId}`;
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
    adminToken = (
      await request(app).post("/api/v1/auth/login").send({
        email: adminEmail,
        password: "AdminStrong123"
      })
    ).body.accessToken as string;

    const regA = await request(app).post("/api/v1/auth/register").send({
      email: candAEmail,
      password: "Candidate123",
      fullName: "Phase4B Candidate A"
    });
    candAUserId = regA.body.user.id as string;
    candAToken = regA.body.accessToken as string;

    const regB = await request(app).post("/api/v1/auth/register").send({
      email: candBEmail,
      password: "Candidate123",
      fullName: "Phase4B Candidate B"
    });
    candBUserId = regB.body.user.id as string;
    candBToken = regB.body.accessToken as string;

    // Seed Candidate A analyzed resume + explicit claims (Phase 2B foundation)
    const candAProfile = await prisma.candidateProfile.findUniqueOrThrow({
      where: { userId: candAUserId }
    });
    const resume = await prisma.resume.create({
      data: {
        candidateId: candAProfile.id,
        originalFilename: `synthetic_resume_${runId}.pdf`,
        storageKey: `synthetic/${runId}.enc`,
        sha256: crypto.createHash("sha256").update(`resume-${runId}`).digest("hex"),
        mimeType: "application/pdf",
        fileSizeBytes: 2048,
        scanStatus: "CLEAN",
        parseStatus: "COMPLETED",
        isActive: true,
        extractedText:
          "Built PostgreSQL outbox relay service in Go processing 12k webhooks/sec with idempotent consumers.",
        parsedAt: new Date(),
        expiresAt: new Date(Date.now() + 30 * 86_400_000)
      }
    });
    resumeAId = resume.id;

    await prisma.resumeAnalysis.create({
      data: {
        resumeId: resume.id,
        summary: "Backend systems engineer experienced in Go, PostgreSQL transactional outboxes, and Redis.",
        explicitData: { skills: ["Go", "PostgreSQL", "Redis"] },
        inferredInsights: { themes: ["Event-driven durability"] },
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
        statement: "Built PostgreSQL outbox relay service handling 12k webhooks/sec with idempotent keys.",
        evidenceExcerpt:
          "Built PostgreSQL outbox relay service in Go processing 12k webhooks/sec with idempotent consumers.",
        evidenceVerified: true,
        confidenceScore: 0.92,
        technicalConcepts: ["PostgreSQL", "Idempotency", "Go"],
        verificationPriority: "HIGH",
        probingAngles: ["How did you bound WAL retention and handle poison webhook payloads?"]
      }
    });

    // Seed Phase 3B KB Concept, Document & Question
    await request(app).get("/api/v1/kb/domains").set("authorization", `Bearer ${adminToken}`);
    await request(app)
      .post("/api/v1/kb/topics")
      .set("authorization", `Bearer ${adminToken}`)
      .send({ domainSlug: "dbms", slug: topicSlug, name: `MVCC ${runId}`, sortOrder: 1 });
    await request(app)
      .post("/api/v1/kb/concepts")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dbms",
        topicSlug,
        slug: conceptSlug,
        title: `PostgreSQL MVCC ${runId}`,
        summary: "Multi-version concurrency control and tuple visibility.",
        prerequisiteSlugs: [],
        verifiedAt: "2026-12-13T00:00:00Z"
      });
    await request(app)
      .put(`/api/v1/kb/concepts/${conceptSlug}/structured`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        definition: "MVCC maintains multiple row tuple versions so readers do not block writers.",
        internals: "Tuple xmin/xmax transaction IDs are checked against active snapshots.",
        misconceptions: [
          {
            misconception: "MVCC deletes overwritten tuples immediately.",
            correction: "VACUUM reclaims dead tuples asynchronously once snapshots pass."
          }
        ],
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic DBMS Corpus",
        sourceUrl: "https://example.edu/dbms/mvcc-p4b",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z"
      });

    const docRes = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dbms",
        topicSlug,
        conceptSlug,
        title: `MVCC Snapshot Isolation ${runId}`,
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic DBMS Corpus",
        sourceUrl: "https://example.edu/dbms/mvcc-doc",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z",
        content: `Run-${runId}: MVCC uses xmin and xmax tuple visibility metadata for snapshot isolation in PostgreSQL outbox workers.`
      });
    if (docRes.body.documentId) createdDocIds.push(docRes.body.documentId as string);

    const kbQRes = await request(app)
      .post("/api/v1/kb/questions/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dbms",
        topicSlug,
        conceptSlug,
        questionType: "DEBUGGING",
        prompt: `Run-${runId}: Diagnose why a long-running analytical transaction causes outbox table bloat under PostgreSQL MVCC.`,
        expectedAnswer: {
          summary: "Old snapshot prevents VACUUM from reclaiming dead tuples updated by the outbox worker.",
          keyPoints: ["xmin horizon pinning", "dead tuple accumulation"]
        },
        evaluationRubric: {
          maxScore: 10,
          passingScore: 6,
          criteria: [
            {
              criterion: "MVCC Vacuum Horizon",
              weight: 1,
              requiredSignals: ["old transaction snapshot blocks dead tuple reclamation"],
              redFlags: []
            }
          ]
        },
        evidenceRequirements: ["Connect snapshot age to vacuum dead tuple retention."],
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic DBMS Corpus",
        sourceUrl: "https://example.edu/dbms/q-mvcc-bloat",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z"
      });
    if (kbQRes.body.question?.id) createdKbQuestionIds.push(kbQRes.body.question.id as string);

    // Seed Rich Company (Phase 4A) & Sparse Company
    await request(app)
      .post("/api/v1/companies")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        ...companySample.company,
        slug: richCompanySlug,
        name: `Acme 4B Synthetic ${runId}`
      });
    await request(app)
      .put(`/api/v1/companies/${richCompanySlug}/roles`)
      .set("authorization", `Bearer ${adminToken}`)
      .send(companySample.role);
    await request(app)
      .post(`/api/v1/companies/${richCompanySlug}/job-descriptions`)
      .set("authorization", `Bearer ${adminToken}`)
      .send(companySample.officialJobDescription);
    for (const r of companySample.interviewRounds) {
      await request(app)
        .post(`/api/v1/companies/${richCompanySlug}/rounds`)
        .set("authorization", `Bearer ${adminToken}`)
        .send(r);
    }
    await request(app)
      .post(`/api/v1/companies/${richCompanySlug}/experiences/ingest`)
      .set("authorization", `Bearer ${adminToken}`)
      .send(companySample.candidateReportedExperience);

    // Sparse company with zero reported questions
    await request(app)
      .post("/api/v1/companies")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        slug: sparseCompanySlug,
        name: `Stealth 4B Sparse ${runId}`,
        isSynthetic: true
      });
    await request(app)
      .put(`/api/v1/companies/${sparseCompanySlug}/roles`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        title: "Backend Distributed Systems Engineer",
        normalizedRole: roleNormalized,
        description: "Standard distributed backend role.",
        isSynthetic: true
      });
  });

  afterAll(async () => {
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
    await prisma.company.deleteMany({
      where: { slug: { in: [richCompanySlug, sparseCompanySlug] } }
    });
    await prisma.auditLog.deleteMany({
      where: { actorUserId: { in: [adminUserId, candAUserId, candBUserId] } }
    });
    await prisma.user.deleteMany({
      where: { id: { in: [adminUserId, candAUserId, candBUserId] } }
    });
    await closeRedisClient();
    await prisma.$disconnect();
  });

  it("generates company+resume+KB question sets, falls back when company evidence is sparse, enforces ownership, and runs deterministic adaptive next-question selection", async () => {
    // 1. Cross-candidate isolation check (Candidate B cannot use Candidate A's resume -> 403)
    const forbiddenGen = await request(app)
      .post("/api/v1/interview-intelligence/question-sets/generate")
      .set("authorization", `Bearer ${candBToken}`)
      .send({
        resumeId: resumeAId,
        companySlug: richCompanySlug,
        roleNormalized
      });
    expect(forbiddenGen.status).toBe(403);

    // 2. Rich Company Question Set Generation as Candidate A
    const genRichRes = await request(app)
      .post("/api/v1/interview-intelligence/question-sets/generate")
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        resumeId: resumeAId,
        companySlug: richCompanySlug,
        roleNormalized,
        targetDurationSec: 1800,
        targetQuestionCount: 4,
        mandatoryTopics: ["resume-projects", "jd-requirements", "core-cs-fundamentals"],
        preferReportedQuestions: true,
        includeAiSynthesis: true
      });

    expect(genRichRes.status).toBe(201);
    const setId = genRichRes.body.id as string;
    const items = genRichRes.body.items as Array<{
      id: string;
      sourceClassification: string;
      questionCategory: string;
      sourceUrl: string | null;
      resumeEvidenceExcerpt: string | null;
      topicTags: string[];
      evaluationRubric: { criteria: unknown[] };
      adaptiveFollowUps: Array<{ triggerCondition: string; prompt: string }>;
    }>;

    expect(items.length).toBeGreaterThanOrEqual(3);
    // Genuine candidate-reported question prioritized FIRST with intact URL
    expect(items[0]!.sourceClassification).toBe("REPORTED_COMPANY_QUESTION");
    expect(items[0]!.sourceUrl).toBe(
      "https://community-reports.example.edu/acme-cloud/backend-exp-101"
    );

    // Resume project question present with verbatim excerpt
    const resumeItem = items.find((i) => i.sourceClassification === "RESUME_PROJECT_QUESTION");
    expect(resumeItem).toBeDefined();
    expect(resumeItem!.questionCategory).toBe("PROJECT_BASED");
    expect(resumeItem!.resumeEvidenceExcerpt).toContain("PostgreSQL outbox relay");

    // Verify all mandatory topics exist across generated questions
    const coveredByPlan = new Set(items.flatMap((i) => i.topicTags));
    expect(coveredByPlan.has("resume-projects")).toBe(true);
    expect(coveredByPlan.has("core-cs-fundamentals")).toBe(true);

    // 3. Candidate B cannot view Candidate A's generated set (403)
    const forbiddenGet = await request(app)
      .get(`/api/v1/interview-intelligence/question-sets/${setId}`)
      .set("authorization", `Bearer ${candBToken}`);
    expect(forbiddenGet.status).toBe(403);

    // 4. Deterministic Adaptive Selector progression:
    // Step 4a: First question selection
    const sel1 = await request(app)
      .post(`/api/v1/interview-intelligence/question-sets/${setId}/next-question`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        askedQuestionIds: [],
        coveredTopics: [],
        elapsedDurationSec: 0
      });
    expect(sel1.status).toBe(200);
    expect(sel1.body.decision).toBe("NEXT_QUESTION");
    const firstQId = sel1.body.nextQuestion.id as string;

    // Step 4b: Vague answer triggers adaptive follow-up deterministically
    const selFollowUp = await request(app)
      .post(`/api/v1/interview-intelligence/question-sets/${setId}/next-question`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        currentQuestionId: firstQId,
        askedQuestionIds: [firstQId],
        coveredTopics: sel1.body.nextQuestion.topicTags,
        elapsedDurationSec: 360,
        rubricEvaluation: {
          overallScoreRatio: 0.4,
          missingSignals: [],
          vagueAnswer: true
        },
        allowFollowUp: true
      });
    expect(selFollowUp.status).toBe(200);
    expect(selFollowUp.body.decision).toBe("FOLLOW_UP_RECOMMENDED");
    expect(selFollowUp.body.recommendedFollowUp.triggerCondition).toBe("IF_VAGUE");

    // Step 4c: Duration expired (elapsed > 1800s) WHILE mandatory topic remains uncovered -> MUST extend duration!
    const selExtended = await request(app)
      .post(`/api/v1/interview-intelligence/question-sets/${setId}/next-question`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        currentQuestionId: firstQId,
        askedQuestionIds: [firstQId],
        coveredTopics: sel1.body.nextQuestion.topicTags,
        elapsedDurationSec: 2000, // exceeds targetDurationSec=1800
        allowFollowUp: false
      });
    expect(selExtended.status).toBe(200);
    expect(selExtended.body.decision).toBe("NEXT_QUESTION");
    expect(selExtended.body.budgetExtendedForMandatoryCoverage).toBe(true);
    expect(selExtended.body.uncoveredMandatoryTopics.length).toBeGreaterThan(0);

    // Step 4d: Once all items asked & all mandatory topics covered -> PLAN_COMPLETED
    const selDone = await request(app)
      .post(`/api/v1/interview-intelligence/question-sets/${setId}/next-question`)
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        askedQuestionIds: items.map((i) => i.id),
        coveredTopics: Array.from(coveredByPlan),
        elapsedDurationSec: 1800,
        allowFollowUp: false
      });
    expect(selDone.status).toBe(200);
    expect(selDone.body.decision).toBe("PLAN_COMPLETED");
    expect(selDone.body.uncoveredMandatoryTopics).toEqual([]);

    // 5. Sparse Company triggers transparent standard-role fallback strategy
    const genSparseRes = await request(app)
      .post("/api/v1/interview-intelligence/question-sets/generate")
      .set("authorization", `Bearer ${candAToken}`)
      .send({
        resumeId: resumeAId,
        companySlug: sparseCompanySlug,
        roleNormalized,
        targetQuestionCount: 3,
        mandatoryTopics: ["core-cs-fundamentals"],
        preferReportedQuestions: true
      });
    expect(genSparseRes.status).toBe(201);
    expect(genSparseRes.body.usedFallbackStrategy).toBe(true);
    expect(genSparseRes.body.fallbackReason).toBeTruthy();

    // 6. Audit log check
    const audit = await prisma.auditLog.findFirst({
      where: { actorUserId: candAUserId, action: "INTERVIEW_QUESTION_SET_GENERATE", resourceId: setId }
    });
    expect(audit).not.toBeNull();
  });
});
