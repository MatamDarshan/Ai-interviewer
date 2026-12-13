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

describe("Phase 3A live integration tests (Postgres + Qdrant + FastEmbed all-MiniLM-L6-v2)", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const adminEmail = `kb-admin-${runId}@example.com`;
  const candEmail = `kb-cand-${runId}@example.com`;
  const createdDocIds: string[] = [];
  const createdTopicSlugs = [`trees-${runId}`, `balanced-trees-${runId}`];
  const createdConceptSlugs = [`bst-${runId}`, `bplus-${runId}`];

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
  });

  afterAll(async () => {
    // Clean up Qdrant points via AI service for any ingested documents
    for (const docId of createdDocIds) {
      await prisma.kbDocument.deleteMany({ where: { id: docId } });
    }
    await prisma.kbConcept.deleteMany({ where: { slug: { in: createdConceptSlugs } } });
    await prisma.kbTopic.deleteMany({ where: { slug: { in: createdTopicSlugs } } });
    await prisma.user.deleteMany({ where: { email: { in: [adminEmail, candEmail] } } });
    await closeRedisClient();
    await prisma.$disconnect();
  });

  it("seeds 8 core CSE domains, builds hierarchy/prerequisites, ingests, deduplicates, embeds (384d), retrieves with provenance filters, re-indexes, and deletes", async () => {
    // Login as Admin and register Candidate
    const adminLogin = await request(app).post("/api/v1/auth/login").send({
      email: adminEmail,
      password: "AdminStrong123"
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.accessToken as string;

    const candReg = await request(app).post("/api/v1/auth/register").send({
      email: candEmail,
      password: "CandStrong123",
      fullName: "KB Candidate"
    });
    expect(candReg.status).toBe(201);
    const candToken = candReg.body.accessToken as string;

    // 1. Domains include all 8 core CSE subjects
    const domainsRes = await request(app)
      .get("/api/v1/kb/domains")
      .set("authorization", `Bearer ${candToken}`);
    expect(domainsRes.status).toBe(200);
    expect(domainsRes.body.items.length).toBeGreaterThanOrEqual(8);

    // 2. Candidate cannot ingest KB documents (403)
    const forbiddenIngest = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${candToken}`)
      .send({
        domainSlug: "dbms",
        title: "Unauthorized",
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Sample",
        sourceType: "CURATED_SAMPLE",
        content: "Should be blocked for non-curator roles."
      });
    expect(forbiddenIngest.status).toBe(403);

    // 3. Create hierarchical topics
    const parentTopic = await request(app)
      .post("/api/v1/kb/topics")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dsa",
        slug: createdTopicSlugs[0],
        name: "Trees",
        sortOrder: 1
      });
    expect(parentTopic.status).toBe(201);

    const childTopic = await request(app)
      .post("/api/v1/kb/topics")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dsa",
        parentTopicSlug: createdTopicSlugs[0],
        slug: createdTopicSlugs[1],
        name: "Balanced Trees",
        sortOrder: 2
      });
    expect(childTopic.status).toBe(201);
    expect(childTopic.body.parentTopicId).toBe(parentTopic.body.id);

    // 4. Create prerequisite concept + dependent concept
    const bstRes = await request(app)
      .post("/api/v1/kb/concepts")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dsa",
        topicSlug: createdTopicSlugs[0],
        slug: createdConceptSlugs[0],
        title: "Binary Search Tree",
        summary: "Ordered tree supporting O(h) lookup and traversal.",
        verifiedAt: "2026-12-13T00:00:00Z"
      });
    expect(bstRes.status).toBe(201);

    const bplusRes = await request(app)
      .post("/api/v1/kb/concepts")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dsa",
        topicSlug: createdTopicSlugs[1],
        slug: createdConceptSlugs[1],
        title: "B+ Tree",
        summary: "Disk-optimized search tree with linked leaves.",
        prerequisiteSlugs: [createdConceptSlugs[0]],
        verifiedAt: "2026-12-13T00:00:00Z"
      });
    expect(bplusRes.status).toBe(201);
    expect(bplusRes.body.prerequisiteSlugs).toEqual([createdConceptSlugs[0]]);

    // 5. Ingest SOURCE_BACKED document -> embeds 384-dim via all-MiniLM-L6-v2 & indexes in live Qdrant
    const srcIngest = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dsa",
        topicSlug: createdTopicSlugs[1],
        conceptSlug: createdConceptSlugs[1],
        title: `B+ Tree Range Scan Note ${runId}`,
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic CSE Corpus v1",
        sourceUrl: "https://example.edu/cse/b-plus-tree",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z",
        content: `Run-${runId}: B+ trees keep all data pointers in sequentially linked leaf pages so range queries traverse disk pages efficiently.`
      });
    expect(srcIngest.status).toBe(201);
    expect(srcIngest.body.status).toBe("INGESTED");
    expect(srcIngest.body.embeddingDim).toBe(384);
    expect(srcIngest.body.chunkCount).toBeGreaterThanOrEqual(1);
    const srcDocId = srcIngest.body.documentId as string;
    createdDocIds.push(srcDocId);

    // 6. Duplicate ingestion is skipped cleanly
    const dupIngest = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dsa",
        topicSlug: createdTopicSlugs[1],
        conceptSlug: createdConceptSlugs[1],
        title: `B+ Tree Range Scan Note ${runId}`,
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic CSE Corpus v1",
        sourceUrl: "https://example.edu/cse/b-plus-tree",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z",
        content: `Run-${runId}: B+ trees keep all data pointers in sequentially linked leaf pages so range queries traverse disk pages efficiently.`
      });
    expect(dupIngest.status).toBe(200);
    expect(dupIngest.body.status).toBe("SKIPPED_DUPLICATE");
    expect(dupIngest.body.documentId).toBe(srcDocId);

    // 7. Ingest separate AI_GENERATED explanation
    const aiIngest = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dsa",
        topicSlug: createdTopicSlugs[1],
        conceptSlug: createdConceptSlugs[1],
        title: `AI Note on B+ Tree ${runId}`,
        contentOrigin: "AI_GENERATED",
        sourceType: "AI_SYNTHESIZED",
        content: `Run-${runId}: AI explanation comparing B+ tree fan-out and hash index equality lookup trade-offs.`
      });
    expect(aiIngest.status).toBe(201);
    const aiDocId = aiIngest.body.documentId as string;
    createdDocIds.push(aiDocId);

    // 8. Concept detail keeps sourceBackedDocuments separate from aiGeneratedDocuments
    const conceptDetail = await request(app)
      .get(`/api/v1/kb/concepts/${createdConceptSlugs[1]}`)
      .set("authorization", `Bearer ${candToken}`);
    expect(conceptDetail.status).toBe(200);
    expect(conceptDetail.body.sourceBackedDocuments).toHaveLength(1);
    expect(conceptDetail.body.aiGeneratedDocuments).toHaveLength(1);

    // 9. Retrieval with metadata filter returns source attribution + prerequisites
    const searchSrc = await request(app)
      .post("/api/v1/kb/search")
      .set("authorization", `Bearer ${candToken}`)
      .send({
        query: "linked leaf pages range queries B+ trees",
        domainSlug: "dsa",
        conceptSlug: createdConceptSlugs[1],
        contentOrigin: "SOURCE_BACKED",
        verifiedOnly: true,
        limit: 5
      });
    expect(searchSrc.status).toBe(200);
    expect(searchSrc.body.embeddingDim).toBe(384);
    expect(searchSrc.body.hits.length).toBeGreaterThanOrEqual(1);
    expect(searchSrc.body.hits[0].documentId).toBe(srcDocId);
    expect(searchSrc.body.hits[0].sourceName).toBe("Synthetic CSE Corpus v1");
    expect(searchSrc.body.hits[0].prerequisiteSlugs).toEqual([createdConceptSlugs[0]]);

    // 10. Re-index increments version cleanly
    const reindexRes = await request(app)
      .post(`/api/v1/kb/documents/${srcDocId}/reindex`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({});
    expect(reindexRes.status).toBe(200);
    expect(reindexRes.body.status).toBe("REINDEXED");
    expect(reindexRes.body.version).toBe(2);

    // 11. Delete both documents and verify Qdrant + Postgres cleanup
    expect(
      (
        await request(app)
          .delete(`/api/v1/kb/documents/${srcDocId}`)
          .set("authorization", `Bearer ${adminToken}`)
      ).status
    ).toBe(204);
    expect(
      (
        await request(app)
          .delete(`/api/v1/kb/documents/${aiDocId}`)
          .set("authorization", `Bearer ${adminToken}`)
      ).status
    ).toBe(204);

    const postDeleteSearch = await request(app)
      .post("/api/v1/kb/search")
      .set("authorization", `Bearer ${candToken}`)
      .send({
        query: "linked leaf pages range queries",
        conceptSlug: createdConceptSlugs[1],
        limit: 5
      });
    expect(postDeleteSearch.status).toBe(200);
    expect(postDeleteSearch.body.hits).toHaveLength(0);
  });
});
