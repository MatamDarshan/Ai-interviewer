import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, "../../../../.env");
dotenv.config({ path: rootEnvPath });

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  QDRANT_URL: z.string().url("QDRANT_URL must be a valid URL"),
  QDRANT_API_KEY: z.string().optional().default(""),
  AI_SERVICE_URL: z.string().url("AI_SERVICE_URL must be a valid URL"),
  CODE_RUNNER_URL: z.string().url().or(z.literal("")).default(""),
  CODE_RUNNER_TOKEN: z.string().default(""),
  INTERNAL_SERVICE_HMAC_SECRET: z
    .string()
    .min(16, "INTERNAL_SERVICE_HMAC_SECRET must be at least 16 characters"),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16, "JWT_ACCESS_SECRET must be at least 16 characters"),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16, "JWT_REFRESH_SECRET must be at least 16 characters"),
  JWT_ACCESS_TTL_SEC: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  FILE_ENCRYPTION_KEY: z
    .string()
    .min(32, "FILE_ENCRYPTION_KEY must be at least 32 characters"),
  CLAMAV_HOST: z.string().default("127.0.0.1"),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),
  CLAMAV_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  MAX_RESUME_SIZE_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  STORAGE_LOCAL_DIR: z.string().default("./storage"),
  RAW_AUDIO_RETENTION: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  RESUME_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
  TRANSCRIPT_RETENTION_DAYS: z.coerce.number().int().positive().default(90),
  REPORT_RETENTION_DAYS: z.coerce.number().int().positive().default(90),
  AUTH_TOKEN_RETENTION_DAYS: z.coerce.number().int().positive().default(30)
}).superRefine((env, ctx) => {
  if (env.NODE_ENV !== "production") return;
  const placeholderValues = new Set([
    "change_me_local_postgres_password",
    "replace_with_a_long_random_secret",
    "replace_with_a_second_long_random_secret",
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  ]);
  const secretFields = [
    "JWT_ACCESS_SECRET",
    "JWT_REFRESH_SECRET",
    "INTERNAL_SERVICE_HMAC_SECRET",
    "FILE_ENCRYPTION_KEY"
  ] as const;
  for (const field of secretFields) {
    if (placeholderValues.has(env[field])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [field],
        message: `${field} still uses a placeholder value; set a unique production secret`
      });
    }
  }
  if (env.CORS_ORIGIN.split(",").some((origin) => origin.trim() === "*")) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["CORS_ORIGIN"],
      message: "CORS_ORIGIN must not be '*' in production"
    });
  }
}).refine((env) => !env.CODE_RUNNER_URL || env.CODE_RUNNER_TOKEN.length >= 32, {
  path: ["CODE_RUNNER_TOKEN"],
  message: "CODE_RUNNER_TOKEN must be at least 32 characters when the runner is enabled"
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      const formatted = parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
      throw new Error(`Invalid environment configuration: ${formatted}`);
    }
    cachedEnv = parsed.data;
  }
  return cachedEnv;
}

export function resetEnvCacheForTests(): void {
  cachedEnv = null;
}
