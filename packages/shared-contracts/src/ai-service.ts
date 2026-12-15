import { z } from "zod";

export const INTERNAL_HEADERS = {
  SIGNATURE: "x-internal-signature",
  TIMESTAMP: "x-internal-timestamp",
  NONCE: "x-internal-nonce",
  CORRELATION_ID: "x-correlation-id"
} as const;

export const InternalEchoRequestSchema = z.object({
  requestId: z.string().uuid(),
  message: z.string().min(1).max(500)
});
export type InternalEchoRequest = z.infer<typeof InternalEchoRequestSchema>;

export const InternalEchoResponseSchema = z.object({
  requestId: z.string().uuid(),
  service: z.literal("ai-service"),
  echo: z.string(),
  authenticated: z.boolean(),
  timestamp: z.string().datetime({ offset: true })
});
export type InternalEchoResponse = z.infer<typeof InternalEchoResponseSchema>;
