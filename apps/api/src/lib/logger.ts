import pino from "pino";
import { getEnv } from "../config/env.js";

export function createLogger() {
  const env = getEnv();
  return pino({
    name: "interviewer-api",
    level: env.LOG_LEVEL,
    base: {
      service: "api",
      env: env.NODE_ENV
    },
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "req.headers['x-internal-signature']",
        "req.headers['x-internal-nonce']",
        "res.headers['set-cookie']",
        "*.password",
        "*.passwordHash",
        "*.passwordConfirmation",
        "*.token",
        "*.accessToken",
        "*.refreshToken",
        "*.apiKey",
        "*.secret",
        "*.authorization"
      ],
      censor: "[REDACTED]"
    },
    timestamp: pino.stdTimeFunctions.isoTime
  });
}

export const logger = createLogger();
