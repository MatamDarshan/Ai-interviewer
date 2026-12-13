import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  canonicalizePublicUrl,
  type CompanyIntelligenceOrigin,
  type CompanyReliabilityTier,
  type CompanyRetrieveRequest,
  type CompanySearchRequest,
  type DiscoverCompanySourcesRequest,
  type IngestCompanySourceRequest,
  type IngestInterviewExperienceRequest,
  type IngestJobDescriptionRequest,
  type InternalCompanySearchRequest,
  type InternalCompanySearchResponse,
  type UpsertCompanyRequest,
  type UpsertCompanyRoleRequest,
  type UpsertInterviewRoundRequest,
  type UserRole
} from "@interviewer/shared-contracts";
import { searchCompanyPublicSourcesWithAiService } from "../../clients/aiServiceClient.js";
import { NotFoundError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { sanitizeUntrustedText } from "../../lib/textSanitizer.js";
import { assertSafePublicUrl, type DnsLookupFn } from "../../lib/urlSecurity.js";
import { recordAuditLog, type DbClient } from "../audit/audit.service.js";
import type { RequestMeta } from "../auth/auth.service.js";

export type CompanyPublicSearchFn = (
  payload: Omit<InternalCompanySearchRequest, "requestId">,
  correlationId: string
) => Promise<InternalCompanySearchResponse>;

export interface CompanyServiceDeps {
  publicSearchFn?: CompanyPublicSearchFn;
  dnsLookupFn?: DnsLookupFn;
}

const TIER_RANK: Record<CompanyReliabilityTier, number> = {
  UNVERIFIED: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3
};

function matchesOfficialDomain(sourceUrl: string | null | undefined, officialDomain: string | null | undefined): boolean {
  if (!sourceUrl || !officialDomain) {
    return false;
  }
  try {
    const host = new URL(sourceUrl).hostname.toLowerCase();
    const cleanOfficial = officialDomain.toLowerCase().replace(/^\.+/, "");
    return host === cleanOfficial || host.endsWith(`.${cleanOfficial}`);
  } catch {
    return false;
  }
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalizeForHash(parts: Array<string | null | undefined>): string {
  return parts
    .map((p) => (p ?? "").trim().toLowerCase().replace(/\s+/g, " "))
    .join("|");
}

function parseOptionalDate(raw: string | null | undefined): Date | null {
  if (!raw) {
    return null;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  // Reject fabricated future timestamps beyond +24h clock skew
  if (d.getTime() > Date.now() + 86_400_000) {
    return null;
  }
  return d;
}

export function computeEvidenceBasedReliability(params: {
  provenanceType: CompanyIntelligenceOrigin;
  requestedTier?: CompanyReliabilityTier;
  requestedConfidence?: number;
  hasOfficialDomainMatch?: boolean;
  hasPublicationDate?: boolean;
  hasReportedInterviewDate?: boolean;
  hasPublisher?: boolean;
  injectionFlags: string[];
}): { reliabilityTier: CompanyReliabilityTier; confidenceScore: number } {
  let maxTier: CompanyReliabilityTier;
  let evidenceScore: number;

  switch (params.provenanceType) {
    case "OFFICIAL_COMPANY_INFO":
      maxTier = "HIGH";
      evidenceScore =
        0.8 + (params.hasOfficialDomainMatch ? 0.05 : 0) + (params.hasPublicationDate ? 0.05 : 0);
      break;
    case "THIRD_PARTY_ARTICLE":
      maxTier = "MEDIUM";
      evidenceScore =
        0.6 + (params.hasPublisher ? 0.05 : 0) + (params.hasPublicationDate ? 0.05 : 0);
      break;
    case "CANDIDATE_REPORTED":
      maxTier = "LOW";
      evidenceScore =
        0.45 +
        (params.hasReportedInterviewDate ? 0.05 : 0) +
        (params.hasPublicationDate ? 0.05 : 0);
      break;
    case "AI_GENERATED_SUGGESTION":
      maxTier = "UNVERIFIED";
      evidenceScore = 0.35;
      break;
  }

  // Only allow user-supplied metadata to downgrade, NEVER inflate above evidence ceiling
  const effectiveTier =
    params.requestedTier && TIER_RANK[params.requestedTier] < TIER_RANK[maxTier]
      ? params.requestedTier
      : maxTier;

  const baseClamped =
    typeof params.requestedConfidence === "number"
      ? Math.min(evidenceScore, params.requestedConfidence)
      : evidenceScore;

  const penalty = params.injectionFlags.length > 0 ? 0.2 : 0.0;
  const confidenceScore = Number(Math.max(0.1, Math.min(1.0, baseClamped - penalty)).toFixed(4));
  return { reliabilityTier: effectiveTier, confidenceScore };
}

async function resolveCompanyOrThrow(slug: string, db: DbClient = prisma) {
  const company = await db.company.findUnique({ where: { slug } });
  if (!company) {
    throw new NotFoundError(`Company '${slug}' not found`);
  }
  return company;
}

async function resolveRoleIfSpecified(params: {
  companyId: string;
  roleNormalized?: string | null;
  autoCreateTitle?: string;
  isSynthetic?: boolean;
  db?: DbClient;
}) {
  if (!params.roleNormalized) {
    return null;
  }
  const db = params.db ?? prisma;
  const existing = await db.jobRole.findUnique({
    where: {
      companyId_normalizedRole: {
        companyId: params.companyId,
        normalizedRole: params.roleNormalized
      }
    }
  });
  if (existing) {
    return existing;
  }
  if (!params.autoCreateTitle) {
    throw new NotFoundError(
      `Role '${params.roleNormalized}' not found for company '${params.companyId}'`
    );
  }
  return db.jobRole.create({
    data: {
      companyId: params.companyId,
      normalizedRole: params.roleNormalized,
      title: params.autoCreateTitle,
      isSynthetic: params.isSynthetic ?? false
    }
  });
}

async function resolveOrCreateSourceRecord(params: {
  companyId: string;
  officialDomain?: string | null;
  jobRoleId: string | null;
  provenanceType: CompanyIntelligenceOrigin;
  sourceUrl?: string | null;
  sourceTitle?: string | null;
  publisher?: string | null;
  publicationDate?: string | null;
  searchProvider: string;
  rawSnippet: string;
  reliabilityTier?: CompanyReliabilityTier;
  confidenceScore?: number;
  isSynthetic: boolean;
  metadata?: Record<string, unknown>;
  actorUserId: string;
  dnsLookupFn?: DnsLookupFn;
  db?: DbClient;
}) {
  const db = params.db ?? prisma;
  if (params.provenanceType !== "AI_GENERATED_SUGGESTION" && params.sourceUrl) {
    await assertSafePublicUrl(params.sourceUrl, params.dnsLookupFn);
  }
  const { sanitizedText, injectionFlags } = sanitizeUntrustedText(params.rawSnippet);
  const canonicalUrl =
    params.provenanceType !== "AI_GENERATED_SUGGESTION" && params.sourceUrl
      ? canonicalizePublicUrl(params.sourceUrl)
      : null;
  const urlHash = canonicalUrl ? sha256(canonicalUrl) : null;
  const contentHash = sha256(
    normalizeForHash([params.companyId, params.provenanceType, sanitizedText])
  );

  if (urlHash) {
    const byUrl = await db.companySourceDocument.findUnique({
      where: { companyId_urlHash: { companyId: params.companyId, urlHash } }
    });
    if (byUrl) {
      return { status: "SKIPPED_DUPLICATE" as const, source: byUrl };
    }
  }

  const byHash = await db.companySourceDocument.findUnique({
    where: { companyId_contentHash: { companyId: params.companyId, contentHash } }
  });
  if (byHash) {
    return { status: "SKIPPED_DUPLICATE" as const, source: byHash };
  }

  const parsedPubDate =
    params.provenanceType === "AI_GENERATED_SUGGESTION"
      ? null
      : parseOptionalDate(params.publicationDate);

  const { reliabilityTier, confidenceScore } = computeEvidenceBasedReliability({
    provenanceType: params.provenanceType,
    requestedTier: params.reliabilityTier,
    requestedConfidence: params.confidenceScore,
    hasOfficialDomainMatch: matchesOfficialDomain(params.sourceUrl, params.officialDomain),
    hasPublicationDate: parsedPubDate !== null,
    hasPublisher: Boolean(params.publisher),
    injectionFlags
  });

  const cleanTitle =
    params.provenanceType === "AI_GENERATED_SUGGESTION" || !params.sourceTitle
      ? null
      : sanitizeUntrustedText(params.sourceTitle).sanitizedText;

  const created = await db.companySourceDocument.create({
    data: {
      companyId: params.companyId,
      jobRoleId: params.jobRoleId,
      provenanceType: params.provenanceType,
      sourceUrl:
        params.provenanceType === "AI_GENERATED_SUGGESTION"
          ? null
          : (params.sourceUrl ?? null),
      canonicalUrl,
      urlHash,
      sourceTitle: cleanTitle,
      publisher:
        params.provenanceType === "AI_GENERATED_SUGGESTION"
          ? null
          : (params.publisher ?? null),
      searchProvider: params.searchProvider,
      publicationDate: parsedPubDate,
      retrievedAt: new Date(),
      reliabilityTier,
      confidenceScore,
      rawSnippet: params.rawSnippet,
      sanitizedContent: sanitizedText,
      injectionFlags: injectionFlags as Prisma.InputJsonValue,
      contentHash,
      isSynthetic: params.isSynthetic,
      metadata: (params.metadata ?? {}) as Prisma.InputJsonValue,
      ingestedByUserId: params.actorUserId
    }
  });

  return { status: "INGESTED" as const, source: created };
}

export function createCompanyService(deps: CompanyServiceDeps = {}) {
  const publicSearchFn = deps.publicSearchFn ?? searchCompanyPublicSourcesWithAiService;
  const dnsLookupFn = deps.dnsLookupFn;

  return {
    async upsertCompany(params: {
      input: UpsertCompanyRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      await assertSafePublicUrl(params.input.engineeringBlogUrl, dnsLookupFn);
      const company = await prisma.$transaction(async (tx) => {
        const saved = await tx.company.upsert({
          where: { slug: params.input.slug },
          update: {
            name: sanitizeUntrustedText(params.input.name).sanitizedText,
            officialDomain: params.input.officialDomain ?? undefined,
            engineeringBlogUrl: params.input.engineeringBlogUrl ?? undefined,
            isSynthetic: params.input.isSynthetic
          },
          create: {
            slug: params.input.slug,
            name: sanitizeUntrustedText(params.input.name).sanitizedText,
            officialDomain: params.input.officialDomain ?? null,
            engineeringBlogUrl: params.input.engineeringBlogUrl ?? null,
            isSynthetic: params.input.isSynthetic
          }
        });

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "COMPANY_UPSERT",
            resourceType: "Company",
            resourceId: saved.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: { slug: saved.slug, isSynthetic: saved.isSynthetic }
          },
          tx
        );

        return saved;
      });

      return company;
    },

    async searchCompanies(input: CompanySearchRequest) {
      const items = await prisma.company.findMany({
        where: {
          ...(input.includeSynthetic ? {} : { isSynthetic: false }),
          ...(input.query
            ? {
                OR: [
                  { name: { contains: input.query, mode: "insensitive" } },
                  { slug: { contains: input.query, mode: "insensitive" } },
                  { officialDomain: { contains: input.query, mode: "insensitive" } }
                ]
              }
            : {}),
          ...(input.roleQuery
            ? {
                jobRoles: {
                  some: {
                    OR: [
                      { title: { contains: input.roleQuery, mode: "insensitive" } },
                      { normalizedRole: { contains: input.roleQuery, mode: "insensitive" } }
                    ]
                  }
                }
              }
            : {})
        },
        orderBy: [{ isSynthetic: "asc" }, { name: "asc" }],
        take: input.limit,
        include: {
          jobRoles: {
            select: {
              id: true,
              title: true,
              normalizedRole: true,
              department: true,
              isSynthetic: true
            }
          },
          _count: {
            select: {
              sources: true,
              experiences: true,
              reportedQuestions: true,
              interviewRounds: true
            }
          }
        }
      });

      return items;
    },

    async getCompanyBySlug(slug: string) {
      const company = await prisma.company.findUnique({
        where: { slug },
        include: {
          jobRoles: {
            orderBy: { normalizedRole: "asc" }
          },
          interviewRounds: {
            orderBy: { roundOrder: "asc" }
          },
          _count: {
            select: {
              sources: true,
              experiences: true,
              reportedQuestions: true,
              jobDescriptions: true
            }
          }
        }
      });

      if (!company) {
        throw new NotFoundError(`Company '${slug}' not found`);
      }

      const [officialCount, reportedCount, articleCount, aiSuggestionCount] = await Promise.all([
        prisma.companySourceDocument.count({
          where: { companyId: company.id, provenanceType: "OFFICIAL_COMPANY_INFO" }
        }),
        prisma.companySourceDocument.count({
          where: { companyId: company.id, provenanceType: "CANDIDATE_REPORTED" }
        }),
        prisma.companySourceDocument.count({
          where: { companyId: company.id, provenanceType: "THIRD_PARTY_ARTICLE" }
        }),
        prisma.companySourceDocument.count({
          where: { companyId: company.id, provenanceType: "AI_GENERATED_SUGGESTION" }
        })
      ]);

      return {
        ...company,
        provenanceSummary: {
          officialCompanyInfoCount: officialCount,
          candidateReportedCount: reportedCount,
          thirdPartyArticleCount: articleCount,
          aiGeneratedSuggestionCount: aiSuggestionCount
        }
      };
    },

    async upsertRole(params: {
      companySlug: string;
      input: UpsertCompanyRoleRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      const company = await resolveCompanyOrThrow(params.companySlug);
      const sanitizedDescription = params.input.description
        ? sanitizeUntrustedText(params.input.description).sanitizedText
        : null;

      const role = await prisma.$transaction(async (tx) => {
        const saved = await tx.jobRole.upsert({
          where: {
            companyId_normalizedRole: {
              companyId: company.id,
              normalizedRole: params.input.normalizedRole
            }
          },
          update: {
            title: sanitizeUntrustedText(params.input.title).sanitizedText,
            department: params.input.department ?? undefined,
            description: sanitizedDescription ?? undefined,
            expectations: params.input.expectations as Prisma.InputJsonValue,
            isSynthetic: params.input.isSynthetic
          },
          create: {
            companyId: company.id,
            title: sanitizeUntrustedText(params.input.title).sanitizedText,
            normalizedRole: params.input.normalizedRole,
            department: params.input.department ?? null,
            description: sanitizedDescription,
            expectations: params.input.expectations as Prisma.InputJsonValue,
            isSynthetic: params.input.isSynthetic
          }
        });

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "COMPANY_ROLE_UPSERT",
            resourceType: "JobRole",
            resourceId: saved.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: { companySlug: company.slug, normalizedRole: saved.normalizedRole }
          },
          tx
        );

        return saved;
      });

      return role;
    },

    async ingestJobDescription(params: {
      companySlug: string;
      input: IngestJobDescriptionRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      const company = await resolveCompanyOrThrow(params.companySlug);
      const { sanitizedText, injectionFlags } = sanitizeUntrustedText(params.input.content);

      return prisma.$transaction(async (tx) => {
        const role = await resolveRoleIfSpecified({
          companyId: company.id,
          roleNormalized: params.input.roleNormalized,
          autoCreateTitle: params.input.roleTitle ?? params.input.title,
          isSynthetic: params.input.isSynthetic,
          db: tx
        });
        if (!role) {
          throw new NotFoundError("Role resolution failed");
        }

        const contentHash = sha256(
          normalizeForHash([role.id, params.input.provenanceType, sanitizedText])
        );
        const existing = await tx.companyJobDescription.findUnique({
          where: { jobRoleId_contentHash: { jobRoleId: role.id, contentHash } }
        });
        if (existing) {
          return { status: "SKIPPED_DUPLICATE" as const, jobDescription: existing };
        }

        const sourceResult =
          params.input.provenanceType !== "AI_GENERATED_SUGGESTION" && params.input.sourceUrl
            ? await resolveOrCreateSourceRecord({
                companyId: company.id,
                officialDomain: company.officialDomain,
                jobRoleId: role.id,
                provenanceType: params.input.provenanceType,
                sourceUrl: params.input.sourceUrl,
                sourceTitle: params.input.sourceTitle,
                publisher: params.input.publisher,
                publicationDate: params.input.publicationDate,
                searchProvider: "MANUAL_CURATED",
                rawSnippet: params.input.content,
                reliabilityTier: params.input.reliabilityTier,
                confidenceScore: params.input.confidenceScore,
                isSynthetic: params.input.isSynthetic,
                actorUserId: params.actorUserId,
                dnsLookupFn,
                db: tx
              })
            : null;

        const { reliabilityTier, confidenceScore } = computeEvidenceBasedReliability({
          provenanceType: params.input.provenanceType,
          requestedTier: params.input.reliabilityTier,
          requestedConfidence: params.input.confidenceScore,
          hasOfficialDomainMatch: matchesOfficialDomain(params.input.sourceUrl, company.officialDomain),
          hasPublicationDate: parseOptionalDate(params.input.publicationDate) !== null,
          hasPublisher: Boolean(params.input.publisher),
          injectionFlags
        });

        const jd = await tx.companyJobDescription.create({
          data: {
            companyId: company.id,
            jobRoleId: role.id,
            sourceId: sourceResult?.source.id ?? null,
            title: sanitizeUntrustedText(params.input.title).sanitizedText,
            rawContent: params.input.content,
            sanitizedContent: sanitizedText,
            expectations: params.input.expectations as Prisma.InputJsonValue,
            provenanceType: params.input.provenanceType,
            sourceUrl:
              params.input.provenanceType === "AI_GENERATED_SUGGESTION"
                ? null
                : (params.input.sourceUrl ?? null),
            sourceTitle:
              params.input.provenanceType === "AI_GENERATED_SUGGESTION"
                ? null
                : (params.input.sourceTitle ?? null),
            publicationDate:
              params.input.provenanceType === "AI_GENERATED_SUGGESTION"
                ? null
                : parseOptionalDate(params.input.publicationDate),
            retrievedAt: new Date(),
            reliabilityTier,
            confidenceScore,
            injectionFlags: injectionFlags as Prisma.InputJsonValue,
            contentHash,
            isSynthetic: params.input.isSynthetic
          }
        });

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "COMPANY_JD_INGEST",
            resourceType: "CompanyJobDescription",
            resourceId: jd.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: {
              companySlug: company.slug,
              roleNormalized: role.normalizedRole,
              provenanceType: jd.provenanceType,
              injectionFlagCount: injectionFlags.length
            }
          },
          tx
        );

        return { status: "INGESTED" as const, jobDescription: jd };
      });
    },

    async upsertInterviewRound(params: {
      companySlug: string;
      input: UpsertInterviewRoundRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      const company = await resolveCompanyOrThrow(params.companySlug);
      if (params.input.provenanceType !== "AI_GENERATED_SUGGESTION" && params.input.sourceUrl) {
        await assertSafePublicUrl(params.input.sourceUrl, dnsLookupFn);
      }
      const { sanitizedText, injectionFlags } = sanitizeUntrustedText(params.input.description);

      return prisma.$transaction(async (tx) => {
        const role = await resolveRoleIfSpecified({
          companyId: company.id,
          roleNormalized: params.input.roleNormalized,
          db: tx
        });

        const { reliabilityTier } = computeEvidenceBasedReliability({
          provenanceType: params.input.provenanceType,
          requestedTier: params.input.reliabilityTier,
          hasOfficialDomainMatch: matchesOfficialDomain(params.input.sourceUrl, company.officialDomain),
          hasPublicationDate: parseOptionalDate(params.input.publicationDate) !== null,
          injectionFlags
        });

        const roundTitle = sanitizeUntrustedText(params.input.title).sanitizedText;
        const existing = await tx.companyInterviewRound.findFirst({
          where: {
            companyId: company.id,
            jobRoleId: role?.id ?? null,
            roundOrder: params.input.roundOrder,
            title: roundTitle
          }
        });

        const dataPayload = {
          roundType: params.input.roundType,
          typicalDurationMin: params.input.typicalDurationMin ?? null,
          description: sanitizedText,
          focusAreas: params.input.focusAreas as Prisma.InputJsonValue,
          kbDomainHints: params.input.kbDomainHints as Prisma.InputJsonValue,
          provenanceType: params.input.provenanceType,
          sourceUrl:
            params.input.provenanceType === "AI_GENERATED_SUGGESTION"
              ? null
              : (params.input.sourceUrl ?? null),
          sourceTitle:
            params.input.provenanceType === "AI_GENERATED_SUGGESTION"
              ? null
              : (params.input.sourceTitle ?? null),
          publicationDate:
            params.input.provenanceType === "AI_GENERATED_SUGGESTION"
              ? null
              : parseOptionalDate(params.input.publicationDate),
          retrievedAt: new Date(),
          reliabilityTier,
          isSynthetic: params.input.isSynthetic
        };

        const saved = existing
          ? await tx.companyInterviewRound.update({
              where: { id: existing.id },
              data: dataPayload
            })
          : await tx.companyInterviewRound.create({
              data: {
                companyId: company.id,
                jobRoleId: role?.id ?? null,
                roundOrder: params.input.roundOrder,
                title: roundTitle,
                ...dataPayload
              }
            });

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "COMPANY_ROUND_UPSERT",
            resourceType: "CompanyInterviewRound",
            resourceId: saved.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: { companySlug: company.slug, roundType: saved.roundType }
          },
          tx
        );

        return saved;
      });
    },

    async ingestSource(params: {
      companySlug: string;
      input: IngestCompanySourceRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      const company = await resolveCompanyOrThrow(params.companySlug);

      return prisma.$transaction(async (tx) => {
        const role = await resolveRoleIfSpecified({
          companyId: company.id,
          roleNormalized: params.input.roleNormalized,
          db: tx
        });

        const result = await resolveOrCreateSourceRecord({
          companyId: company.id,
          officialDomain: company.officialDomain,
          jobRoleId: role?.id ?? null,
          provenanceType: params.input.provenanceType,
          sourceUrl: params.input.sourceUrl,
          sourceTitle: params.input.sourceTitle,
          publisher: params.input.publisher,
          publicationDate: params.input.publicationDate,
          searchProvider: params.input.searchProvider,
          rawSnippet: params.input.rawSnippet,
          reliabilityTier: params.input.reliabilityTier,
          confidenceScore: params.input.confidenceScore,
          isSynthetic: params.input.isSynthetic,
          metadata: params.input.metadata,
          actorUserId: params.actorUserId,
          dnsLookupFn,
          db: tx
        });

        if (result.status === "INGESTED") {
          await recordAuditLog(
            {
              actorUserId: params.actorUserId,
              actorRole: params.actorRole,
              action: "COMPANY_SOURCE_INGEST",
              resourceType: "CompanySourceDocument",
              resourceId: result.source.id,
              ipAddress: params.meta.ipAddress,
              correlationId: params.meta.correlationId,
              metadata: {
                companySlug: company.slug,
                provenanceType: result.source.provenanceType,
                searchProvider: result.source.searchProvider
              }
            },
            tx
          );
        }

        return result;
      });
    },

    async ingestExperience(params: {
      companySlug: string;
      input: IngestInterviewExperienceRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      const company = await resolveCompanyOrThrow(params.companySlug);
      const { sanitizedText: sanitizedSummary, injectionFlags: summaryFlags } =
        sanitizeUntrustedText(params.input.summary);

      return prisma.$transaction(async (tx) => {
        const role = await resolveRoleIfSpecified({
          companyId: company.id,
          roleNormalized: params.input.roleNormalized,
          db: tx
        });

        const expHash = sha256(
          normalizeForHash([
            company.id,
            params.input.provenanceType,
            params.input.roundType,
            sanitizedSummary
          ])
        );

        const existingExp = await tx.companyInterviewExperience.findUnique({
          where: { companyId_contentHash: { companyId: company.id, contentHash: expHash } },
          include: { reportedQuestions: true }
        });
        if (existingExp) {
          return {
            status: "SKIPPED_DUPLICATE" as const,
            experience: existingExp,
            questionsIngestedCount: 0,
            questionsSkippedCount: existingExp.reportedQuestions.length
          };
        }

        const sourceRes =
          params.input.provenanceType !== "AI_GENERATED_SUGGESTION" && params.input.sourceUrl
            ? await resolveOrCreateSourceRecord({
                companyId: company.id,
                officialDomain: company.officialDomain,
                jobRoleId: role?.id ?? null,
                provenanceType: params.input.provenanceType,
                sourceUrl: params.input.sourceUrl,
                sourceTitle: params.input.sourceTitle,
                publisher: params.input.publisher,
                publicationDate: params.input.publicationDate,
                searchProvider: "MANUAL_CURATED",
                rawSnippet: params.input.summary,
                reliabilityTier: params.input.reliabilityTier,
                confidenceScore: params.input.confidenceScore,
                isSynthetic: params.input.isSynthetic,
                actorUserId: params.actorUserId,
                dnsLookupFn,
                db: tx
              })
            : null;

        const { reliabilityTier, confidenceScore } = computeEvidenceBasedReliability({
          provenanceType: params.input.provenanceType,
          requestedTier: params.input.reliabilityTier,
          requestedConfidence: params.input.confidenceScore,
          hasOfficialDomainMatch: matchesOfficialDomain(params.input.sourceUrl, company.officialDomain),
          hasPublicationDate: parseOptionalDate(params.input.publicationDate) !== null,
          hasReportedInterviewDate: parseOptionalDate(params.input.reportedInterviewDate) !== null,
          hasPublisher: Boolean(params.input.publisher),
          injectionFlags: summaryFlags
        });

        const exp = await tx.companyInterviewExperience.create({
          data: {
            companyId: company.id,
            jobRoleId: role?.id ?? null,
            sourceId: sourceRes?.source.id ?? null,
            roundType: params.input.roundType,
            roundName: params.input.roundName ?? null,
            outcome: params.input.outcome,
            reportedDifficultyLabel: params.input.reportedDifficultyLabel ?? null,
            reportedInterviewDate:
              params.input.provenanceType === "AI_GENERATED_SUGGESTION"
                ? null
                : parseOptionalDate(params.input.reportedInterviewDate),
            publicationDate:
              params.input.provenanceType === "AI_GENERATED_SUGGESTION"
                ? null
                : parseOptionalDate(params.input.publicationDate),
            retrievedAt: new Date(),
            provenanceType: params.input.provenanceType,
            sourceUrl:
              params.input.provenanceType === "AI_GENERATED_SUGGESTION"
                ? null
                : (params.input.sourceUrl ?? null),
            sourceTitle:
              params.input.provenanceType === "AI_GENERATED_SUGGESTION"
                ? null
                : (params.input.sourceTitle ?? null),
            publisher:
              params.input.provenanceType === "AI_GENERATED_SUGGESTION"
                ? null
                : (params.input.publisher ?? null),
            reliabilityTier,
            confidenceScore,
            rawSummary: params.input.summary,
            sanitizedSummary,
            injectionFlags: summaryFlags as Prisma.InputJsonValue,
            contentHash: expHash,
            isSynthetic: params.input.isSynthetic
          }
        });

        let questionsIngestedCount = 0;
        let questionsSkippedCount = 0;
        const createdQuestions = [];

        for (const q of params.input.reportedQuestions) {
          const { sanitizedText: cleanQ, injectionFlags: qFlags } = sanitizeUntrustedText(
            q.questionText
          );
          const qHash = sha256(normalizeForHash([company.id, q.provenanceType, cleanQ]));

          const existingQ = await tx.companyReportedQuestion.findUnique({
            where: {
              companyId_provenanceType_contentHash: {
                companyId: company.id,
                provenanceType: q.provenanceType,
                contentHash: qHash
              }
            }
          });
          if (existingQ) {
            questionsSkippedCount += 1;
            continue;
          }

          if (q.provenanceType !== "AI_GENERATED_SUGGESTION" && q.sourceUrl) {
            await assertSafePublicUrl(q.sourceUrl, dnsLookupFn);
          }
          const qRel = computeEvidenceBasedReliability({
            provenanceType: q.provenanceType,
            requestedTier: q.reliabilityTier,
            requestedConfidence: q.confidenceScore,
            hasOfficialDomainMatch: matchesOfficialDomain(q.sourceUrl, company.officialDomain),
            hasPublicationDate: parseOptionalDate(q.publicationDate) !== null,
            hasReportedInterviewDate: parseOptionalDate(q.reportedInterviewDate) !== null,
            injectionFlags: qFlags
          });

          const row = await tx.companyReportedQuestion.create({
            data: {
              companyId: company.id,
              jobRoleId: role?.id ?? null,
              experienceId: exp.id,
              sourceId:
                q.provenanceType === "AI_GENERATED_SUGGESTION"
                  ? null
                  : (sourceRes?.source.id ?? null),
              questionText: q.questionText,
              sanitizedQuestionText: cleanQ,
              questionCategory: q.questionCategory,
              provenanceType: q.provenanceType,
              sourceUrl:
                q.provenanceType === "AI_GENERATED_SUGGESTION" ? null : (q.sourceUrl ?? null),
              sourceTitle:
                q.provenanceType === "AI_GENERATED_SUGGESTION" ? null : (q.sourceTitle ?? null),
              publicationDate:
                q.provenanceType === "AI_GENERATED_SUGGESTION"
                  ? null
                  : parseOptionalDate(q.publicationDate),
              reportedInterviewDate:
                q.provenanceType === "AI_GENERATED_SUGGESTION"
                  ? null
                  : parseOptionalDate(q.reportedInterviewDate),
              retrievedAt: new Date(),
              reliabilityTier: qRel.reliabilityTier,
              confidenceScore: qRel.confidenceScore,
              injectionFlags: qFlags as Prisma.InputJsonValue,
              kbDomainHints: q.kbDomainHints as Prisma.InputJsonValue,
              contentHash: qHash,
              isSynthetic: q.isSynthetic || params.input.isSynthetic
            }
          });
          createdQuestions.push(row);
          questionsIngestedCount += 1;
        }

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "COMPANY_EXPERIENCE_INGEST",
            resourceType: "CompanyInterviewExperience",
            resourceId: exp.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: {
              companySlug: company.slug,
              provenanceType: exp.provenanceType,
              questionsIngestedCount,
              questionsSkippedCount
            }
          },
          tx
        );

        return {
          status: "INGESTED" as const,
          experience: { ...exp, reportedQuestions: createdQuestions },
          questionsIngestedCount,
          questionsSkippedCount
        };
      });
    },

    async discoverPublicSources(params: {
      companySlug: string;
      input: DiscoverCompanySourcesRequest;
      actorUserId: string;
      actorRole: UserRole;
      meta: RequestMeta;
    }) {
      const company = await resolveCompanyOrThrow(params.companySlug);
      const role = params.input.roleNormalized
        ? await resolveRoleIfSpecified({
            companyId: company.id,
            roleNormalized: params.input.roleNormalized
          })
        : null;

      const searchResult = await publicSearchFn(
        {
          companyName: company.name,
          officialDomain: company.officialDomain,
          roleTitle: params.input.roleTitle ?? role?.title ?? null,
          query: params.input.query,
          maxResults: params.input.maxResults
        },
        params.meta.correlationId ?? crypto.randomUUID()
      );

      return prisma.$transaction(async (tx) => {
        let ingestedCount = 0;
        let skippedDuplicateCount = 0;
        const persistedSources = [];

        for (const hit of searchResult.hits) {
          const res = await resolveOrCreateSourceRecord({
            companyId: company.id,
            officialDomain: company.officialDomain,
            jobRoleId: role?.id ?? null,
            provenanceType: hit.provenanceType,
            sourceUrl: hit.url,
            sourceTitle: hit.title,
            publisher: hit.publisher,
            publicationDate: hit.publicationDate,
            searchProvider: searchResult.providerUsed,
            rawSnippet: hit.snippet || hit.title,
            reliabilityTier: hit.reliabilityTier,
            confidenceScore: hit.confidenceScore,
            isSynthetic: company.isSynthetic,
            metadata: { query: params.input.query, providerRetrievedAt: searchResult.retrievedAt },
            actorUserId: params.actorUserId,
            dnsLookupFn,
            db: tx
          });

          persistedSources.push({ status: res.status, source: res.source });
          if (res.status === "INGESTED") {
            ingestedCount += 1;
          } else {
            skippedDuplicateCount += 1;
          }
        }

        await recordAuditLog(
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            action: "COMPANY_PUBLIC_DISCOVER",
            resourceType: "Company",
            resourceId: company.id,
            ipAddress: params.meta.ipAddress,
            correlationId: params.meta.correlationId,
            metadata: {
              companySlug: company.slug,
              providerUsed: searchResult.providerUsed,
              hitsReturned: searchResult.hits.length,
              ingestedCount,
              skippedDuplicateCount
            }
          },
          tx
        );

        return {
          companySlug: company.slug,
          providerUsed: searchResult.providerUsed,
          retrievedAt: searchResult.retrievedAt,
          hitsReturned: searchResult.hits.length,
          ingestedCount,
          skippedDuplicateCount,
          sources: persistedSources
        };
      });
    },

    async retrieveCompanyIntelligence(input: CompanyRetrieveRequest) {
      const company = input.companySlug
        ? await resolveCompanyOrThrow(input.companySlug)
        : null;
      const role =
        company && input.roleNormalized
          ? await resolveRoleIfSpecified({
              companyId: company.id,
              roleNormalized: input.roleNormalized
            })
          : null;

      const allowedProvenance = input.provenanceTypes
        ? input.includeAiSuggestions
          ? input.provenanceTypes
          : input.provenanceTypes.filter((p) => p !== "AI_GENERATED_SUGGESTION")
        : input.includeAiSuggestions
          ? undefined
          : (["OFFICIAL_COMPANY_INFO", "CANDIDATE_REPORTED", "THIRD_PARTY_ARTICLE"] as const);

      const baseWhere = {
        ...(company ? { companyId: company.id } : {}),
        ...(role ? { jobRoleId: role.id } : {}),
        ...(input.includeSynthetic ? {} : { isSynthetic: false }),
        ...(allowedProvenance ? { provenanceType: { in: [...allowedProvenance] } } : {}),
        ...(input.minConfidence > 0 ? { confidenceScore: { gte: input.minConfidence } } : {})
      };

      const [sources, jobDescriptions, rounds, experiences, reportedQuestions] = await Promise.all([
        prisma.companySourceDocument.findMany({
          where: {
            ...baseWhere,
            ...(input.query
              ? {
                  OR: [
                    { sourceTitle: { contains: input.query, mode: "insensitive" } },
                    { sanitizedContent: { contains: input.query, mode: "insensitive" } }
                  ]
                }
              : {})
          },
          orderBy: [{ confidenceScore: "desc" }, { retrievedAt: "desc" }],
          take: input.limit
        }),
        prisma.companyJobDescription.findMany({
          where: {
            ...baseWhere,
            ...(input.query
              ? {
                  OR: [
                    { title: { contains: input.query, mode: "insensitive" } },
                    { sanitizedContent: { contains: input.query, mode: "insensitive" } }
                  ]
                }
              : {})
          },
          orderBy: [{ confidenceScore: "desc" }, { retrievedAt: "desc" }],
          take: input.limit
        }),
        prisma.companyInterviewRound.findMany({
          where: {
            ...(company ? { companyId: company.id } : {}),
            ...(role ? { jobRoleId: role.id } : {}),
            ...(input.includeSynthetic ? {} : { isSynthetic: false }),
            ...(allowedProvenance ? { provenanceType: { in: [...allowedProvenance] } } : {}),
            ...(input.roundTypes && input.roundTypes.length > 0
              ? { roundType: { in: input.roundTypes } }
              : {})
          },
          orderBy: { roundOrder: "asc" },
          take: input.limit
        }),
        prisma.companyInterviewExperience.findMany({
          where: {
            ...baseWhere,
            ...(input.roundTypes && input.roundTypes.length > 0
              ? { roundType: { in: input.roundTypes } }
              : {}),
            ...(input.query
              ? { sanitizedSummary: { contains: input.query, mode: "insensitive" } }
              : {})
          },
          orderBy: [{ confidenceScore: "desc" }, { retrievedAt: "desc" }],
          take: input.limit
        }),
        prisma.companyReportedQuestion.findMany({
          where: {
            ...baseWhere,
            ...(input.questionCategories && input.questionCategories.length > 0
              ? { questionCategory: { in: input.questionCategories } }
              : {}),
            ...(input.query
              ? { sanitizedQuestionText: { contains: input.query, mode: "insensitive" } }
              : {})
          },
          orderBy: [{ confidenceScore: "desc" }, { retrievedAt: "desc" }],
          take: input.limit
        })
      ]);

      const domainHints = new Set<string>();
      for (const r of rounds) {
        if (Array.isArray(r.kbDomainHints)) {
          for (const d of r.kbDomainHints) {
            if (typeof d === "string" && d.trim()) domainHints.add(d.trim());
          }
        }
      }
      for (const q of reportedQuestions) {
        if (Array.isArray(q.kbDomainHints)) {
          for (const d of q.kbDomainHints) {
            if (typeof d === "string" && d.trim()) domainHints.add(d.trim());
          }
        }
      }

      return {
        company: company ? { id: company.id, slug: company.slug, name: company.name, isSynthetic: company.isSynthetic } : null,
        role: role ? { id: role.id, normalizedRole: role.normalizedRole, title: role.title } : null,
        officialCompanyInfo: {
          jobDescriptions: jobDescriptions.filter(
            (j) => j.provenanceType === "OFFICIAL_COMPANY_INFO"
          ),
          rounds: rounds.filter((r) => r.provenanceType === "OFFICIAL_COMPANY_INFO"),
          sources: sources.filter((s) => s.provenanceType === "OFFICIAL_COMPANY_INFO"),
          questions: reportedQuestions.filter(
            (q) => q.provenanceType === "OFFICIAL_COMPANY_INFO"
          )
        },
        candidateReported: {
          rounds: rounds.filter((r) => r.provenanceType === "CANDIDATE_REPORTED"),
          experiences: experiences.filter((e) => e.provenanceType === "CANDIDATE_REPORTED"),
          sources: sources.filter((s) => s.provenanceType === "CANDIDATE_REPORTED"),
          questions: reportedQuestions.filter(
            (q) => q.provenanceType === "CANDIDATE_REPORTED"
          )
        },
        thirdPartyArticles: {
          jobDescriptions: jobDescriptions.filter(
            (j) => j.provenanceType === "THIRD_PARTY_ARTICLE"
          ),
          rounds: rounds.filter((r) => r.provenanceType === "THIRD_PARTY_ARTICLE"),
          experiences: experiences.filter((e) => e.provenanceType === "THIRD_PARTY_ARTICLE"),
          sources: sources.filter((s) => s.provenanceType === "THIRD_PARTY_ARTICLE"),
          questions: reportedQuestions.filter((q) => q.provenanceType === "THIRD_PARTY_ARTICLE")
        },
        aiGeneratedSuggestions: input.includeAiSuggestions
          ? {
              note: "AI-generated suggestions are unverified heuristics, never real company-reported questions or official facts.",
              jobDescriptions: jobDescriptions.filter(
                (j) => j.provenanceType === "AI_GENERATED_SUGGESTION"
              ),
              rounds: rounds.filter((r) => r.provenanceType === "AI_GENERATED_SUGGESTION"),
              experiences: experiences.filter(
                (e) => e.provenanceType === "AI_GENERATED_SUGGESTION"
              ),
              sources: sources.filter((s) => s.provenanceType === "AI_GENERATED_SUGGESTION"),
              questions: reportedQuestions.filter(
                (q) => q.provenanceType === "AI_GENERATED_SUGGESTION"
              )
            }
          : {
              note: "Excluded unless includeAiSuggestions=true",
              jobDescriptions: [],
              rounds: [],
              experiences: [],
              sources: [],
              questions: []
            },
        kbBridgeHints: {
          suggestedDomainSlugs: Array.from(domainHints),
          futureIntegrationNote:
            "Use suggestedDomainSlugs to query /api/v1/kb/retrieve in Phase 4B+ without mixing company intelligence into the CSE KB."
        }
      };
    }
  };
}
