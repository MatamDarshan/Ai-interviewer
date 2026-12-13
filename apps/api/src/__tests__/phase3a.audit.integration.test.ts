import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { QdrantClient } from "@qdrant/js-client-rest";
import dotenv from "dotenv";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { createApp } from "../app.js";
import { hashPassword } from "../lib/crypto.js";
import { prisma } from "../lib/prisma.js";
import { closeRedisClient } from "../lib/redis.js";

describe("Phase 3A live security & quality audit (Postgres + Qdrant + Auth)", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const adminEmail = `kb-audit-admin-${runId}@example.com`;
  const candEmail = `kb-audit-cand-${runId}@example.com`;
  const createdDocIds: string[] = [];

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
    for (const docId of createdDocIds) {
      await prisma.kbDocument.deleteMany({ where: { id: docId } });
    }
    await prisma.user.deleteMany({ where: { email: { in: [adminEmail, candEmail] } } });
    await closeRedisClient();
    await prisma.$disconnect();
  });

  it("enforces provenance rules, auth/RBAC, cross-domain/version isolation, and full Postgres+Qdrant deletion", async () => {
    // 1. Unauthenticated access rejected with 401
    expect((await request(app).get("/api/v1/kb/domains")).status).toBe(401);
    expect((await request(app).post("/api/v1/kb/search").send({ query: "trees" })).status).toBe(401);

    const adminLogin = await request(app).post("/api/v1/auth/login").send({
      email: adminEmail,
      password: "AdminStrong123"
    });
    const adminToken = adminLogin.body.accessToken as string;

    const candReg = await request(app).post("/api/v1/auth/register").send({
      email: candEmail,
      password: "CandStrong123",
      fullName: "KB Audit Candidate"
    });
    const candToken = candReg.body.accessToken as string;

    // Candidate cannot trigger admin reindex or delete
    expect(
      (
        await request(app)
          .post("/api/v1/kb/reindex")
          .set("authorization", `Bearer ${candToken}`)
          .send({})
      ).status
    ).toBe(403);

    // 2. Reject fabricated/local source URLs & verified AI_GENERATED at HTTP boundary
    const badUrlRes = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dbms",
        title: "Fabricated URL doc",
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Fake Book",
        sourceUrl: "https://fabricated.local/dbms",
        sourceType: "CURATED_SAMPLE",
        content: `Audit-${runId}: B+ tree pages store sorted separator keys.`
      });
    expect(badUrlRes.status).toBe(400);

    const verifiedAiRes = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dbms",
        title: "Falsely verified AI note",
        contentOrigin: "AI_GENERATED",
        sourceType: "AI_SYNTHESIZED",
        verifiedAt: "2026-12-13T00:00:00Z",
        content: `Audit-${runId}: AI note claiming verification.`
      });
    expect(verifiedAiRes.status).toBe(400);

    // 3. Ingest valid SOURCE_BACKED in 'dbms' + valid AI_GENERATED in 'dbms' + SOURCE_BACKED in 'os'
    const dbmsDoc = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dbms",
        title: `DBMS Locking ${runId}`,
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic CSE Sample",
        sourceUrl: "https://example.edu/cse/dbms/locking",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z",
        content: `Audit-${runId}: Two-phase locking and MVCC ensure serializable concurrency in databases.`
      });
    expect(dbmsDoc.status).toBe(201);
    const dbmsDocId = dbmsDoc.body.documentId as string;
    createdDocIds.push(dbmsDocId);

    const osDoc = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "os",
        title: `OS Locking ${runId}`,
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Synthetic CSE Sample",
        sourceUrl: "https://example.edu/cse/os/locking",
        sourceType: "CURATED_SAMPLE",
        verifiedAt: "2026-12-13T00:00:00Z",
        content: `Audit-${runId}: Operating system mutexes and spinlocks protect kernel critical sections.`
      });
    expect(osDoc.status).toBe(201);
    const osDocId = osDoc.body.documentId as string;
    createdDocIds.push(osDocId);

    const aiDoc = await request(app)
      .post("/api/v1/kb/documents/ingest")
      .set("authorization", `Bearer ${adminToken}`)
      .send({
        domainSlug: "dbms",
        title: `AI DBMS Note ${runId}`,
        contentOrigin: "AI_GENERATED",
        sourceType: "AI_SYNTHESIZED",
        content: `Audit-${runId}: AI explanation comparing MVCC snapshots and lock contention.`
      });
    expect(aiDoc.status).toBe(201);
    const aiDocId = aiDoc.body.documentId as string;
    createdDocIds.push(aiDocId);

    // 4. Verified-only search never returns AI_GENERATED; domain filter isolates dbms vs os
    const verifiedDbmsSearch = await request(app)
      .post("/api/v1/kb/search")
      .set("authorization", `Bearer ${candToken}`)
      .send({
        query: `Audit-${runId} locking concurrency`,
        domainSlug: "dbms",
        verifiedOnly: true,
        limit: 10
      });
    expect(verifiedDbmsSearch.status).toBe(200);
    expect(verifiedDbmsSearch.body.hits.every((h: { domainSlug: string }) => h.domainSlug === "dbms")).toBe(
      true
    );
    expect(
      verifiedDbmsSearch.body.hits.every(
        (h: { contentOrigin: string; documentId: string }) =>
          h.contentOrigin === "SOURCE_BACKED" && h.documentId !== aiDocId
      )
    ).toBe(true);

    // 5. Re-index dbmsDoc -> version 2; verify version=1 returns no chunk for dbmsDocId
    const reindex = await request(app)
      .post(`/api/v1/kb/documents/${dbmsDocId}/reindex`)
      .set("authorization", `Bearer ${adminToken}`)
      .send({});
    expect(reindex.status).toBe(200);
    expect(reindex.body.version).toBe(2);

    const v1Search = await request(app)
      .post("/api/v1/kb/search")
      .set("authorization", `Bearer ${candToken}`)
      .send({
        query: `Audit-${runId} Two-phase locking MVCC`,
        domainSlug: "dbms",
        version: 1,
        limit: 10
      });
    expect(
      v1Search.body.hits.some((h: { documentId: string }) => h.documentId === dbmsDocId)
    ).toBe(false);

    // 6. Delete documents and directly verify BOTH Postgres tables and Qdrant collection have 0 records/points
    for (const id of [dbmsDocId, osDocId, aiDocId]) {
      const del = await request(app)
        .delete(`/api/v1/kb/documents/${id}`)
        .set("authorization", `Bearer ${adminToken}`);
      expect(del.status).toBe(204);
    }

    expect(
      await prisma.kbDocument.count({ where: { id: { in: [dbmsDocId, osDocId, aiDocId] } } })
    ).toBe(0);
    expect(
      await prisma.kbChunk.count({ where: { documentId: { in: [dbmsDocId, osDocId, aiDocId] } } })
    ).toBe(0);

    const qdrant = new QdrantClient({
      url: process.env.QDRANT_URL ?? "http://127.0.0.1:6333",
      checkCompatibility: false
    });
    const collection = process.env.KB_QDRANT_COLLECTION ?? "cse_kb_v1_minilm_384";
    const countRes = await qdrant.count(collection, {
      filter: {
        should: [dbmsDocId, osDocId, aiDocId].map((id) => ({
          key: "document_id",
          match: { value: id }
        }))
      },
      exact: true
    });
    expect(countRes.count).toBe(0);
  });
});
