import crypto from "node:crypto";
import { INTERNAL_HEADERS } from "@interviewer/shared-contracts";

/**
 * Generates HMAC-SHA256 authentication headers for internal Node.js <-> Python AI calls.
 * Canonical string: "<timestamp>.<method>.<path>.<rawBody>"
 */
export function buildInternalAuthHeaders(params: {
  secret: string;
  method: string;
  path: string;
  body: string;
  correlationId: string;
  timestampSec?: number;
}): Record<string, string> {
  const timestamp = String(params.timestampSec ?? Math.floor(Date.now() / 1000));
  const canonical = `${timestamp}.${params.method.toUpperCase()}.${params.path}.${params.body}`;
  const signature = crypto
    .createHmac("sha256", params.secret)
    .update(canonical, "utf8")
    .digest("hex");

  return {
    [INTERNAL_HEADERS.TIMESTAMP]: timestamp,
    [INTERNAL_HEADERS.SIGNATURE]: signature,
    [INTERNAL_HEADERS.CORRELATION_ID]: params.correlationId
  };
}
