import { getEnv } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { ensureCoreKbDomains } from "../modules/kb/kb.seed.js";

async function main() {
  getEnv();
  await ensureCoreKbDomains();
  const count = await prisma.kbDomain.count({ where: { isCore: true } });
  console.log(`Seeded core CSE Knowledge Base domains: ${count}`);
}

main()
  .catch((err) => {
    console.error("KB seed failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
