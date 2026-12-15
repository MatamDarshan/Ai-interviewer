import crypto from "node:crypto";
import { INTERNAL_HEADERS } from "@interviewer/shared-contracts";

/**
 * Generates HMAC-SHA256 authentication headers for internal Node.js <-> Python AI calls.
 * Canonical string: "<timestamp>.<nonce>.<method>.<path>.<rawBody>".
 * The nonce makes each signature single-use (replay protection on the AI service).
 */
export function buildInternalAuthHeaders(params: {
  secret: string;
  method: string;
  path: string;
  body: string;
  correlationId: string;
  timestampSec?: number;
  nonce?: string;
}): Record<string, string> {
  const timestamp = String(params.timestampSec ?? Math.floor(Date.now() / 1000));
  const nonce = params.nonce ?? crypto.randomUUID();
  const canonical = `${timestamp}.${nonce}.${params.method.toUpperCase()}.${params.path}.${params.body}`;
  const signature = crypto
    .createHmac("sha256", params.secret)
    .update(canonical, "utf8")
    .digest("hex");

  return {
    [INTERNAL_HEADERS.TIMESTAMP]: timestamp,
    [INTERNAL_HEADERS.NONCE]: nonce,
    [INTERNAL_HEADERS.SIGNATURE]: signature,
    [INTERNAL_HEADERS.CORRELATION_ID]: params.correlationId
  };
}
