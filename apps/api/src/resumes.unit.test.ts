import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { afterAll, describe, expect, it } from "vitest";
import { ClamAvScanner } from "./modules/resumes/clamavScanner.js";
import { validateResumeFile } from "./modules/resumes/fileValidator.js";
import {
  decryptBuffer,
  encryptBuffer,
  LocalEncryptedResumeStorage
} from "./modules/resumes/resumeStorage.js";

function makeMinimalDocx(opts: { includeMacro?: boolean; omitDocumentXml?: boolean } = {}): Buffer {
  const zip = new AdmZip();
  zip.addFile(
    "[Content_Types].xml",
    Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>')
  );
  if (!opts.omitDocumentXml) {
    zip.addFile(
      "word/document.xml",
      Buffer.from('<?xml version="1.0" encoding="UTF-8"?><w:document><w:body><w:p><w:r><w:t>Resume Text</w:t></w:r></w:p></w:body></w:document>')
    );
  }
  if (opts.includeMacro) {
    zip.addFile("word/vbaProject.bin", Buffer.from("FAKE_MACRO_BINARY"));
  }
  return zip.toBuffer();
}

describe("Phase 2B file validation, storage encryption, and ClamAV protocol", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("accepts a PDF with a local opening destination and a clickable project link", async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage();
    const link = pdf.context.register(pdf.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [0, 0, 100, 20],
      A: { S: "URI", URI: PDFString.of("https://github.com/example/project") }
    }));
    page.node.set(PDFName.of("Annots"), pdf.context.obj([link]));
    pdf.catalog.set(PDFName.of("OpenAction"), pdf.context.register(pdf.context.obj({
      S: "GoTo",
      D: [page.ref, PDFName.of("Fit")]
    })));
    const validate = async () => validateResumeFile({
      filename: "resume.pdf",
      declaredMime: "application/pdf",
      buffer: Buffer.from(await pdf.save({ useObjectStreams: false })),
      maxSizeBytes: 1024 * 1024
    });
    await expect(validate()).resolves.toMatchObject({ valid: true, suspicious: false });

    pdf.catalog.set(PDFName.of("OpenAction"), pdf.context.obj({
      S: "URI",
      URI: PDFString.of("https://example.com")
    }));
    await expect(validate()).resolves.toMatchObject({ valid: false, suspicious: true });
  });

  it("validates clean PDF and DOCX files and rejects invalid or suspicious files", async () => {
    const cleanPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");
    const pdfRes = await validateResumeFile({
      filename: "resume.pdf",
      declaredMime: "application/pdf",
      buffer: cleanPdf,
      maxSizeBytes: 1024 * 1024
    });
    expect(pdfRes.valid).toBe(true);
    expect(pdfRes.detectedMime).toBe("application/pdf");

    const jsPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /OpenAction << /S /JavaScript >> >>\n%%EOF");
    const jsRes = await validateResumeFile({
      filename: "evil.pdf",
      declaredMime: "application/pdf",
      buffer: jsPdf,
      maxSizeBytes: 1024 * 1024
    });
    expect(jsRes.valid).toBe(false);
    expect(jsRes.suspicious).toBe(true);

    const spoofedPdf = Buffer.from("MZ\x90\x00ThisIsAnExecutable");
    const spoofRes = await validateResumeFile({
      filename: "fake.pdf",
      declaredMime: "application/pdf",
      buffer: spoofedPdf,
      maxSizeBytes: 1024 * 1024
    });
    expect(spoofRes.valid).toBe(false);
    expect(spoofRes.suspicious).toBe(true);

    const cleanDocx = makeMinimalDocx();
    const docxRes = await validateResumeFile({
      filename: "cv.docx",
      declaredMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: cleanDocx,
      maxSizeBytes: 1024 * 1024
    });
    expect(docxRes.valid).toBe(true);

    const macroDocx = makeMinimalDocx({ includeMacro: true });
    const macroRes = await validateResumeFile({
      filename: "macro.docx",
      declaredMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: macroDocx,
      maxSizeBytes: 1024 * 1024
    });
    expect(macroRes.valid).toBe(false);
    expect(macroRes.suspicious).toBe(true);

    const badExt = await validateResumeFile({
      filename: "script.sh",
      declaredMime: "text/plain",
      buffer: Buffer.from("echo hi"),
      maxSizeBytes: 1024 * 1024
    });
    expect(badExt.valid).toBe(false);
    expect(badExt.suspicious).toBe(false);
  });

  it("encrypts and isolates stored resumes and quarantined files with AES-256-GCM", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "resume-store-"));
    tempDirs.push(dir);
    const key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const storage = new LocalEncryptedResumeStorage(dir, key);

    const raw = Buffer.from("%PDF-1.4\nSecret Candidate Resume Content");
    const enc = encryptBuffer(raw, key);
    expect(enc.toString("utf8")).not.toContain("Secret Candidate Resume Content");
    expect(decryptBuffer(enc, key).equals(raw)).toBe(true);

    const keyPath = await storage.saveCleanResume("cand-1", "res-1", raw);
    const decrypted = await storage.readCleanResume(keyPath);
    expect(decrypted.equals(raw)).toBe(true);

    const qKey = await storage.quarantineSuspiciousFile("cand-1", "res-2", Buffer.from("EICAR"));
    expect(qKey.startsWith("quarantine/")).toBe(true);

    await expect(storage.readCleanResume("../outside.txt")).rejects.toThrow(/traversal/i);
    await storage.deleteStoredFile(keyPath);
  });

  it("speaks ClamAV INSTREAM protocol and detects CLEAN and INFECTED responses", async () => {
    let replyText = "stream: OK\0";
    const server = net.createServer((socket) => {
      const received: Buffer[] = [];
      socket.on("data", (d) => received.push(d));
      socket.on("end", () => {
        socket.end(replyText);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as net.AddressInfo;

    try {
      const scanner = new ClamAvScanner("127.0.0.1", addr.port, true, 3000);
      const clean = await scanner.scanBuffer(Buffer.from("safe resume bytes"));
      expect(clean.status).toBe("CLEAN");

      replyText = "stream: Win.Test.EICAR_HDB-1 FOUND\0";
      const infected = await scanner.scanBuffer(Buffer.from("eicar bytes"));
      expect(infected.status).toBe("INFECTED");
      expect(infected.signature).toBe("Win.Test.EICAR_HDB-1");
    } finally {
      server.close();
    }
  });
});
