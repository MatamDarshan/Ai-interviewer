import { z } from "zod";

export const ContentOriginSchema = z.enum(["SOURCE_BACKED", "AI_GENERATED"]);
export type ContentOrigin = z.infer<typeof ContentOriginSchema>;

export const KbSourceTypeSchema = z.enum([
  "OFFICIAL_SPEC",
  "CURATED_TEXTBOOK",
  "ACADEMIC_NOTES",
  "CURATED_SAMPLE",
  "AI_SYNTHESIZED"
]);
export type KbSourceType = z.infer<typeof KbSourceTypeSchema>;

export const ConceptRelationTypeSchema = z.enum([
  "PREREQUISITE",
  "RELATED",
  "SPECIALIZATION"
]);
export type ConceptRelationType = z.infer<typeof ConceptRelationTypeSchema>;

const BLOCKED_SOURCE_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1"
]);

const PRIVATE_OR_RESERVED_IPV4_RE =
  /^(?:10\.|127\.|169\.254\.|0\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|192\.0\.0\.|198\.(?:1[89])\.)/;

const BLOCKED_HOST_SUFFIXES = [
  ".local",
  ".internal",
  ".invalid",
  ".localhost",
  ".onion",
  ".corp",
  ".lan",
  ".intranet",
  ".home.arpa",
  ".localdomain"
];

export function isNonPublicIpHost(unbracketedHost: string): boolean {
  const lower = unbracketedHost.toLowerCase();
  if (PRIVATE_OR_RESERVED_IPV4_RE.test(lower)) {
    return true;
  }
  if (
    lower === "::" ||
    lower === "::1" ||
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe80:") ||
    lower.startsWith("::ffff:")
  ) {
    return true;
  }
  return false;
}

export function canonicalizePublicUrl(raw: string): string {
  const parsed = new URL(raw.trim());
  parsed.hash = "";
  const pathname = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : "/";
  return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${parsed.port ? `:${parsed.port}` : ""}${pathname}${parsed.search}`;
}

export function isValidPublicHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || BLOCKED_SOURCE_HOSTS.has(host) || host === "localhost.localdomain") {
      return false;
    }
    const unbracketedHost = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
    if (isNonPublicIpHost(unbracketedHost)) {
      return false;
    }
    if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)) || !host.includes(".")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const SafeSourceUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine(isValidPublicHttpUrl, {
    message: "sourceUrl must be a valid public http(s) URL (no localhost, .local/.invalid, or script/file schemes)"
  });

export const KbDomainDtoSchema = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  isCore: z.boolean(),
  createdAt: z.string().datetime({ offset: true })
});
export type KbDomainDto = z.infer<typeof KbDomainDtoSchema>;

export const KbTopicDtoSchema = z.object({
  id: z.string().uuid(),
  domainId: z.string().uuid(),
  parentTopicId: z.string().uuid().nullable(),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  sortOrder: z.number().int()
});
export type KbTopicDto = z.infer<typeof KbTopicDtoSchema>;

export const CreateKbTopicRequestSchema = z.object({
  domainSlug: z.string().trim().min(1).max(80),
  parentTopicSlug: z.string().trim().min(1).max(120).nullable().optional(),
  slug: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(2).max(160),
  description: z.string().max(1000).optional(),
  sortOrder: z.number().int().min(0).max(10000).default(0)
});
export type CreateKbTopicRequest = z.infer<typeof CreateKbTopicRequestSchema>;

export const CreateKbConceptRequestSchema = z.object({
  domainSlug: z.string().trim().min(1).max(80),
  topicSlug: z.string().trim().min(1).max(120).nullable().optional(),
  slug: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/),
  title: z.string().trim().min(2).max(200),
  summary: z.string().trim().min(1).max(2000),
  prerequisiteSlugs: z.array(z.string().trim().min(1)).default([]),
  metadata: z.record(z.unknown()).default({}),
  verifiedAt: z.string().datetime({ offset: true }).nullable().optional()
});
export type CreateKbConceptRequest = z.infer<typeof CreateKbConceptRequestSchema>;

export const IngestKbDocumentRequestSchema = z
  .object({
    domainSlug: z.string().trim().min(1).max(80),
    topicSlug: z.string().trim().min(1).max(120).nullable().optional(),
    conceptSlug: z.string().trim().min(1).max(120).nullable().optional(),
    title: z.string().trim().min(2).max(250),
    contentOrigin: ContentOriginSchema,
    sourceName: z.string().trim().min(1).max(250).nullable().optional(),
    sourceUrl: SafeSourceUrlSchema.nullable().optional(),
    sourceType: KbSourceTypeSchema,
    content: z.string().trim().min(20).max(200000),
    verifiedAt: z.string().datetime({ offset: true }).nullable().optional(),
    forceReindex: z.boolean().default(false),
    metadata: z.record(z.unknown()).default({})
  })
  .refine(
    (data) =>
      data.contentOrigin !== "SOURCE_BACKED" ||
      (typeof data.sourceName === "string" && data.sourceName.trim().length > 0),
    {
      message: "SOURCE_BACKED documents must include a non-empty sourceName",
      path: ["sourceName"]
    }
  )
  .refine(
    (data) =>
      data.contentOrigin !== "SOURCE_BACKED" || data.sourceType !== "AI_SYNTHESIZED",
    {
      message: "SOURCE_BACKED documents cannot use sourceType AI_SYNTHESIZED",
      path: ["sourceType"]
    }
  )
  .refine(
    (data) =>
      data.contentOrigin !== "SOURCE_BACKED" ||
      data.sourceType !== "OFFICIAL_SPEC" ||
      (typeof data.sourceUrl === "string" && data.sourceUrl.length > 0),
    {
      message: "OFFICIAL_SPEC documents must include a valid public sourceUrl",
      path: ["sourceUrl"]
    }
  )
  .refine(
    (data) =>
      data.contentOrigin !== "AI_GENERATED" || data.sourceType === "AI_SYNTHESIZED",
    {
      message: "AI_GENERATED documents must use sourceType AI_SYNTHESIZED",
      path: ["sourceType"]
    }
  )
  .refine(
    (data) =>
      data.contentOrigin !== "AI_GENERATED" ||
      (data.verifiedAt == null && data.sourceName == null && data.sourceUrl == null),
    {
      message: "AI_GENERATED content cannot carry external verification or source attribution",
      path: ["verifiedAt"]
    }
  );
export type IngestKbDocumentRequest = z.infer<typeof IngestKbDocumentRequestSchema>;

export const KbIngestResultDtoSchema = z.object({
  documentId: z.string().uuid(),
  status: z.enum(["INGESTED", "REINDEXED", "SKIPPED_DUPLICATE"]),
  version: z.number().int().positive(),
  chunkCount: z.number().int().nonnegative(),
  embeddingModel: z.string(),
  embeddingDim: z.number().int().positive(),
  contentHash: z.string()
});
export type KbIngestResultDto = z.infer<typeof KbIngestResultDtoSchema>;

export const KbSearchRequestSchema = z.object({
  query: z.string().trim().min(2).max(1000),
  domainSlug: z.string().trim().min(1).optional(),
  topicSlug: z.string().trim().min(1).optional(),
  conceptSlug: z.string().trim().min(1).optional(),
  contentOrigin: ContentOriginSchema.optional(),
  version: z.number().int().positive().optional(),
  verifiedOnly: z.boolean().default(false),
  limit: z.number().int().min(1).max(50).default(8)
});
export type KbSearchRequest = z.infer<typeof KbSearchRequestSchema>;

export const KbSearchHitDtoSchema = z.object({
  chunkId: z.string().uuid(),
  documentId: z.string().uuid(),
  score: z.number(),
  content: z.string(),
  chunkIndex: z.number().int().nonnegative(),
  domainSlug: z.string(),
  topicSlug: z.string().nullable(),
  conceptSlug: z.string().nullable(),
  prerequisiteSlugs: z.array(z.string()),
  contentOrigin: ContentOriginSchema,
  sourceName: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  sourceType: KbSourceTypeSchema,
  version: z.number().int().positive(),
  verifiedAt: z.string().datetime({ offset: true }).nullable(),
  metadata: z.record(z.unknown())
});
export type KbSearchHitDto = z.infer<typeof KbSearchHitDtoSchema>;

export const KbSearchResponseSchema = z.object({
  query: z.string(),
  embeddingModel: z.string(),
  embeddingDim: z.number().int().positive(),
  hits: z.array(KbSearchHitDtoSchema)
});
export type KbSearchResponse = z.infer<typeof KbSearchResponseSchema>;

export const InternalKbChunkIndexRequestSchema = z.object({
  requestId: z.string().uuid(),
  documentId: z.string().uuid(),
  title: z.string().min(1),
  content: z.string().min(1),
  domainSlug: z.string().min(1),
  topicSlug: z.string().nullable(),
  conceptSlug: z.string().nullable(),
  prerequisiteSlugs: z.array(z.string()),
  contentOrigin: ContentOriginSchema,
  sourceName: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  sourceType: KbSourceTypeSchema,
  version: z.number().int().positive(),
  verifiedAt: z.string().datetime({ offset: true }).nullable(),
  metadata: z.record(z.unknown()).default({}),
  replaceExistingDocumentChunks: z.boolean().default(true)
});
export type InternalKbChunkIndexRequest = z.infer<typeof InternalKbChunkIndexRequestSchema>;

export const InternalKbIndexedChunkSchema = z.object({
  chunkIndex: z.number().int().nonnegative(),
  content: z.string(),
  chunkHash: z.string(),
  tokenEstimate: z.number().int().nonnegative(),
  qdrantPointId: z.string().uuid()
});

export const InternalKbChunkIndexResponseSchema = z.object({
  requestId: z.string().uuid(),
  documentId: z.string().uuid(),
  collectionName: z.string(),
  embeddingModel: z.string(),
  embeddingDim: z.number().int().positive(),
  chunks: z.array(InternalKbIndexedChunkSchema)
});
export type InternalKbChunkIndexResponse = z.infer<typeof InternalKbChunkIndexResponseSchema>;

export const InternalKbRetrieveRequestSchema = z.object({
  requestId: z.string().uuid(),
  query: z.string().min(1),
  domainSlug: z.string().nullable().optional(),
  topicSlug: z.string().nullable().optional(),
  conceptSlug: z.string().nullable().optional(),
  contentOrigin: ContentOriginSchema.nullable().optional(),
  version: z.number().int().positive().nullable().optional(),
  verifiedOnly: z.boolean().default(false),
  limit: z.number().int().min(1).max(50).default(8)
});
export type InternalKbRetrieveRequest = z.infer<typeof InternalKbRetrieveRequestSchema>;

export const InternalKbRetrieveResponseSchema = z.object({
  requestId: z.string().uuid(),
  collectionName: z.string(),
  embeddingModel: z.string(),
  embeddingDim: z.number().int().positive(),
  hits: z.array(KbSearchHitDtoSchema)
});
export type InternalKbRetrieveResponse = z.infer<typeof InternalKbRetrieveResponseSchema>;
