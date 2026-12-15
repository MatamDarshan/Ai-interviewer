import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getEnv } from "../config/env.js";
import { hashPassword } from "../lib/crypto.js";
import { prisma } from "../lib/prisma.js";
import { ensureCoreKbDomains } from "../modules/kb/kb.seed.js";

const RESUME_TEXT = `Jordan Rivera
Backend engineer with 6 years of experience building distributed systems.
Skills: Python, TypeScript, SQL, PostgreSQL, Redis, Docker, Kubernetes, AWS.
Experience:
- Acme Cloud: Designed a transactional outbox with PostgreSQL SELECT FOR UPDATE SKIP LOCKED and idempotency keys.
- Acme Cloud: Built a Redis-backed rate limiter handling 50k requests per second with exponential backoff.
Projects:
- Project Atlas: Built a FastAPI service using PostgreSQL and Redis; reduced p99 latency by 40%.
- Project Beacon: Implemented Kubernetes deployments with Docker and AWS and added observability.`;

const evidence = (text: string) => ({
  label: text.slice(0, 80),
  detail: text,
  evidenceExcerpt: text,
  evidenceVerified: true,
  confidence: 0.95
});

const explicitData = {
  education: [],
  skills: [
    evidence("Skills: Python, TypeScript, SQL, PostgreSQL, Redis, Docker, Kubernetes, AWS."),
    evidence("Built a Redis-backed rate limiter handling 50k requests per second with exponential backoff.")
  ],
  programmingLanguages: [evidence("Skills: Python, TypeScript, SQL, PostgreSQL, Redis, Docker, Kubernetes, AWS.")],
  experience: [
    evidence(
      "Designed a transactional outbox with PostgreSQL SELECT FOR UPDATE SKIP LOCKED and idempotency keys."
    )
  ],
  projects: [
    {
      name: "Project Atlas",
      summary: "FastAPI service using PostgreSQL and Redis; reduced p99 latency by 40%.",
      technologies: ["Python", "FastAPI", "PostgreSQL", "Redis"],
      technicalConceptsExplicit: ["latency optimisation"],
      technicalConceptsInferred: [],
      evidenceExcerpt:
        "Project Atlas: Built a FastAPI service using PostgreSQL and Redis; reduced p99 latency by 40%.",
      evidenceVerified: true,
      confidence: 0.95
    }
  ],
  technologies: [
    evidence("Skills: Python, TypeScript, SQL, PostgreSQL, Redis, Docker, Kubernetes, AWS.")
  ],
  certifications: [],
  achievements: []
};

const claims = [
  {
    claimType: "PROJECT" as const,
    sourceType: "EXPLICITLY_STATED" as const,
    statement:
      "Designed a transactional outbox with PostgreSQL SELECT FOR UPDATE SKIP LOCKED and idempotency keys.",
    evidenceExcerpt:
      "Acme Cloud: Designed a transactional outbox with PostgreSQL SELECT FOR UPDATE SKIP LOCKED and idempotency keys.",
    technicalConcepts: ["transactional outbox", "row-level locking", "idempotency"],
    verificationPriority: "HIGH" as const,
    probingAngles: [
      "Why did you choose an outbox over two-phase commit?",
      "How did you bound WAL growth and replay volume?"
    ]
  },
  {
    claimType: "PROJECT" as const,
    sourceType: "EXPLICITLY_STATED" as const,
    statement:
      "Built a Redis-backed rate limiter handling 50k requests per second with exponential backoff.",
    evidenceExcerpt:
      "Acme Cloud: Built a Redis-backed rate limiter handling 50k requests per second with exponential backoff.",
    technicalConcepts: ["rate limiting", "Redis", "backoff"],
    verificationPriority: "HIGH" as const,
    probingAngles: ["How did you avoid thundering herds?", "What happens during a Redis partition?"]
  },
  {
    claimType: "PROJECT" as const,
    sourceType: "EXPLICITLY_STATED" as const,
    statement:
      "Built a FastAPI service using PostgreSQL and Redis; reduced p99 latency by 40%.",
    evidenceExcerpt:
      "Project Atlas: Built a FastAPI service using PostgreSQL and Redis; reduced p99 latency by 40%.",
    technicalConcepts: ["FastAPI", "PostgreSQL", "Redis", "p99 latency"],
    verificationPriority: "MEDIUM" as const,
    probingAngles: ["Which query plans changed?", "How did you measure p99 under load?"]
  }
];

function nonProductionDefault(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`${name} must be set in production`);
  }
  return fallback;
}

async function main() {
  const env = getEnv();
  const adminEmail = z
    .string()
    .email()
    .parse(nonProductionDefault("ADMIN_BOOTSTRAP_EMAIL", "admin@demo.local").toLowerCase());
  const adminPassword = nonProductionDefault("ADMIN_BOOTSTRAP_PASSWORD", "AdminDemo!2345");
  const candidateEmail = z
    .string()
    .email()
    .parse(nonProductionDefault("DEMO_CANDIDATE_EMAIL", "candidate@demo.local").toLowerCase());
  const candidatePassword = nonProductionDefault("DEMO_CANDIDATE_PASSWORD", "CandidateDemo!2345");

  await ensureCoreKbDomains();

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: { role: "ADMIN", isActive: true },
    create: {
      email: adminEmail,
      passwordHash: await hashPassword(adminPassword),
      role: "ADMIN",
      isActive: true
    }
  });

  const candidateUser = await prisma.user.upsert({
    where: { email: candidateEmail },
    update: { role: "CANDIDATE", isActive: true },
    create: {
      email: candidateEmail,
      passwordHash: await hashPassword(candidatePassword),
      role: "CANDIDATE",
      isActive: true
    }
  });

  const candidate = await prisma.candidateProfile.upsert({
    where: { userId: candidateUser.id },
    update: {
      fullName: "Jordan Rivera",
      yearsExperience: 6,
      targetRoles: ["Backend Engineer", "Software Engineer"] as Prisma.InputJsonValue,
      deletedAt: null
    },
    create: {
      userId: candidateUser.id,
      fullName: "Jordan Rivera",
      yearsExperience: 6,
      targetRoles: ["Backend Engineer", "Software Engineer"] as Prisma.InputJsonValue
    }
  });

  await prisma.candidateConsent.deleteMany({ where: { candidateId: candidate.id, sessionId: null } });
  await prisma.candidateConsent.createMany({
    data: (["MICROPHONE_STREAMING", "TRANSCRIPT_RETENTION", "DATA_PROCESSING"] as const).map(
      (consentType) => ({ candidateId: candidate.id, consentType, granted: true })
    )
  });

  const sha256 = crypto.createHash("sha256").update(RESUME_TEXT).digest("hex");
  const existingResume = await prisma.resume.findFirst({
    where: { candidateId: candidate.id, deletedAt: null },
    orderBy: { createdAt: "desc" }
  });
  const resumeData = {
    candidateId: candidate.id,
    originalFilename: "jordan-rivera-demo-resume.pdf",
    storageKey: "",
    sha256,
    mimeType: "application/pdf",
    fileSizeBytes: Buffer.byteLength(RESUME_TEXT),
    scanStatus: "CLEAN" as const,
    parseStatus: "COMPLETED" as const,
    isActive: true,
    extractedText: RESUME_TEXT,
    extractedProfile: explicitData as Prisma.InputJsonValue,
    injectionFlags: [] as Prisma.InputJsonValue,
    parseError: null,
    parsedAt: new Date(),
    expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
  };
  const resume = existingResume
    ? await prisma.resume.update({ where: { id: existingResume.id }, data: resumeData })
    : await prisma.resume.create({ data: resumeData });

  await prisma.resumeAnalysis.upsert({
    where: { resumeId: resume.id },
    update: {
      summary:
        "Backend engineer with 6 years of distributed-systems experience across PostgreSQL, Redis, FastAPI, Kubernetes, and AWS.",
      explicitData: explicitData as Prisma.InputJsonValue,
      inferredInsights: [] as Prisma.InputJsonValue,
      providerUsed: "mock",
      modelUsed: "deterministic-mock-v1",
      promptVersion: "resume-v1"
    },
    create: {
      resumeId: resume.id,
      summary:
        "Backend engineer with 6 years of distributed-systems experience across PostgreSQL, Redis, FastAPI, Kubernetes, and AWS.",
      explicitData: explicitData as Prisma.InputJsonValue,
      inferredInsights: [] as Prisma.InputJsonValue,
      providerUsed: "mock",
      modelUsed: "deterministic-mock-v1",
      promptVersion: "resume-v1"
    }
  });

  await prisma.resumeClaim.deleteMany({ where: { resumeId: resume.id } });
  await prisma.resumeClaim.createMany({
    data: claims.map((claim) => ({
      resumeId: resume.id,
      claimType: claim.claimType,
      sourceType: claim.sourceType,
      statement: claim.statement,
      evidenceExcerpt: claim.evidenceExcerpt,
      evidenceVerified: true,
      confidenceScore: 0.95,
      technicalConcepts: claim.technicalConcepts as Prisma.InputJsonValue,
      verificationPriority: claim.verificationPriority,
      probingAngles: claim.probingAngles as Prisma.InputJsonValue
    }))
  });

  const company = await prisma.company.upsert({
    where: { slug: "demo-acme-cloud" },
    update: { name: "Acme Cloud", isSynthetic: true },
    create: { slug: "demo-acme-cloud", name: "Acme Cloud", isSynthetic: true }
  });

  await prisma.jobRole.upsert({
    where: { companyId_normalizedRole: { companyId: company.id, normalizedRole: "backend-engineer" } },
    update: { title: "Backend Engineer", isSynthetic: true },
    create: {
      companyId: company.id,
      title: "Backend Engineer",
      normalizedRole: "backend-engineer",
      department: "Platform Engineering",
      description:
        "Build reliable distributed backend services with PostgreSQL, Redis, and Kubernetes; own latency and correctness trade-offs.",
      expectations: {
        seniority: "mid-senior",
        focusAreas: ["distributed systems", "databases", "API design", "observability"]
      } as Prisma.InputJsonValue,
      isSynthetic: true
    }
  });

  console.log("Demo seed complete.");
  console.log(`  Admin:     ${admin.email}`);
  console.log(`  Candidate: ${candidateUser.email}`);
  console.log(`  Company:   ${company.name} (${company.slug}) / backend-engineer`);
  console.log(`  Resume:    ${resume.id} (${claims.length} verified demo claims)`);
  console.log(`  Retention: resume expires ${resume.expiresAt.toISOString()}`);
  console.log(`  Env:       ${env.NODE_ENV}`);
}

main()
  .catch((err) => {
    console.error("Demo seed failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
