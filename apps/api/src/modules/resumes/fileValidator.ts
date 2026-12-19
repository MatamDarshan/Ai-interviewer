import AdmZip from "adm-zip";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef } from "pdf-lib";

export type AllowedResumeMime =
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export interface FileValidationResult {
  valid: boolean;
  suspicious: boolean;
  detectedMime?: AllowedResumeMime;
  reason?: string;
}

const MAX_DOCX_ENTRIES = 1000;
const MAX_DOCX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const DANGEROUS_PDF_TOKENS = [
  /\/JavaScript\b/i,
  /\/JS\b/i,
  /\/Launch\b/i,
  /\/AA\b/,
  /\/RichMedia\b/i,
  /\/XFA\b/i
];
const PDF_OPEN_ACTION = /\/OpenAction\b/i;
const OPEN_ACTION = PDFName.of("OpenAction");
const ACTION_TYPE = PDFName.of("S");
const ACTION_DESTINATION = PDFName.of("D");
const TYPE = PDFName.of("Type");

async function isLocalPageOpenAction(buffer: Buffer): Promise<boolean> {
  try {
    const pdf = await PDFDocument.load(buffer, { throwOnInvalidObject: true, updateMetadata: false });
    const action = pdf.catalog.lookupMaybe(OPEN_ACTION, PDFDict);
    if (!action || action.get(ACTION_TYPE) !== PDFName.of("GoTo")) return false;
    if (action.keys().some((key) => key !== ACTION_TYPE && key !== ACTION_DESTINATION && key !== TYPE)) return false;
    if (action.has(TYPE) && action.get(TYPE) !== PDFName.of("Action")) return false;

    const destination = action.lookupMaybe(ACTION_DESTINATION, PDFArray);
    if (!destination || destination.size() !== 2 || destination.get(1) !== PDFName.of("Fit")) return false;
    const page = destination.get(0);
    return page instanceof PDFRef && pdf.getPages().some(({ ref }) => ref === page);
  } catch {
    return false;
  }
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 200) || "resume";
}

export function normalizeOriginalFilename(name: string): string {
  return sanitizeFilename(name);
}

export async function validateResumeFile(params: {
  filename: string;
  declaredMime: string;
  buffer: Buffer;
  maxSizeBytes: number;
}): Promise<FileValidationResult> {
  const { filename, declaredMime, buffer, maxSizeBytes } = params;

  if (!buffer || buffer.length === 0) {
    return { valid: false, suspicious: false, reason: "Uploaded file is empty" };
  }
  if (buffer.length > maxSizeBytes) {
    return {
      valid: false,
      suspicious: false,
      reason: `File exceeds maximum allowed size of ${maxSizeBytes} bytes`
    };
  }

  const lowerName = filename.toLowerCase();
  const isPdfExt = lowerName.endsWith(".pdf");
  const isDocxExt = lowerName.endsWith(".docx");

  if (!isPdfExt && !isDocxExt) {
    return {
      valid: false,
      suspicious: false,
      reason: "Only .pdf and .docx files are permitted"
    };
  }

  if (isPdfExt) {
    if (
      declaredMime !== "application/pdf" &&
      declaredMime !== "application/octet-stream"
    ) {
      return {
        valid: false,
        suspicious: false,
        reason: `MIME type ${declaredMime} does not match .pdf extension`
      };
    }

    const head = buffer.subarray(0, 1024).toString("latin1");
    if (!head.includes("%PDF-")) {
      return {
        valid: false,
        suspicious: true,
        reason: "File header does not match valid PDF signature (%PDF-)"
      };
    }

    const fullLatin = buffer.toString("latin1");
    for (const pattern of DANGEROUS_PDF_TOKENS) {
      if (pattern.test(fullLatin)) {
        return {
          valid: false,
          suspicious: true,
          reason: `PDF contains disallowed active content construct (${pattern.source})`
        };
      }
    }
    const openActions = fullLatin.match(new RegExp(PDF_OPEN_ACTION.source, "gi"));
    if (openActions && (openActions.length !== 1 || !await isLocalPageOpenAction(buffer))) {
      return {
        valid: false,
        suspicious: true,
        reason: "PDF contains a disallowed automatic opening action"
      };
    }

    return {
      valid: true,
      suspicious: false,
      detectedMime: "application/pdf"
    };
  }

  // DOCX validation
  const validDocxMime =
    declaredMime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    declaredMime === "application/zip" ||
    declaredMime === "application/octet-stream";

  if (!validDocxMime) {
    return {
      valid: false,
      suspicious: false,
      reason: `MIME type ${declaredMime} does not match .docx extension`
    };
  }

  if (
    buffer.length < 4 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    return {
      valid: false,
      suspicious: true,
      reason: "File header does not match valid DOCX/ZIP signature"
    };
  }

  try {
    const zip = new AdmZip(buffer);
    const entries = zip.getEntries();
    if (entries.length > MAX_DOCX_ENTRIES) {
      return {
        valid: false,
        suspicious: true,
        reason: "DOCX archive exceeds maximum entry count"
      };
    }

    let totalUncompressed = 0;
    let hasContentTypes = false;
    let hasDocumentXml = false;

    for (const entry of entries) {
      totalUncompressed += entry.header.size;
      if (totalUncompressed > MAX_DOCX_UNCOMPRESSED_BYTES) {
        return {
          valid: false,
          suspicious: true,
          reason: "DOCX archive exceeds safe decompressed size limit (potential zip bomb)"
        };
      }

      const entryName = entry.entryName.toLowerCase();
      if (entryName.includes("..")) {
        return {
          valid: false,
          suspicious: true,
          reason: "DOCX archive contains unsafe path traversal entry"
        };
      }
      if (entryName.endsWith("vbaproject.bin") || entryName.includes("macros/")) {
        return {
          valid: false,
          suspicious: true,
          reason: "DOCX archive contains embedded VBA macros"
        };
      }
      if (entryName === "[content_types].xml") {
        hasContentTypes = true;
      }
      if (entryName === "word/document.xml") {
        hasDocumentXml = true;
      }
    }

    if (!hasContentTypes || !hasDocumentXml) {
      return {
        valid: false,
        suspicious: false,
        reason: "ZIP archive is not a valid DOCX document (missing word/document.xml)"
      };
    }

    return {
      valid: true,
      suspicious: false,
      detectedMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    };
  } catch {
    return {
      valid: false,
      suspicious: true,
      reason: "Corrupted or unreadable DOCX archive"
    };
  }
}
