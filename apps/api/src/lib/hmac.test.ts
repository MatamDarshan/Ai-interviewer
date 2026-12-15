import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { INTERNAL_HEADERS } from "@interviewer/shared-contracts";
import { buildInternalAuthHeaders } from "./hmac.js";

describe("buildInternalAuthHeaders", () => {
  it("computes deterministic HMAC-SHA256 signatures", () => {
    const secret = "test-secret-key-at-least-16-chars";
    const body = JSON.stringify({ requestId: "11111111-1111-4111-8111-111111111111", message: "hi" });
    const headers = buildInternalAuthHeaders({
      secret,
      method: "post",
      path: "/internal/v1/echo",
      body,
      correlationId: "corr-123",
      timestampSec: 1700000000,
      nonce: "nonce-123"
    });

    const expected = crypto
      .createHmac("sha256", secret)
      .update(`1700000000.nonce-123.POST./internal/v1/echo.${body}`, "utf8")
      .digest("hex");

    expect(headers[INTERNAL_HEADERS.SIGNATURE]).toBe(expected);
    expect(headers[INTERNAL_HEADERS.TIMESTAMP]).toBe("1700000000");
    expect(headers[INTERNAL_HEADERS.NONCE]).toBe("nonce-123");
    expect(headers[INTERNAL_HEADERS.CORRELATION_ID]).toBe("corr-123");
  });

  it("generates a unique nonce per call when none is supplied", () => {
    const first = buildInternalAuthHeaders({
      secret: "test-secret-key-at-least-16-chars",
      method: "POST",
      path: "/internal/v1/echo",
      body: "{}",
      correlationId: "corr-1"
    });
    const second = buildInternalAuthHeaders({
      secret: "test-secret-key-at-least-16-chars",
      method: "POST",
      path: "/internal/v1/echo",
      body: "{}",
      correlationId: "corr-1"
    });
    expect(first[INTERNAL_HEADERS.NONCE]).toBeTruthy();
    expect(first[INTERNAL_HEADERS.NONCE]).not.toBe(second[INTERNAL_HEADERS.NONCE]);
  });
});
