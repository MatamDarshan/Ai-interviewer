import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import type {
  CreateKbConceptRequest,
  CreateKbTopicRequest,
  IngestKbDocumentRequest,
  InternalKbChunkIndexRequest,
  InternalKbChunkIndexResponse,
  InternalKbRetrieveRequest,
  InternalKbRetrieveResponse,
  KbDomainDto,
  KbIngestResultDto,
  KbSearchRequest,
  KbSearchResponse,
  KbTopicDto,
  UserRole
} from "@interviewer/shared-contracts";
import {
  deleteKbDocumentChunksWithAiService,
  indexKbDocumentWithAiService,
  retrieveKbWithAiService
} from "../../clients/aiServiceClient.js";
import { getEnv } from "../../config/env.js";
import { BadRequestError, ConflictError, NotFoundError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditLog } from "../audit/audit.service.js";
import type { RequestMeta } from "../auth/auth.service.js";
import { ensureCoreKbDomains } from "./kb.seed.js";

export type KbIndexFn = (
  payload: Omit<InternalKbChunkIndexRequest, "requestId">,
  correlationId: string
) => Promise<InternalKbChunkIndexResponse>;

export type KbRetrieveFn = (
  payload: Omit<InternalKbRetrieveRequest, "requestId">,
  correlationId: string
) => Promise<InternalKbRetrieveResponse>;

export type KbDeleteChunksFn = (documentId: string, correlationId: string) => Promise<void>;

export interface KbServiceDeps {
  indexDocumentFn?: KbIndexFn;
  retrieveFn?: KbRetrieveFn;
  deleteChunksFn?: KbDeleteChunksFn;
}

function computeContentHash(parts: string[]): string {
  const normalized = parts.map((p) => p.replace(/\r\n/g, "\n").trim()).join("::");
  return crypto.createHash("sha256").update(normalized, "utf8").digest("hex");
}

function toDomainDto(row: {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  isCore: boolean;
  createdAt: Date;
}): KbDomainDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    isCore: row.isCore,
    createdAt: row.createdAt.toISOString()
  };
}

function toTopicDto(row: {
  id: string;
  domainId: string;
  parentTopicId: string | null;
  slug: string;
  name: string;
  description: string | null;
  sortOrder: number;
}): KbTopicDto {
  return {
    id: row.id,
    domainId: row.domainId,
    parentTopicId: row.parentTopicId,
    slug: row.slug,
    name: row.name,
    description: row.description,
    sortOrder: row.sortOrder
  };
}

export function createKbService(deps: KbServiceDeps = {}) {
  const indexDocumentFn = deps.indexDocumentFn ?? indexKbDocumentWithAiService;
  const retrieveFn = deps.retrieveFn ?? retrieveKbWithAiService;
  const deleteChunksFn = deps.deleteChunksFn ?? deleteKbDocumentChunksWithAiService;

  return {
    async listDomains(): Promise<KbDomainDto[]> {
      await ensureCoreKbDomains();
      const rows = await prisma.kbDomain.findMany({
        orderBy: [{ isCore: "desc" }, { name: "asc" }]
      });
      return rows.map(toDomainDto);
    },

    async createDomain(params: {
      slug: string;
      name: string;
      description?: string;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<KbDomainDto> {
      const existing = await prisma.kbDomain.findUnique({ where: { slug: params.slug } });
      if (existing) {
        throw new ConflictError(`KB domain '${params.slug}' already exists`, "DOMAIN_EXISTS");
      }
      const created = await prisma.kbDomain.create({
        data: {
          slug: params.slug,
          name: params.name,
          description: params.description ?? null,
          isCore: false
        }
      });
      await recordAuditLog({
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: "KB_DOMAIN_CREATED",
        resourceType: "kb_domain",
        resourceId: created.id,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId,
        metadata: { slug: created.slug }
      });
      return toDomainDto(created);
    },

    async listTopics(domainSlug?: string): Promise<KbTopicDto[]> {
      const rows = await prisma.kbTopic.findMany({
        where: domainSlug ? { domain: { slug: domainSlug } } : undefined,
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }]
      });
      return rows.map(toTopicDto);
    },

    async createTopic(params: {
      input: CreateKbTopicRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<KbTopicDto> {
      await ensureCoreKbDomains();
      const domain = await prisma.kbDomain.findUnique({
        where: { slug: params.input.domainSlug }
      });
      if (!domain) {
        throw new NotFoundError(`KB domain '${params.input.domainSlug}' not found`);
      }

      if (params.input.parentTopicSlug === params.input.slug) {
        throw new BadRequestError("Topic cannot be its own parent", "INVALID_TOPIC_HIERARCHY");
      }

      let parentTopicId: string | null = null;
      if (params.input.parentTopicSlug) {
        const parent = await prisma.kbTopic.findUnique({
          where: { slug: params.input.parentTopicSlug }
        });
        if (!parent || parent.domainId !== domain.id) {
          throw new NotFoundError(
            `Parent topic '${params.input.parentTopicSlug}' not found in domain '${domain.slug}'`
          );
        }
        parentTopicId = parent.id;
      }

      const existing = await prisma.kbTopic.findUnique({
        where: { slug: params.input.slug }
      });
      if (existing) {
        throw new ConflictError(`KB topic '${params.input.slug}' already exists`, "TOPIC_EXISTS");
      }

      const created = await prisma.kbTopic.create({
        data: {
          domainId: domain.id,
          parentTopicId,
          slug: params.input.slug,
          name: params.input.name,
          description: params.input.description ?? null,
          sortOrder: params.input.sortOrder
        }
      });

      await recordAuditLog({
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: "KB_TOPIC_CREATED",
        resourceType: "kb_topic",
        resourceId: created.id,
        ipAddress: params.meta.ipAddress,
        correlationId: params.meta.correlationId,
        metadata: { slug: created.slug, domainSlug: domain.slug }
      });

      return toTopicDto(created);
    },

    async createConcept(params: {
      input: CreateKbConceptRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      await ensureCoreKbDomains();
      const domain = await prisma.kbDomain.findUnique({
        where: { slug: params.input.domainSlug }
      });
      if (!domain) {
        throw new NotFoundError(`KB domain '${params.input.domainSlug}' not found`);
      }

      let topicId: string | null = null;
      if (params.input.topicSlug) {
        const topic = await prisma.kbTopic.findUnique({
          where: { slug: params.input.topicSlug }
        });
        if (!topic || topic.domainId !== domain.id) {
          throw new NotFoundError(
            `Topic '${params.input.topicSlug}' not found in domain '${domain.slug}'`
          );
        }
        topicId = topic.id;
      }

      if (params.input.prerequisiteSlugs.includes(params.input.slug)) {
        throw new BadRequestError("Concept cannot list itself as a prerequisite");
      }

      const prereqs =
        params.input.prerequisiteSlugs.length > 0
          ? await prisma.kbConcept.findMany({
              where: { slug: { in: params.input.prerequisiteSlugs } },
              select: { id: true, slug: true }
            })
          : [];

      if (prereqs.length !== params.input.prerequisiteSlugs.length) {
        const foundSlugs = new Set(prereqs.map((p) => p.slug));
        const missing = params.input.prerequisiteSlugs.filter((s) => !foundSlugs.has(s));
        throw new NotFoundError(`Prerequisite concepts not found: ${missing.join(", ")}`);
      }

      const existing = await prisma.kbConcept.findUnique({
        where: { slug: params.input.slug }
      });
      if (existing) {
        throw new ConflictError(`Concept '${params.input.slug}' already exists`, "CONCEPT_EXISTS");
      }

      const contentHash = computeContentHash([
        params.input.slug,
        params.input.title,
        params.input.summary
      ]);
      const verifiedAt = params.input.verifiedAt ? new Date(params.input.verifiedAt) : null;

      const concept = await prisma.$transaction(async (tx) => {
        const created = await tx.kbConcept.create({
          data: {
            domainId: domain.id,
            topicId,
            slug: params.input.slug,
            title: params.input.title,
            summary: params.input.summary,
            metadata: params.input.metadata as Prisma.InputJsonValue,
            contentHash,
            verifiedAt,
            verifiedByUserId: verifiedAt ? params.actorUserId : null
          }
        });

        if (prereqs.length > 0) {
          await tx.kbConceptEdge.createMany({
            data: prereqs.map((p) => ({
              sourceConceptId: created.id,
              targetConceptId: p.id,
              relationType: "PREREQUISITE"
            }))
          });
        }

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "KB_CONCEPT_CREATED",
            resourceType: "kb_concept",
            resourceId: created.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: { slug: created.slug, prerequisites: params.input.prerequisiteSlugs }
          },
          tx
        );

        return created;
      });

      return {
        id: concept.id,
        slug: concept.slug,
        title: concept.title,
        summary: concept.summary,
        domainSlug: domain.slug,
        topicSlug: params.input.topicSlug ?? null,
        prerequisiteSlugs: params.input.prerequisiteSlugs,
        version: concept.version,
        verifiedAt: concept.verifiedAt ? concept.verifiedAt.toISOString() : null
      };
    },

    async getConceptBySlug(slug: string) {
      const concept = await prisma.kbConcept.findUnique({
        where: { slug },
        include: {
          domain: true,
          topic: true,
          prerequisites: {
            where: { relationType: "PREREQUISITE" },
            include: { targetConcept: { select: { slug: true, title: true } } }
          },
          documents: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              title: true,
              contentOrigin: true,
              sourceName: true,
              sourceUrl: true,
              sourceType: true,
              version: true,
              verifiedAt: true,
              chunkCount: true,
              indexedAt: true
            }
          },
          structured: {
            orderBy: { updatedAt: "desc" }
          }
        }
      });

      if (!concept) {
        throw new NotFoundError(`Concept '${slug}' not found`);
      }

      const sourceBackedDocuments = concept.documents.filter(
        (d) => d.contentOrigin === "SOURCE_BACKED"
      );
      const aiGeneratedDocuments = concept.documents.filter(
        (d) => d.contentOrigin === "AI_GENERATED"
      );
      const structuredSourceBacked = concept.structured.filter(
        (s) => s.contentOrigin === "SOURCE_BACKED"
      );
      const structuredAiGenerated = concept.structured.filter(
        (s) => s.contentOrigin === "AI_GENERATED"
      );

      return {
        id: concept.id,
        slug: concept.slug,
        title: concept.title,
        summary: concept.summary,
        domain: toDomainDto(concept.domain),
        topic: concept.topic ? toTopicDto(concept.topic) : null,
        prerequisites: concept.prerequisites.map((e) => e.targetConcept),
        version: concept.version,
        verifiedAt: concept.verifiedAt ? concept.verifiedAt.toISOString() : null,
        sourceBackedDocuments,
        aiGeneratedDocuments,
        structuredSourceBacked,
        structuredAiGenerated
      };
    },

    async ingestDocument(params: {
      input: IngestKbDocumentRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<KbIngestResultDto> {
      await ensureCoreKbDomains();
      const domain = await prisma.kbDomain.findUnique({
        where: { slug: params.input.domainSlug }
      });
      if (!domain) {
        throw new NotFoundError(`KB domain '${params.input.domainSlug}' not found`);
      }

      let topicId: string | null = null;
      let topicSlug: string | null = null;
      if (params.input.topicSlug) {
        const topic = await prisma.kbTopic.findUnique({
          where: { slug: params.input.topicSlug }
        });
        if (!topic || topic.domainId !== domain.id) {
          throw new NotFoundError(
            `Topic '${params.input.topicSlug}' not found in domain '${domain.slug}'`
          );
        }
        topicId = topic.id;
        topicSlug = topic.slug;
      }

      let conceptId: string | null = null;
      let conceptSlug: string | null = null;
      let prerequisiteSlugs: string[] = [];
      if (params.input.conceptSlug) {
        const concept = await prisma.kbConcept.findUnique({
          where: { slug: params.input.conceptSlug },
          include: {
            prerequisites: {
              where: { relationType: "PREREQUISITE" },
              include: { targetConcept: { select: { slug: true } } }
            }
          }
        });
        if (!concept || concept.domainId !== domain.id) {
          throw new NotFoundError(
            `Concept '${params.input.conceptSlug}' not found in domain '${domain.slug}'`
          );
        }
        conceptId = concept.id;
        conceptSlug = concept.slug;
        prerequisiteSlugs = concept.prerequisites.map((e) => e.targetConcept.slug);
      }

      const contentHash = computeContentHash([
        domain.slug,
        params.input.contentOrigin,
        params.input.content
      ]);
      const existing = await prisma.kbDocument.findUnique({
        where: { contentHash }
      });

      const env = getEnv();
      const embeddingModel = process.env.EMBEDDING_MODEL ?? "sentence-transformers/all-MiniLM-L6-v2";
      const embeddingDim = Number(process.env.EMBEDDING_DIM ?? "384");

      if (existing && !params.input.forceReindex) {
        return {
          documentId: existing.id,
          status: "SKIPPED_DUPLICATE",
          version: existing.version,
          chunkCount: existing.chunkCount,
          embeddingModel,
          embeddingDim,
          contentHash
        };
      }

      const verifiedAt =
        params.input.contentOrigin === "AI_GENERATED"
          ? null
          : params.input.verifiedAt
            ? new Date(params.input.verifiedAt)
            : null;
      const targetDocId = existing ? existing.id : crypto.randomUUID();
      const nextVersion = existing ? existing.version + 1 : 1;
      const correlationId = params.meta.correlationId ?? targetDocId;

      const indexRes = await indexDocumentFn(
        {
          documentId: targetDocId,
          title: params.input.title,
          content: params.input.content,
          domainSlug: domain.slug,
          topicSlug,
          conceptSlug,
          prerequisiteSlugs,
          contentOrigin: params.input.contentOrigin,
          sourceName: params.input.sourceName ?? null,
          sourceUrl: params.input.sourceUrl ?? null,
          sourceType: params.input.sourceType,
          version: nextVersion,
          verifiedAt: verifiedAt ? verifiedAt.toISOString() : null,
          metadata: params.input.metadata,
          replaceExistingDocumentChunks: Boolean(existing)
        },
        correlationId
      );

      await prisma.$transaction(async (tx) => {
        if (existing) {
          await tx.kbChunk.deleteMany({ where: { documentId: existing.id } });
          await tx.kbDocument.update({
            where: { id: existing.id },
            data: {
              title: params.input.title,
              topicId,
              conceptId,
              sourceName: params.input.sourceName ?? null,
              sourceUrl: params.input.sourceUrl ?? null,
              sourceType: params.input.sourceType,
              version: nextVersion,
              verifiedAt,
              verifiedByUserId: verifiedAt ? params.actorUserId : null,
              metadata: params.input.metadata as Prisma.InputJsonValue,
              chunkCount: indexRes.chunks.length,
              indexedAt: new Date()
            }
          });
        } else {
          await tx.kbDocument.create({
            data: {
              id: targetDocId,
              domainId: domain.id,
              topicId,
              conceptId,
              title: params.input.title,
              contentOrigin: params.input.contentOrigin,
              sourceName: params.input.sourceName ?? null,
              sourceUrl: params.input.sourceUrl ?? null,
              sourceType: params.input.sourceType,
              rawContent: params.input.content,
              contentHash,
              version: nextVersion,
              verifiedAt,
              verifiedByUserId: verifiedAt ? params.actorUserId : null,
              metadata: params.input.metadata as Prisma.InputJsonValue,
              chunkCount: indexRes.chunks.length,
              indexedAt: new Date()
            }
          });
        }

        if (indexRes.chunks.length > 0) {
          await tx.kbChunk.createMany({
            data: indexRes.chunks.map((c) => ({
              documentId: targetDocId,
              domainId: domain.id,
              topicId,
              conceptId,
              chunkIndex: c.chunkIndex,
              content: c.content,
              contentOrigin: params.input.contentOrigin,
              chunkHash: c.chunkHash,
              tokenEstimate: c.tokenEstimate,
              qdrantPointId: c.qdrantPointId,
              metadata: {
                sourceName: params.input.sourceName ?? null,
                sourceUrl: params.input.sourceUrl ?? null,
                sourceType: params.input.sourceType,
                version: nextVersion
              } as Prisma.InputJsonValue
            }))
          });
        }

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: existing ? "KB_DOCUMENT_REINDEXED" : "KB_DOCUMENT_INGESTED",
            resourceType: "kb_document",
            resourceId: targetDocId,
            ipAddress: params.meta.ipAddress,
            correlationId,
            metadata: {
              domainSlug: domain.slug,
              contentOrigin: params.input.contentOrigin,
              version: nextVersion,
              chunkCount: indexRes.chunks.length,
              embeddingModel: indexRes.embeddingModel,
              embeddingDim: indexRes.embeddingDim
            }
          },
          tx
        );
      });

      void env;
      return {
        documentId: targetDocId,
        status: existing ? "REINDEXED" : "INGESTED",
        version: nextVersion,
        chunkCount: indexRes.chunks.length,
        embeddingModel: indexRes.embeddingModel,
        embeddingDim: indexRes.embeddingDim,
        contentHash
      };
    },

    async reindexDocument(params: {
      documentId: string;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<KbIngestResultDto> {
      const doc = await prisma.kbDocument.findUnique({
        where: { id: params.documentId },
        include: {
          domain: true,
          topic: true,
          concept: {
            include: {
              prerequisites: {
                where: { relationType: "PREREQUISITE" },
                include: { targetConcept: { select: { slug: true } } }
              }
            }
          }
        }
      });
      if (!doc) {
        throw new NotFoundError("KB document not found");
      }

      const nextVersion = doc.version + 1;
      const correlationId = params.meta.correlationId ?? doc.id;
      const indexRes = await indexDocumentFn(
        {
          documentId: doc.id,
          title: doc.title,
          content: doc.rawContent,
          domainSlug: doc.domain.slug,
          topicSlug: doc.topic?.slug ?? null,
          conceptSlug: doc.concept?.slug ?? null,
          prerequisiteSlugs:
            doc.concept?.prerequisites.map((e) => e.targetConcept.slug) ?? [],
          contentOrigin: doc.contentOrigin,
          sourceName: doc.sourceName,
          sourceUrl: doc.sourceUrl,
          sourceType: doc.sourceType,
          version: nextVersion,
          verifiedAt: doc.verifiedAt ? doc.verifiedAt.toISOString() : null,
          metadata:
            typeof doc.metadata === "object" && doc.metadata !== null && !Array.isArray(doc.metadata)
              ? (doc.metadata as Record<string, unknown>)
              : {},
          replaceExistingDocumentChunks: true
        },
        correlationId
      );

      await prisma.$transaction(async (tx) => {
        await tx.kbChunk.deleteMany({ where: { documentId: doc.id } });
        await tx.kbDocument.update({
          where: { id: doc.id },
          data: {
            version: nextVersion,
            chunkCount: indexRes.chunks.length,
            indexedAt: new Date()
          }
        });
        if (indexRes.chunks.length > 0) {
          await tx.kbChunk.createMany({
            data: indexRes.chunks.map((c) => ({
              documentId: doc.id,
              domainId: doc.domainId,
              topicId: doc.topicId,
              conceptId: doc.conceptId,
              chunkIndex: c.chunkIndex,
              content: c.content,
              contentOrigin: doc.contentOrigin,
              chunkHash: c.chunkHash,
              tokenEstimate: c.tokenEstimate,
              qdrantPointId: c.qdrantPointId,
              metadata: {
                sourceName: doc.sourceName,
                sourceUrl: doc.sourceUrl,
                sourceType: doc.sourceType,
                version: nextVersion
              } as Prisma.InputJsonValue
            }))
          });
        }
        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "KB_DOCUMENT_REINDEXED",
            resourceType: "kb_document",
            resourceId: doc.id,
            ipAddress: params.meta.ipAddress,
            correlationId,
            metadata: { version: nextVersion, chunkCount: indexRes.chunks.length }
          },
          tx
        );
      });

      return {
        documentId: doc.id,
        status: "REINDEXED",
        version: nextVersion,
        chunkCount: indexRes.chunks.length,
        embeddingModel: indexRes.embeddingModel,
        embeddingDim: indexRes.embeddingDim,
        contentHash: doc.contentHash
      };
    },

    async reindexAll(params: {
      domainSlug?: string;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<{ reindexedCount: number; documents: KbIngestResultDto[] }> {
      const docs = await prisma.kbDocument.findMany({
        where: params.domainSlug ? { domain: { slug: params.domainSlug } } : undefined,
        select: { id: true }
      });
      const results: KbIngestResultDto[] = [];
      for (const doc of docs) {
        results.push(
          await this.reindexDocument({
            documentId: doc.id,
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            meta: params.meta
          })
        );
      }
      return { reindexedCount: results.length, documents: results };
    },

    async searchKb(params: {
      input: KbSearchRequest;
      correlationId: string;
    }): Promise<KbSearchResponse> {
      const result = await retrieveFn(
        {
          query: params.input.query,
          domainSlug: params.input.domainSlug ?? null,
          topicSlug: params.input.topicSlug ?? null,
          conceptSlug: params.input.conceptSlug ?? null,
          contentOrigin: params.input.contentOrigin ?? null,
          version: params.input.version ?? null,
          verifiedOnly: params.input.verifiedOnly,
          limit: params.input.limit
        },
        params.correlationId
      );

      return {
        query: params.input.query,
        embeddingModel: result.embeddingModel,
        embeddingDim: result.embeddingDim,
        hits: result.hits
      };
    },

    async deleteDocument(params: {
      documentId: string;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<void> {
      const doc = await prisma.kbDocument.findUnique({
        where: { id: params.documentId },
        select: { id: true, title: true }
      });
      if (!doc) {
        throw new NotFoundError("KB document not found");
      }

      await deleteChunksFn(doc.id, params.meta.correlationId ?? doc.id);
      await prisma.$transaction(async (tx) => {
        await tx.kbDocument.delete({ where: { id: doc.id } });
        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "KB_DOCUMENT_DELETED",
            resourceType: "kb_document",
            resourceId: doc.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: { title: doc.title }
          },
          tx
        );
      });
    }
  };
}
