import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getEnv } from "../../config/env.js";

function deriveAesKey(rawKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, "hex");
  }
  return crypto.createHash("sha256").update(rawKey, "utf8").digest();
}

export function encryptBuffer(plaintext: Buffer, encryptionKey: string): Buffer {
  const key = deriveAesKey(encryptionKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]);
}

export function decryptBuffer(payload: Buffer, encryptionKey: string): Buffer {
  if (payload.length < 28) {
    throw new Error("Encrypted payload is corrupted");
  }
  const key = deriveAesKey(encryptionKey);
  const iv = payload.subarray(0, 12);
  const authTag = payload.subarray(12, 28);
  const ciphertext = payload.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export interface ResumeStorage {
  saveCleanResume(candidateId: string, resumeId: string, plaintext: Buffer): Promise<string>;
  readCleanResume(storageKey: string): Promise<Buffer>;
  quarantineSuspiciousFile(candidateId: string, resumeId: string, rawBytes: Buffer): Promise<string>;
  deleteStoredFile(storageKey: string): Promise<void>;
}

export class LocalEncryptedResumeStorage implements ResumeStorage {
  private readonly baseDir: string;

  constructor(
    baseDir: string,
    private readonly encryptionKey: string
  ) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafePath(relativeKey: string): string {
    const resolved = path.resolve(this.baseDir, relativeKey);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error("Unsafe storage key path traversal attempt");
    }
    return resolved;
  }

  async saveCleanResume(
    candidateId: string,
    resumeId: string,
    plaintext: Buffer
  ): Promise<string> {
    const storageKey = path.posix.join("resumes", candidateId, `${resumeId}.enc`);
    const targetPath = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    const encrypted = encryptBuffer(plaintext, this.encryptionKey);
    await fs.writeFile(targetPath, encrypted, { mode: 0o600 });
    return storageKey;
  }

  async readCleanResume(storageKey: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(storageKey);
    const encrypted = await fs.readFile(targetPath);
    return decryptBuffer(encrypted, this.encryptionKey);
  }

  async quarantineSuspiciousFile(
    candidateId: string,
    resumeId: string,
    rawBytes: Buffer
  ): Promise<string> {
    const quarantineKey = path.posix.join("quarantine", candidateId, `${resumeId}.quarantine.enc`);
    const targetPath = this.resolveSafePath(quarantineKey);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    const encrypted = encryptBuffer(rawBytes, this.encryptionKey);
    await fs.writeFile(targetPath, encrypted, { mode: 0o600 });
    return quarantineKey;
  }

  async deleteStoredFile(storageKey: string): Promise<void> {
    const targetPath = this.resolveSafePath(storageKey);
    try {
      await fs.unlink(targetPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
  }
}

export function createDefaultResumeStorage(): ResumeStorage {
  const env = getEnv();
  return new LocalEncryptedResumeStorage(env.STORAGE_LOCAL_DIR, env.FILE_ENCRYPTION_KEY);
}
