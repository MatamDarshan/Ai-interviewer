import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import type {
  IngestKbQuestionRequest,
  InternalKbHybridRetrieveRequest,
  InternalKbHybridRetrieveResponse,
  KbQuestionDto,
  KbQuestionSearchRequest,
  KbIntelligentRetrieveRequest,
  UpsertStructuredConceptContentRequest,
  UserRole
} from "@interviewer/shared-contracts";
import { retrieveKbHybridWithAiService } from "../../clients/aiServiceClient.js";
import { NotFoundError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditLog } from "../audit/audit.service.js";
import type { RequestMeta } from "../auth/auth.service.js";

export type KbHybridRetrieveFn = (
  payload: Omit<InternalKbHybridRetrieveRequest, "requestId">,
  correlationId: string
) => Promise<InternalKbHybridRetrieveResponse>;

export interface KbIntelligenceDeps {
  hybridRetrieveFn?: KbHybridRetrieveFn;
}

function hashQuestion(params: {
  domainSlug: string;
  questionType: string;
  contentOrigin: string;
  prompt: string;
}): string {
  const normalized = [
    params.domainSlug,
    params.questionType,
    params.contentOrigin,
    params.prompt.replace(/\r\n/g, "\n").trim()
  ].join("::");
  return crypto.createHash("sha256").update(normalized, "utf8").digest("hex");
}

function toQuestionDto(row: {
  id: string;
  questionType:
    | "CONCEPTUAL"
    | "CODING"
    | "DEBUGGING"
    | "OUTPUT_BASED"
    | "SCENARIO"
    | "ARCHITECTURE"
    | "COMPARISON";
  prompt: string;
  starterCode: string | null;
  language: string | null;
  expectedOutput: string | null;
  expectedAnswer: unknown;
  evaluationRubric: unknown;
  evidenceRequirements: unknown;
  adaptiveFollowUps: unknown;
  contentOrigin: "SOURCE_BACKED" | "AI_GENERATED";
  sourceName: string | null;
  sourceUrl: string | null;
  sourceType:
    | "OFFICIAL_SPEC"
    | "CURATED_TEXTBOOK"
    | "ACADEMIC_NOTES"
    | "CURATED_SAMPLE"
    | "AI_SYNTHESIZED";
  version: number;
  verifiedAt: Date | null;
  createdAt: Date;
  domain: { slug: string };
  topic: { slug: string } | null;
  concept: { slug: string } | null;
}): KbQuestionDto {
  return {
    id: row.id,
    domainSlug: row.domain.slug,
    topicSlug: row.topic?.slug ?? null,
    conceptSlug: row.concept?.slug ?? null,
    questionType: row.questionType,
    prompt: row.prompt,
    starterCode: row.starterCode,
    language: row.language,
    expectedOutput: row.expectedOutput,
    expectedAnswer: row.expectedAnswer as KbQuestionDto["expectedAnswer"],
    evaluationRubric: row.evaluationRubric as KbQuestionDto["evaluationRubric"],
    evidenceRequirements: Array.isArray(row.evidenceRequirements)
      ? row.evidenceRequirements.filter((x): x is string => typeof x === "string")
      : [],
    adaptiveFollowUps: (Array.isArray(row.adaptiveFollowUps)
      ? row.adaptiveFollowUps
      : []) as KbQuestionDto["adaptiveFollowUps"],
    contentOrigin: row.contentOrigin,
    sourceName: row.sourceName,
    sourceUrl: row.sourceUrl,
    sourceType: row.sourceType,
    version: row.version,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString()
  };
}

export async function expandPrerequisiteChain(
  seedConceptSlugs: string[],
  maxDepth: number
) {
  if (seedConceptSlugs.length === 0) {
    return [];
  }

  const visited = new Set<string>(seedConceptSlugs);
  let frontier = [...seedConceptSlugs];
  const collected: Array<{
    depth: number;
    slug: string;
    title: string;
    summary: string;
    domainSlug: string;
    requiredBySlug: string;
    structuredSourceBacked: unknown;
  }> = [];

  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth += 1) {
    const concepts = await prisma.kbConcept.findMany({
      where: { slug: { in: frontier }, isActive: true },
      select: {
        slug: true,
        prerequisites: {
          where: { relationType: "PREREQUISITE" },
          include: {
            targetConcept: {
              include: {
                domain: { select: { slug: true } },
                structured: {
                  where: { contentOrigin: "SOURCE_BACKED" },
                  take: 1
                }
              }
            }
          }
        }
      }
    });

    const nextFrontier: string[] = [];
    for (const c of concepts) {
      for (const edge of c.prerequisites) {
        const prereq = edge.targetConcept;
        if (!prereq.isActive || visited.has(prereq.slug)) {
          continue;
        }
        visited.add(prereq.slug);
        nextFrontier.push(prereq.slug);
        collected.push({
          depth,
          slug: prereq.slug,
          title: prereq.title,
          summary: prereq.summary,
          domainSlug: prereq.domain.slug,
          requiredBySlug: c.slug,
          structuredSourceBacked: prereq.structured[0] ?? null
        });
      }
    }
    frontier = nextFrontier;
  }

  // Return deepest foundational prerequisites first
  return collected.sort((a, b) => b.depth - a.depth);
}

export function createKbIntelligenceService(deps: KbIntelligenceDeps = {}) {
  const hybridRetrieveFn = deps.hybridRetrieveFn ?? retrieveKbHybridWithAiService;

  return {
    async upsertStructuredConceptContent(params: {
      conceptSlug: string;
      input: UpsertStructuredConceptContentRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      const concept = await prisma.kbConcept.findUnique({
        where: { slug: params.conceptSlug }
      });
      if (!concept) {
        throw new NotFoundError(`Concept '${params.conceptSlug}' not found`);
      }

      const verifiedAt =
        params.input.contentOrigin === "AI_GENERATED"
          ? null
          : params.input.verifiedAt
            ? new Date(params.input.verifiedAt)
            : null;

      const existing = await prisma.kbConceptContent.findUnique({
        where: {
          conceptId_contentOrigin: {
            conceptId: concept.id,
            contentOrigin: params.input.contentOrigin
          }
        }
      });
      const nextVersion = existing ? existing.version + 1 : 1;

      const saved = await prisma.$transaction(async (tx) => {
        const row = await tx.kbConceptContent.upsert({
          where: {
            conceptId_contentOrigin: {
              conceptId: concept.id,
              contentOrigin: params.input.contentOrigin
            }
          },
          update: {
            definition: params.input.definition,
            prerequisitesSummary: params.input.prerequisitesSummary ?? null,
            internals: params.input.internals,
            algorithms: params.input.algorithms as Prisma.InputJsonValue,
            examples: params.input.examples as Prisma.InputJsonValue,
            applications: params.input.applications as Prisma.InputJsonValue,
            limitations: params.input.limitations as Prisma.InputJsonValue,
            misconceptions: params.input.misconceptions as Prisma.InputJsonValue,
            debuggingGuides: params.input.debuggingGuides as Prisma.InputJsonValue,
            tradeoffs: params.input.tradeoffs as Prisma.InputJsonValue,
            sourceName:
              params.input.contentOrigin === "SOURCE_BACKED"
                ? (params.input.sourceName ?? null)
                : null,
            sourceUrl:
              params.input.contentOrigin === "SOURCE_BACKED"
                ? (params.input.sourceUrl ?? null)
                : null,
            sourceType: params.input.sourceType,
            version: nextVersion,
            verifiedAt,
            verifiedByUserId: verifiedAt ? params.actorUserId : null
          },
          create: {
            conceptId: concept.id,
            contentOrigin: params.input.contentOrigin,
            definition: params.input.definition,
            prerequisitesSummary: params.input.prerequisitesSummary ?? null,
            internals: params.input.internals,
            algorithms: params.input.algorithms as Prisma.InputJsonValue,
            examples: params.input.examples as Prisma.InputJsonValue,
            applications: params.input.applications as Prisma.InputJsonValue,
            limitations: params.input.limitations as Prisma.InputJsonValue,
            misconceptions: params.input.misconceptions as Prisma.InputJsonValue,
            debuggingGuides: params.input.debuggingGuides as Prisma.InputJsonValue,
            tradeoffs: params.input.tradeoffs as Prisma.InputJsonValue,
            sourceName:
              params.input.contentOrigin === "SOURCE_BACKED"
                ? (params.input.sourceName ?? null)
                : null,
            sourceUrl:
              params.input.contentOrigin === "SOURCE_BACKED"
                ? (params.input.sourceUrl ?? null)
                : null,
            sourceType: params.input.sourceType,
            version: nextVersion,
            verifiedAt,
            verifiedByUserId: verifiedAt ? params.actorUserId : null
          }
        });

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "KB_STRUCTURED_CONTENT_UPSERTED",
            resourceType: "kb_concept_content",
            resourceId: row.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: {
              conceptSlug: concept.slug,
              contentOrigin: row.contentOrigin,
              version: row.version
            }
          },
          tx
        );

        return row;
      });

      return saved;
    },

    async ingestQuestion(params: {
      input: IngestKbQuestionRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }): Promise<{ status: "INGESTED" | "SKIPPED_DUPLICATE"; question: KbQuestionDto }> {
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

      let conceptId: string | null = null;
      if (params.input.conceptSlug) {
        const concept = await prisma.kbConcept.findUnique({
          where: { slug: params.input.conceptSlug }
        });
        if (!concept || concept.domainId !== domain.id) {
          throw new NotFoundError(
            `Concept '${params.input.conceptSlug}' not found in domain '${domain.slug}'`
          );
        }
        conceptId = concept.id;
      }

      const contentHash = hashQuestion({
        domainSlug: domain.slug,
        questionType: params.input.questionType,
        contentOrigin: params.input.contentOrigin,
        prompt: params.input.prompt
      });

      const existing = await prisma.kbQuestion.findUnique({
        where: { contentHash },
        include: {
          domain: { select: { slug: true } },
          topic: { select: { slug: true } },
          concept: { select: { slug: true } }
        }
      });
      if (existing) {
        return { status: "SKIPPED_DUPLICATE", question: toQuestionDto(existing) };
      }

      const verifiedAt =
        params.input.contentOrigin === "AI_GENERATED"
          ? null
          : params.input.verifiedAt
            ? new Date(params.input.verifiedAt)
            : null;

      const created = await prisma.$transaction(async (tx) => {
        const row = await tx.kbQuestion.create({
          data: {
            domainId: domain.id,
            topicId,
            conceptId,
            questionType: params.input.questionType,
            prompt: params.input.prompt,
            starterCode: params.input.starterCode ?? null,
            language: params.input.language ?? null,
            expectedOutput: params.input.expectedOutput ?? null,
            expectedAnswer: params.input.expectedAnswer as Prisma.InputJsonValue,
            evaluationRubric: params.input.evaluationRubric as Prisma.InputJsonValue,
            evidenceRequirements: params.input.evidenceRequirements as Prisma.InputJsonValue,
            adaptiveFollowUps: params.input.adaptiveFollowUps as Prisma.InputJsonValue,
            contentOrigin: params.input.contentOrigin,
            sourceName:
              params.input.contentOrigin === "SOURCE_BACKED"
                ? (params.input.sourceName ?? null)
                : null,
            sourceUrl:
              params.input.contentOrigin === "SOURCE_BACKED"
                ? (params.input.sourceUrl ?? null)
                : null,
            sourceType: params.input.sourceType,
            contentHash,
            verifiedAt,
            verifiedByUserId: verifiedAt ? params.actorUserId : null
          },
          include: {
            domain: { select: { slug: true } },
            topic: { select: { slug: true } },
            concept: { select: { slug: true } }
          }
        });

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "KB_QUESTION_INGESTED",
            resourceType: "kb_question",
            resourceId: row.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: {
              domainSlug: domain.slug,
              questionType: row.questionType,
              contentOrigin: row.contentOrigin
            }
          },
          tx
        );

        return row;
      });

      return { status: "INGESTED", question: toQuestionDto(created) };
    },

    async searchQuestions(input: KbQuestionSearchRequest): Promise<KbQuestionDto[]> {
      const rows = await prisma.kbQuestion.findMany({
        where: {
          isActive: true,
          ...(input.domainSlug ? { domain: { slug: input.domainSlug } } : {}),
          ...(input.topicSlug ? { topic: { slug: input.topicSlug } } : {}),
          ...(input.conceptSlug ? { concept: { slug: input.conceptSlug } } : {}),
          ...(input.questionTypes && input.questionTypes.length > 0
            ? { questionType: { in: input.questionTypes } }
            : {}),
          ...(input.contentOrigin ? { contentOrigin: input.contentOrigin } : {}),
          ...(input.verifiedOnly
            ? { contentOrigin: "SOURCE_BACKED", verifiedAt: { not: null } }
            : {})
        },
        orderBy: [{ verifiedAt: "desc" }, { createdAt: "desc" }],
        take: input.limit,
        include: {
          domain: { select: { slug: true } },
          topic: { select: { slug: true } },
          concept: { select: { slug: true } }
        }
      });
      return rows.map(toQuestionDto);
    },

    async intelligentRetrieve(params: {
      input: KbIntelligentRetrieveRequest;
      correlationId: string;
    }) {
      const hybrid = await hybridRetrieveFn(
        {
          query: params.input.query,
          domainSlug: params.input.domainSlug ?? null,
          topicSlug: params.input.topicSlug ?? null,
          conceptSlug: params.input.conceptSlug ?? null,
          contentOrigin: params.input.contentOrigin ?? null,
          version: params.input.version ?? null,
          verifiedOnly: params.input.verifiedOnly,
          useHybrid: params.input.useHybrid,
          useReranker: params.input.useReranker,
          limit: params.input.limit
        },
        params.correlationId
      );

      const discoveredConcepts = Array.from(
        new Set(
          [
            params.input.conceptSlug,
            ...hybrid.hits.map((h) => h.conceptSlug)
          ].filter((v): v is string => typeof v === "string" && v.length > 0)
        )
      );

      const prerequisiteChain = params.input.includePrerequisites
        ? await expandPrerequisiteChain(
            discoveredConcepts,
            params.input.maxPrerequisiteDepth
          )
        : [];

      const structuredConcepts =
        discoveredConcepts.length > 0
          ? await prisma.kbConcept.findMany({
              where: { slug: { in: discoveredConcepts }, isActive: true },
              select: {
                slug: true,
                title: true,
                summary: true,
                verifiedAt: true,
                structured: {
                  where: params.input.verifiedOnly
                    ? { contentOrigin: "SOURCE_BACKED", verifiedAt: { not: null } }
                    : params.input.contentOrigin
                      ? { contentOrigin: params.input.contentOrigin }
                      : undefined
                }
              }
            })
          : [];

      const questions = params.input.includeQuestions
        ? await this.searchQuestions({
            domainSlug: params.input.domainSlug,
            topicSlug: params.input.topicSlug,
            conceptSlug:
              params.input.conceptSlug ??
              (discoveredConcepts.length === 1 ? discoveredConcepts[0] : undefined),
            questionTypes: params.input.questionTypes,
            contentOrigin: params.input.contentOrigin,
            verifiedOnly: params.input.verifiedOnly,
            limit: 10
          })
        : [];

      const topicCoverage = {
        domains: Array.from(new Set(hybrid.hits.map((h) => h.domainSlug))),
        topics: Array.from(
          new Set(hybrid.hits.map((h) => h.topicSlug).filter((v): v is string => Boolean(v)))
        ),
        concepts: discoveredConcepts,
        prerequisiteSlugs: prerequisiteChain.map((p) => p.slug),
        sourceBackedCount: hybrid.hits.filter((h) => h.contentOrigin === "SOURCE_BACKED").length,
        aiGeneratedCount: hybrid.hits.filter((h) => h.contentOrigin === "AI_GENERATED").length,
        verifiedCount: hybrid.hits.filter((h) => h.verifiedAt !== null).length
      };

      return {
        query: params.input.query,
        embeddingModel: hybrid.embeddingModel,
        embeddingDim: hybrid.embeddingDim,
        rerankerMode: hybrid.rerankerMode,
        hits: hybrid.hits,
        prerequisiteChain,
        structuredConcepts,
        questions,
        topicCoverage
      };
    }
  };
}
