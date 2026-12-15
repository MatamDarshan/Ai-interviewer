import { z } from "zod";
import { HealthStatusSchema } from "./enums.js";

export const DependencyHealthSchema = z.object({
  status: HealthStatusSchema,
  latencyMs: z.number().nonnegative().nullish(),
  detail: z.string().nullish()
});
export type DependencyHealth = z.infer<typeof DependencyHealthSchema>;

export const AiServiceHealthResponseSchema = z.object({
  service: z.literal("ai-service"),
  status: HealthStatusSchema,
  version: z.string(),
  timestamp: z.string().datetime({ offset: true }),
  llmPrimaryProvider: z.string(),
  embeddingModel: z.string(),
  embeddingDim: z.number().int().positive(),
  dependencies: z.object({
    qdrant: DependencyHealthSchema
  })
});
export type AiServiceHealthResponse = z.infer<typeof AiServiceHealthResponseSchema>;

export const ApiHealthResponseSchema = z.object({
  service: z.literal("api"),
  status: HealthStatusSchema,
  version: z.string(),
  timestamp: z.string().datetime({ offset: true }),
  uptimeSec: z.number().nonnegative(),
  dependencies: z.object({
    postgres: DependencyHealthSchema,
    redis: DependencyHealthSchema,
    qdrant: DependencyHealthSchema,
    aiService: DependencyHealthSchema,
    codeRunner: DependencyHealthSchema.optional(),
    clamav: DependencyHealthSchema.optional()
  })
});
export type ApiHealthResponse = z.infer<typeof ApiHealthResponseSchema>;
