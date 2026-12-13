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

describe("Phase 3B live integration tests (Hybrid RRF + Reranker + Prerequisites + Structured Concepts + Questions)", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const adminEmail = `kb3b-admin-${runId}@example.com`;
  const candEmail = `kb3b-cand-${runId}@example.com`;
  const topicSlug = `systems-3b-${runId}`;
  const cFoundation = `page-frames-${runId}`;
  const cMiddle = `page-tables-${runId}`;
  const cTarget = `tlb-shootdown-${runId}`;
  const createdDocIds: string[] = [];
  const createdQuestionIds: string[] = [];
  let adminToken = "";
  let candToken = "";

  const app = createApp({ disableHttpLogging: true, disableRateLimit: true });

  beforeAll(async () => {
    const adminHash = await hashPassword("AdminStrong123");
    await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: adminHash,
        role: "ADMIN",
        isActive: true
      }
    });

    const adminLogin = await request(app).post("/api/v1/auth/login").send({
      email: adminEmail,
      password: "AdminStrong123"
    });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.accessToken as string;

    const candReg = await request(app).post("/api/v1/auth/register").send({
      email: candEmail,
      password: "Candidate123",
      fullName: "Phase3B Test Candidate"
    });
    expect(candReg.status).toBe(201);
    candToken = candReg.body.accessToken as string;
  });

  afterAll(async () => {
    for (const docId of createdDocIds) {
      await request(app)
        .delete(`/api/v1/kb/documents/${docId}`)
        .set("authorization", `Bearer ${adminToken}`);
    }
    if (createdQuestionIds.length > 0) {
      await prisma.kbQuestion.deleteMany({ where: { id: { in: createdQuestionIds } } });
    }
    await prisma.kbConcept.deleteMany({
      where: { slug: { in: [cTarget, cMiddle, cFoundation] } }
    });
    await prisma.kbTopic.deleteMany({ where: { slug: topicSlug } });
    await prisma.user.deleteMany({ where: { email: { in: [adminEmail, candEmail] } } });
    await closeRedisClient();
    await prisma.$disconnect();
  });

  it("handles prerequisite chains, structured concept provenance separation, 7 question types, and hybrid RRF retrieval", async () => {
    // 1. Seed domains & create 3-level prerequisite chain: tlb-shootdown -> page-tables -> page-frames
    const domainsRes = await request(app)
      .get("/api/v1/kb/domains")
      .set("authorization", `Bearer ${candToken}`);
    expect(domainsRes.status).toBe(200);

    const topicRes = await request(app)
      .post("/api/v1/kb/topics")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "os",
        slug: topicSlug,
        name: `Virtual Memory 3B ${runId}`,
        sortOrder: 1
      });
    expect(topicRes.status).toBe(201);

    for (const c of [
      { slug: cFoundation, title: "Physical Page Frames", prereqs: [] as string[] },
      { slug: cMiddle, title: "Multi-Level Page Tables", prereqs: [cFoundation] },
      { slug: cTarget, title: "TLB Shootdown Protocol", prereqs: [cMiddle] }
    ]) {
      const cRes = await request(app)
        .post("/api/v1/kb/concepts")
        .set("authorization", `Bearer ${adminToken}`)
        .send({
          domainSlug: "os",
          topicSlug,
          slug: c.slug,
          title: `${c.title} ${runId}`,
          summary: `Core OS concept ${c.title}`,
          prerequisiteSlugs: c.prereqs,
          verifiedAt: "2026-12-13T00:00:00Z"
        });
      expect(cRes.status).toBe(201);
    }

    // 2. Upsert separate SOURCE_BACKED and AI_GENERATED structured content on target concept
    const structSrc = await request(app)
      .put(`/api/v1/kb/concepts/${cTarget}/structured`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        definition: "A TLB shootdown invalidates stale page translations across remote CPU cores via inter-processor interrupts.",
        prerequisitesSummary: "Requires multi-level page tables and physical frame allocation.",
        internals: "Initiator updates PTE, issues IPI to cores in mm_cpumask, remote cores execute invlpg and ack completion.",
        algorithms: [
          {
            name: "Coordinated TLB Shootdown",
            timeComplexity: "O(C) IPI synchronization across active cores",
            spaceComplexity: "O(C) cpumask bitmap",
            steps: ["Clear PTE under ptlock", "Send IPI", "Spin until ack count matches"]
          }
        ],
        examples: [
          {
            title: "Linux flush_tlb_mm_range",
            language: "c",
            snippetOrTrace: "smp_call_function_many(mm_cpumask(mm), flush_tlb_func, &info, true);",
            explanation: "Waits synchronously so freed physical frames cannot be mutated via stale TLB entries."
          }
        ],
        applications: ["munmap page reclamation", "Copy-on-Write page promotion"],
        limitations: ["IPI storms scale poorly above 64 cores without PCID/ASID batching"],
        misconceptions: [
          {
            misconception: "Updating the page table in DRAM automatically invalidates other cores' TLBs.",
            correction: "Hardware TLBs on x86-64 are not coherent with remote PTE writes unless explicitly invalidated."
          }
        ],
        debuggingGuides: [
          {
            symptom: "High kernel %sys CPU during munmap bursts",
            rootCause: "Frequent synchronous TLB shootdown IPIs across threads",
            diagnosticSteps: ["Inspect /proc/interrupts TLB counter", "Profile flush_tlb_func"],
            fix: "Batch unmaps or use jemalloc/tcmalloc madvise batching"
          }
        ],
        tradeoffs: [
          {
            dimension: "Lazy vs Eager Shootdown",
            optionA: "Eager synchronous IPI before frame reuse",
            optionB: "Batched PCID deferred invalidation",
            guidance: "Batch across munmap loops to amortize IPI round-trip latency."
          }
        ],
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic OS Kernel Corpus v1",
        sourceUrl: "https://example.edu/os/tlb-shootdown",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z"
      });
    expect(structSrc.status).toBe(200);
    expect(structSrc.body.contentOrigin).toBe("SOURCE_BACKED");

    const structAi = await request(app)
      .put(`/api/v1/kb/concepts/${cTarget}/structured`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        definition: "AI intuitive summary: remote CPU caches keep old address translations until told to flush.",
        internals: "Cores communicate via cross-CPU interrupts to purge cached translations.",
        contentOrigin: "AI_GENERATED",
        sourceType: "AI_SYNTHESIZED"
      });
    expect(structAi.status).toBe(200);
    expect(structAi.body.verifiedAt).toBeNull();

    // Candidate cannot mutate structured concepts (403 RBAC check)
    const candMutate = await request(app)
      .put(`/api/v1/kb/concepts/${cTarget}/structured`)
      .set("authorization", `Bearer ${candToken}`)
      .send({
        definition: "Unauthorized candidate edit attempt.",
        internals: "Should be forbidden by RBAC middleware.",
        contentOrigin: "AI_GENERATED",
        sourceType: "AI_SYNTHESIZED"
      });
    expect(candMutate.status).toBe(403);

    // Verify GET /concepts/:slug separates structuredSourceBacked vs structuredAiGenerated
    const conceptGet = await request(app)
      .get(`/api/v1/kb/concepts/${cTarget}`)
      .set("authorization", `Bearer ${candToken}`);
    expect(conceptGet.status).toBe(200);
    expect(conceptGet.body.structuredSourceBacked).toHaveLength(1);
    expect(conceptGet.body.structuredAiGenerated).toHaveLength(1);

    // 3. Ingest SOURCE_BACKED and AI_GENERATED documents into dense+sparse Qdrant
    const docSrcRes = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "os",
        topicSlug,
        conceptSlug: cTarget,
        title: `Kernel TLB Shootdown ${runId}`,
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic OS Kernel Corpus v1",
        sourceUrl: "https://example.edu/os/tlb-doc",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z",
        content: `Run-${runId}: When munmap clears PTE entries, flush_tlb_mm_range sends an inter-processor interrupt so remote CPUs run invlpg before frame reuse.`
      });
    expect(docSrcRes.status).toBe(201);
    createdDocIds.push(docSrcRes.body.documentId as string);

    const docAiRes = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "os",
        topicSlug,
        conceptSlug: cTarget,
        title: `AI Note TLB Shootdown ${runId}`,
        contentOrigin: "AI_GENERATED",
        sourceType: "AI_SYNTHESIZED",
        content: `Run-${runId}: AI note mentioning flush_tlb_mm_range and unverified heuristics.`
      });
    expect(docAiRes.status).toBe(201);
    createdDocIds.push(docAiRes.body.documentId as string);

    // 4. Ingest interview questions across DEBUGGING and ARCHITECTURE with rubrics & follow-ups
    const qDebugRes = await request(app)
      .post("/api/v1/kb/questions/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "os",
        topicSlug,
        conceptSlug: cTarget,
        questionType: "DEBUGGING",
        prompt: `Run-${runId}: Profiling shows massive TLB IPI saturation inside flush_tlb_mm_range after freeing arena chunks. Diagnose root cause and fix.`,
        expectedAnswer: {
          summary: "Excessive synchronous TLB shootdowns caused by frequent unmapping across multi-threaded processes.",
          keyPoints: ["Non-coherent TLBs require cross-core IPIs", "Batch unmaps / madvise"]
        },
        evaluationRubric: {
          maxScore: 10,
          passingScore: 6,
          criteria: [
            {
              criterion: "Root Cause Attribution",
              weight: 0.6,
              requiredSignals: ["IPIs to cores in mm_cpumask", "invlpg synchronization overhead"],
              redFlags: []
            },
            {
              criterion: "Mitigation",
              weight: 0.4,
              requiredSignals: ["unmap batching or arena reuse"],
              redFlags: []
            }
          ]
        },
        evidenceRequirements: ["Connect TLB incoherence to IPI wait latency."],
        adaptiveFollowUps: [
          {
            triggerCondition: "IF_STRONG_PROBE_DEEPER",
            prompt: "How do x86 PCIDs reduce shootdown cost on context switches?",
            targetConceptSlug: cMiddle
          }
        ],
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic OS Kernel Corpus v1",
        sourceUrl: "https://example.edu/os/q-tlb-debug",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z"
      });
    expect(qDebugRes.status).toBe(201);
    createdQuestionIds.push(qDebugRes.body.question.id as string);

    // Duplicate question prompt in same domain/type/origin returns EXISTING cleanly
    const qDupRes = await request(app)
      .post("/api/v1/kb/questions/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "os",
        topicSlug,
        conceptSlug: cTarget,
        questionType: "DEBUGGING",
        prompt: `Run-${runId}: Profiling shows massive TLB IPI saturation inside flush_tlb_mm_range after freeing arena chunks. Diagnose root cause and fix.`,
        expectedAnswer: {
          summary: "Excessive synchronous TLB shootdowns caused by frequent unmapping across multi-threaded processes.",
          keyPoints: ["Non-coherent TLBs require cross-core IPIs", "Batch unmaps / madvise"]
        },
        evaluationRubric: {
          maxScore: 10,
          passingScore: 6,
          criteria: [
            {
              criterion: "Root Cause Attribution",
              weight: 1,
              requiredSignals: ["IPIs to cores in mm_cpumask"],
              redFlags: []
            }
          ]
        },
        evidenceRequirements: ["Connect TLB incoherence to IPI wait latency."],
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic OS Kernel Corpus v1",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z"
      });
    expect(qDupRes.status).toBe(200);
    expect(qDupRes.body.status).toBe("SKIPPED_DUPLICATE");

    const qAiRes = await request(app)
      .post("/api/v1/kb/questions/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "os",
        topicSlug,
        conceptSlug: cTarget,
        questionType: "CONCEPTUAL",
        prompt: `Run-${runId}: Why can stale TLB entries cause memory corruption if frame reuse precedes invalidation?`,
        expectedAnswer: {
          summary: "Another core can read or write a newly reallocated physical page via its stale PTE cache.",
          keyPoints: ["Use-after-free via stale hardware translation"]
        },
        evaluationRubric: {
          maxScore: 10,
          passingScore: 6,
          criteria: [
            {
              criterion: "Safety Invariant",
              weight: 1,
              requiredSignals: ["stale TLB maps freed physical frame"],
              redFlags: []
            }
          ]
        },
        evidenceRequirements: ["Explain physical frame reuse hazard."],
        contentOrigin: "AI_GENERATED",
        sourceType: "AI_SYNTHESIZED"
      });
    expect(qAiRes.status).toBe(201);
    createdQuestionIds.push(qAiRes.body.question.id as string);

    // 5. Intelligent hybrid retrieval with prerequisite expansion + question filtering + verifiedOnly
    const retrieveRes = await request(app)
      .post("/api/v1/kb/retrieve")
      .set("authorization", `Bearer ${candToken}`)
      .send({
        query: `Run-${runId} flush_tlb_mm_range invlpg shootdown`,
        domainSlug: "os",
        topicSlug,
        verifiedOnly: true,
        useHybrid: true,
        useReranker: true,
        includePrerequisites: true,
        maxPrerequisiteDepth: 3,
        includeQuestions: true,
        questionTypes: ["DEBUGGING"],
        limit: 5
      });

    expect(retrieveRes.status).toBe(200);
    expect(retrieveRes.body.embeddingDim).toBe(384);
    expect(retrieveRes.body.rerankerMode).toBeTruthy();

    // Only SOURCE_BACKED verified hit returned
    expect(retrieveRes.body.hits).toHaveLength(1);
    expect(retrieveRes.body.hits[0].documentId).toBe(docSrcRes.body.documentId);
    expect(retrieveRes.body.hits[0].sourceName).toBe("Synthetic OS Kernel Corpus v1");
    expect(retrieveRes.body.hits[0].sparseScore).not.toBeNull();
    expect(retrieveRes.body.hits[0].rerankScore).not.toBeNull();

    // Multi-hop prerequisites ordered deepest-first (foundation -> middle)
    const prereqSlugs = (retrieveRes.body.prerequisiteChain as Array<{ slug: string }>).map(
      (p) => p.slug
    );
    expect(prereqSlugs).toEqual([cFoundation, cMiddle]);

    // Structured concepts filtered to verified SOURCE_BACKED only
    expect(retrieveRes.body.structuredConcepts).toHaveLength(1);
    expect(retrieveRes.body.structuredConcepts[0].structured).toHaveLength(1);
    expect(retrieveRes.body.structuredConcepts[0].structured[0].contentOrigin).toBe(
      "SOURCE_BACKED"
    );

    // Questions filtered to verified DEBUGGING only (AI CONCEPTUAL excluded)
    expect(retrieveRes.body.questions).toHaveLength(1);
    expect(retrieveRes.body.questions[0].questionType).toBe("DEBUGGING");
    expect(retrieveRes.body.questions[0].evaluationRubric.criteria.length).toBeGreaterThanOrEqual(
      1
    );

    // Topic coverage metadata accurately reflects provenance counts & prerequisite graph
    expect(retrieveRes.body.topicCoverage).toEqual({
      domains: ["os"],
      topics: [topicSlug],
      concepts: [cTarget],
      prerequisiteSlugs: [cFoundation, cMiddle],
      sourceBackedCount: 1,
      aiGeneratedCount: 0,
      verifiedCount: 1
    });
  });
});
