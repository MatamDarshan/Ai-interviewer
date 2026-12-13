import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";
import dotenv from "dotenv";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { closeRedisClient } from "../lib/redis.js";
import { ClamAvScanner } from "../modules/resumes/clamavScanner.js";
import { LocalEncryptedResumeStorage } from "../modules/resumes/resumeStorage.js";

describe("Phase 2B live integration tests (Postgres + ClamAV + Encrypted Storage)", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const candAEmail = `res-a-${runId}@example.com`;
  const candBEmail = `res-b-${runId}@example.com`;
  const tempDirs: string[] = [];

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { in: [candAEmail, candBEmail] } }
    });
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    await closeRedisClient();
    await prisma.$disconnect();
  });

  it("uploads, scans with live ClamAV, quarantines EICAR/JS-PDF, encrypts clean files, enforces ownership, replaces, purges expired, and deletes", async () => {
    const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "phase2b-int-"));
    tempDirs.push(storageDir);

    const encKey =
      process.env.FILE_ENCRYPTION_KEY ??
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const storage = new LocalEncryptedResumeStorage(storageDir, encKey);
    const clamavHost = process.env.CLAMAV_HOST ?? "127.0.0.1";
    const clamavPort = Number(process.env.CLAMAV_PORT ?? "3310");
    const scanner = new ClamAvScanner(clamavHost, clamavPort, true, 15000);

    const app = createApp({
      disableHttpLogging: true,
      disableRateLimit: true,
      resumeDeps: {
        storage,
        scanner,
        analyzeFn: async ({ resumeId }) => ({
          requestId: crypto.randomUUID(),
          resumeId,
          extractedText: "Built distributed KV store in Go and Raft.",
          injectionFlags: [],
          summary: "Systems engineer with Go and Raft experience.",
          explicitData: {
            education: [],
            skills: [
              {
                label: "Distributed Systems",
                detail: null,
                evidenceExcerpt: "distributed KV store",
                evidenceVerified: true,
                confidence: 0.94
              }
            ],
            programmingLanguages: [
              {
                label: "Go",
                detail: null,
                evidenceExcerpt: "in Go and Raft",
                evidenceVerified: true,
                confidence: 0.98
              }
            ],
            experience: [],
            projects: [],
            technologies: [],
            certifications: [],
            achievements: []
          },
          inferredInsights: [
            {
              concept: "Consensus & Leader Election",
              category: "Distributed Systems",
              rationale: "Raft implies leader election and log replication.",
              evidenceExcerpt: "in Go and Raft",
              evidenceVerified: true,
              confidence: 0.8
            }
          ],
          claims: [
            {
              claimType: "PROJECT",
              sourceType: "EXPLICITLY_STATED",
              statement: "Built distributed KV store in Go and Raft",
              evidenceExcerpt: "Built distributed KV store in Go and Raft.",
              evidenceVerified: true,
              confidenceScore: 0.96,
              technicalConcepts: ["Raft", "Consensus"],
              verificationPriority: "HIGH",
              probingAngles: ["How did you handle split-brain and log compaction?"]
            }
          ],
          providerUsed: "gemini",
          modelUsed: "gemini-4-hydrogen",
          promptVersion: "resume-v1"
        })
      }
    });

    // Register two candidates
    const regA = await request(app).post("/api/v1/auth/register").send({
      email: candAEmail,
      password: "PasswordA123",
      fullName: "Candidate A"
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.accessToken as string;

    const regB = await request(app).post("/api/v1/auth/register").send({
      email: candBEmail,
      password: "PasswordB123",
      fullName: "Candidate B"
    });
    expect(regB.status).toBe(201);
    const tokenB = regB.body.accessToken as string;

    // 1. Upload valid PDF -> ClamAV CLEAN -> encrypted -> analyzed & stored in PG
    const validPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\nBuilt distributed KV store in Go.\n%%EOF");
    const upRes = await request(app)
      .post("/api/v1/resumes")
      .set("authorization", `Bearer ${tokenA}`)
      .attach("file", validPdf, { filename: "resume_v1.pdf", contentType: "application/pdf" });
    expect(upRes.status).toBe(201);
    expect(upRes.body.scanStatus).toBe("CLEAN");
    expect(upRes.body.parseStatus).toBe("COMPLETED");
    expect(upRes.body.claims).toHaveLength(1);
    expect(upRes.body.claims[0].sourceType).toBe("EXPLICITLY_STATED");
    const resumeId1 = upRes.body.id as string;

    // 2. Ownership isolation: Candidate B cannot read or delete Candidate A's resume
    const forbiddenGet = await request(app)
      .get(`/api/v1/resumes/${resumeId1}`)
      .set("authorization", `Bearer ${tokenB}`);
    expect(forbiddenGet.status).toBe(403);

    const forbiddenDel = await request(app)
      .delete(`/api/v1/resumes/${resumeId1}`)
      .set("authorization", `Bearer ${tokenB}`);
    expect(forbiddenDel.status).toBe(403);

    // 3. Download returns exact decrypted original bytes
    const dlRes = await request(app)
      .get(`/api/v1/resumes/${resumeId1}/download`)
      .set("authorization", `Bearer ${tokenA}`);
    expect(dlRes.status).toBe(200);
    expect(Buffer.from(dlRes.body).equals(validPdf)).toBe(true);

    // 4. Upload DOCX containing EICAR test signature -> passes DOCX structure check, caught by live ClamAV & quarantined
    const eicar =
      "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
    const infectedZip = new AdmZip();
    infectedZip.addFile(
      "[Content_Types].xml",
      Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>')
    );
    infectedZip.addFile("word/document.xml", Buffer.from(eicar));
    const malRes = await request(app)
      .post("/api/v1/resumes")
      .set("authorization", `Bearer ${tokenA}`)
      .attach("file", infectedZip.toBuffer(), {
        filename: "eicar.docx",
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      });
    expect(malRes.status).toBe(422);
    expect(malRes.body.error.code).toBe("MALWARE_DETECTED");

    // 5. Upload PDF with embedded JavaScript -> suspicious file quarantined
    const jsPdf = Buffer.from("%PDF-1.4\n<< /OpenAction << /S /JavaScript >> >>\n%%EOF");
    const jsRes = await request(app)
      .post("/api/v1/resumes")
      .set("authorization", `Bearer ${tokenA}`)
      .attach("file", jsPdf, { filename: "active_js.pdf", contentType: "application/pdf" });
    expect(jsRes.status).toBe(422);
    expect(jsRes.body.error.code).toBe("SUSPICIOUS_FILE_QUARANTINED");

    // 6. Replace resume 1 with resume 2
    const upRes2 = await request(app)
      .post(`/api/v1/resumes/${resumeId1}/replace`)
      .set("authorization", `Bearer ${tokenA}`)
      .attach("file", validPdf, { filename: "resume_v2.pdf", contentType: "application/pdf" });
    expect(upRes2.status).toBe(201);
    const resumeId2 = upRes2.body.id as string;

    const oldRow = await prisma.resume.findUnique({ where: { id: resumeId1 } });
    expect(oldRow?.isActive).toBe(false);
    expect(oldRow?.replacedByResumeId).toBe(resumeId2);

    // 7. Retention purge removes expired resume + encrypted file
    await prisma.resume.update({
      where: { id: resumeId1 },
      data: { expiresAt: new Date(Date.now() - 60_000) }
    });
    const { createResumeService } = await import("../modules/resumes/resumes.service.js");
    const svc = createResumeService({ storage, scanner });
    const purgeOut = await svc.purgeExpiredResumes();
    expect(purgeOut.purgedCount).toBeGreaterThanOrEqual(1);
    expect(await prisma.resume.findUnique({ where: { id: resumeId1 } })).toBeNull();

    // 8. Candidate A deletes resume 2
    const delRes = await request(app)
      .delete(`/api/v1/resumes/${resumeId2}`)
      .set("authorization", `Bearer ${tokenA}`);
    expect(delRes.status).toBe(204);
    expect(await prisma.resume.findUnique({ where: { id: resumeId2 } })).toBeNull();
  });
});
