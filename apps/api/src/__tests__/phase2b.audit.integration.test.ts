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

function buildValidSyntheticPdfBuffer(text: string): Buffer {
  const safeText = text.replace(/[()\\]/g, "");
  const stream = `BT\n/F1 12 Tf\n50 720 Td\n(${safeText}) Tj\nET\n`;
  const obj1 = "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";
  const obj2 = "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n";
  const obj3 =
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n";
  const obj4 = `4 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}endstream\nendobj\n`;
  const obj5 =
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n";

  const header = "%PDF-1.4\n";
  const offsets: number[] = [];
  let body = header;
  for (const obj of [obj1, obj2, obj3, obj4, obj5]) {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, "latin1");
  let xref = "xref\n0 6\n0000000000 65535 f \n";
  for (const off of offsets) {
    xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, "latin1");
}

function buildValidSyntheticDocxBuffer(text: string): Buffer {
  const zip = new AdmZip();
  zip.addFile(
    "[Content_Types].xml",
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        "</Types>"
    )
  );
  zip.addFile(
    "_rels/.rels",
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        "</Relationships>"
    )
  );
  zip.addFile(
    "word/document.xml",
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        `<w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
    )
  );
  return zip.toBuffer();
}

describe("Phase 2B security & failure-mode audit (ClamAV fail-closed, limits, failed analysis)", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const candEmail = `audit-${runId}@example.com`;
  const tempDirs: string[] = [];

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: candEmail } });
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    await closeRedisClient();
    await prisma.$disconnect();
  });

  it("fails closed when ClamAV is unavailable, enforces file-size limit, and leaves zero fabricated data on analysis failure", async () => {
    const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "phase2b-audit-"));
    tempDirs.push(storageDir);
    const encKey =
      process.env.FILE_ENCRYPTION_KEY ??
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const storage = new LocalEncryptedResumeStorage(storageDir, encKey);

    // 1. Register candidate
    const liveScanner = new ClamAvScanner(
      process.env.CLAMAV_HOST ?? "127.0.0.1",
      Number(process.env.CLAMAV_PORT ?? "3310"),
      true,
      15000
    );

    const failingAnalysisApp = createApp({
      disableHttpLogging: true,
      disableRateLimit: true,
      resumeDeps: {
        storage,
        scanner: liveScanner,
        analyzeFn: async () => {
          throw new Error("GEMINI_API_KEY is not configured");
        }
      }
    });

    const reg = await request(failingAnalysisApp).post("/api/v1/auth/register").send({
      email: candEmail,
      password: "AuditPassword123",
      fullName: "Alex Mercer Synthetic"
    });
    expect(reg.status).toBe(201);
    const token = reg.body.accessToken as string;
    const candidateId = reg.body.candidateProfile.id as string;

    // 2. Upload synthetic PDF & DOCX when analysis fails -> scan CLEAN, parse FAILED, zero fabricated data
    const pdfBuf = buildValidSyntheticPdfBuffer(
      "Alex Mercer Synthetic - BS CS - Python TypeScript Go - Northwind Cloud Systems"
    );
    const pdfRes = await request(failingAnalysisApp)
      .post("/api/v1/resumes")
      .set("authorization", `Bearer ${token}`)
      .attach("file", pdfBuf, { filename: "synthetic_cv.pdf", contentType: "application/pdf" });
    expect(pdfRes.status).toBe(201);
    expect(pdfRes.body.scanStatus).toBe("CLEAN");
    expect(pdfRes.body.parseStatus).toBe("FAILED");
    expect(pdfRes.body.parseError).toContain("GEMINI_API_KEY");
    expect(pdfRes.body.analysis).toBeNull();
    expect(pdfRes.body.claims).toEqual([]);

    const docxBuf = buildValidSyntheticDocxBuffer(
      "Alex Mercer Synthetic - Experience at Northwind Cloud Systems - Telemetry Pipeline"
    );
    const docxRes = await request(failingAnalysisApp)
      .post("/api/v1/resumes")
      .set("authorization", `Bearer ${token}`)
      .attach("file", docxBuf, {
        filename: "synthetic_cv.docx",
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      });
    expect(docxRes.status).toBe(201);
    expect(docxRes.body.scanStatus).toBe("CLEAN");
    expect(docxRes.body.parseStatus).toBe("FAILED");
    expect(docxRes.body.analysis).toBeNull();
    expect(docxRes.body.claims).toEqual([]);

    // Verify PostgreSQL has zero ResumeAnalysis / ResumeClaim rows and null extracted_profile
    const resumeIds = [pdfRes.body.id as string, docxRes.body.id as string];
    const [analysisCount, claimCount, dbRows] = await Promise.all([
      prisma.resumeAnalysis.count({ where: { resumeId: { in: resumeIds } } }),
      prisma.resumeClaim.count({ where: { resumeId: { in: resumeIds } } }),
      prisma.resume.findMany({ where: { id: { in: resumeIds } } })
    ]);
    expect(analysisCount).toBe(0);
    expect(claimCount).toBe(0);
    expect(dbRows.every((r) => r.extractedProfile === null && r.extractedText === null)).toBe(true);

    // Verify encrypted file on disk does NOT contain plaintext
    for (const r of dbRows) {
      const rawDisk = await fs.readFile(path.join(storageDir, r.storageKey));
      expect(rawDisk.toString("utf8")).not.toContain("Northwind Cloud Systems");
    }

    // 3. Verify expired resume cannot be accessed via GET /resumes/:id
    await prisma.resume.update({
      where: { id: resumeIds[0] },
      data: { expiresAt: new Date(Date.now() - 10_000) }
    });
    const expiredGet = await request(failingAnalysisApp)
      .get(`/api/v1/resumes/${resumeIds[0]}`)
      .set("authorization", `Bearer ${token}`);
    expect(expiredGet.status).toBe(404);

    // 4. Verify oversized file rejected with 400 FILE_TOO_LARGE
    const maxBytes = Number(process.env.MAX_RESUME_SIZE_BYTES ?? String(10 * 1024 * 1024));
    const oversized = Buffer.alloc(maxBytes + 1024, 0x41);
    const bigRes = await request(failingAnalysisApp)
      .post("/api/v1/resumes")
      .set("authorization", `Bearer ${token}`)
      .attach("file", oversized, { filename: "huge.pdf", contentType: "application/pdf" });
    expect(bigRes.status).toBe(400);
    expect(bigRes.body.error.code).toBe("FILE_TOO_LARGE");

    // 5. Verify ClamAV unavailability fails closed (503) and does NOT bypass scanning
    const downScanner = new ClamAvScanner("127.0.0.1", 59999, true, 1000);
    const downClamApp = createApp({
      disableHttpLogging: true,
      disableRateLimit: true,
      resumeDeps: { storage, scanner: downScanner }
    });

    const beforeCount = await prisma.resume.count({ where: { candidateId } });
    const downRes = await request(downClamApp)
      .post("/api/v1/resumes")
      .set("authorization", `Bearer ${token}`)
      .attach("file", pdfBuf, { filename: "blocked_when_clam_down.pdf", contentType: "application/pdf" });
    expect(downRes.status).toBe(503);
    expect(downRes.body.error.code).toBe("MALWARE_SCANNER_UNAVAILABLE");
    expect(await prisma.resume.count({ where: { candidateId } })).toBe(beforeCount);

    const scanFailAudit = await prisma.auditLog.findFirst({
      where: { actorUserId: reg.body.user.id, action: "RESUME_SCAN_FAILED" }
    });
    expect(scanFailAudit).not.toBeNull();
  });
});
