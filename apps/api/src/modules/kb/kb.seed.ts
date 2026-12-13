import { prisma } from "../../lib/prisma.js";

export interface CoreKbDomainSeed {
  slug: string;
  name: string;
  description: string;
}

export const CORE_CSE_DOMAINS: readonly CoreKbDomainSeed[] = [
  {
    slug: "dsa",
    name: "Data Structures and Algorithms",
    description: "Arrays, trees, graphs, dynamic programming, greedy algorithms, and complexity analysis."
  },
  {
    slug: "dbms",
    name: "Database Management Systems",
    description: "Relational algebra, indexing, B+ trees, query optimization, transactions, and ACID isolation."
  },
  {
    slug: "os",
    name: "Operating Systems",
    description: "Processes, threads, scheduling, synchronization, deadlocks, virtual memory, and file systems."
  },
  {
    slug: "computer-networks",
    name: "Computer Networks",
    description: "OSI/TCP-IP layers, routing, congestion control, DNS, HTTP/TLS, and socket fundamentals."
  },
  {
    slug: "oop",
    name: "Object-Oriented Programming",
    description: "Encapsulation, inheritance, polymorphism, SOLID principles, and object design patterns."
  },
  {
    slug: "software-engineering",
    name: "Software Engineering",
    description: "SDLC, testing strategies, modularity, CI/CD, maintainability, and architecture trade-offs."
  },
  {
    slug: "computer-architecture",
    name: "Computer Architecture",
    description: "CPU pipelines, caches, memory hierarchy, ISA, branch prediction, and multicore coherence."
  },
  {
    slug: "programming-languages",
    name: "Programming Languages",
    description: "Type systems, memory management, garbage collection, closures, concurrency models, and compilation."
  }
] as const;

export async function ensureCoreKbDomains() {
  for (const domain of CORE_CSE_DOMAINS) {
    await prisma.kbDomain.upsert({
      where: { slug: domain.slug },
      update: {
        name: domain.name,
        description: domain.description,
        isCore: true
      },
      create: {
        slug: domain.slug,
        name: domain.name,
        description: domain.description,
        isCore: true
      }
    });
  }
}
