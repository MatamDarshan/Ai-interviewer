import net from "node:net";
import { getEnv } from "../../config/env.js";
import { logger } from "../../lib/logger.js";

export interface MalwareScanResult {
  status: "CLEAN" | "INFECTED" | "ERROR";
  signature?: string;
  detail?: string;
}

export interface MalwareScanner {
  scanBuffer(buffer: Buffer): Promise<MalwareScanResult>;
}

const CHUNK_SIZE = 64 * 1024;

export class ClamAvScanner implements MalwareScanner {
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly enabled: boolean,
    private readonly timeoutMs = 15000
  ) {}

  async scanBuffer(buffer: Buffer): Promise<MalwareScanResult> {
    if (!this.enabled) {
      logger.warn("ClamAV scanning disabled via CLAMAV_ENABLED=false");
      return { status: "CLEAN", detail: "ClamAV disabled by configuration" };
    }

    return new Promise((resolve) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      const chunks: Buffer[] = [];
      let settled = false;

      const finish = (result: MalwareScanResult) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(result);
      };

      socket.setTimeout(this.timeoutMs);

      socket.on("timeout", () => {
        finish({ status: "ERROR", detail: "ClamAV scan timed out" });
      });

      socket.on("error", (err) => {
        finish({ status: "ERROR", detail: `ClamAV connection error: ${err.message}` });
      });

      socket.on("data", (data) => {
        chunks.push(data);
      });

      socket.on("end", () => {
        const reply = Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim();
        if (reply === "stream: OK") {
          finish({ status: "CLEAN" });
          return;
        }
        const foundMatch = reply.match(/^stream:\s*(.+)\s+FOUND$/);
        if (foundMatch?.[1]) {
          finish({
            status: "INFECTED",
            signature: foundMatch[1].trim(),
            detail: reply
          });
          return;
        }
        finish({
          status: "ERROR",
          detail: reply || "Empty response from ClamAV"
        });
      });

      socket.on("connect", () => {
        socket.write("zINSTREAM\0");
        for (let offset = 0; offset < buffer.length; offset += CHUNK_SIZE) {
          const slice = buffer.subarray(offset, offset + CHUNK_SIZE);
          const header = Buffer.allocUnsafe(4);
          header.writeUInt32BE(slice.length, 0);
          socket.write(header);
          socket.write(slice);
        }
        const endFrame = Buffer.alloc(4, 0);
        socket.end(endFrame);
      });
    });
  }
}

export function createDefaultMalwareScanner(): MalwareScanner {
  const env = getEnv();
  return new ClamAvScanner(env.CLAMAV_HOST, env.CLAMAV_PORT, env.CLAMAV_ENABLED);
}
