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
        "req.headers['x-internal-signature']",
        "*.password",
        "*.passwordHash",
        "*.token"
      ],
      censor: "[REDACTED]"
    },
    timestamp: pino.stdTimeFunctions.isoTime
  });
}

export const logger = createLogger();
