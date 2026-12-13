import { PasswordSchema } from "@interviewer/shared-contracts";
import { z } from "zod";
import { getEnv } from "../config/env.js";
import { hashPassword } from "../lib/crypto.js";
import { prisma } from "../lib/prisma.js";
import { recordAuditLog } from "../modules/audit/audit.service.js";

async function main() {
  getEnv();
  const emailRaw = process.env.ADMIN_BOOTSTRAP_EMAIL;
  const passwordRaw = process.env.ADMIN_BOOTSTRAP_PASSWORD;

  if (!emailRaw || !passwordRaw) {
    throw new Error(
      "Set ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD in .env or environment before running admin:bootstrap"
    );
  }

  const email = z.string().email().parse(emailRaw.trim().toLowerCase());
  const password = PasswordSchema.parse(passwordRaw);
  const passwordHash = await hashPassword(password);

  const user = await prisma.user.upsert({
    where: { email },
    update: {
      passwordHash,
      role: "ADMIN",
      isActive: true
    },
    create: {
      email,
      passwordHash,
      role: "ADMIN",
      isActive: true
    },
    select: { id: true, email: true, role: true }
  });

  await recordAuditLog({
    actorUserId: user.id,
    actorRole: "ADMIN",
    action: "ADMIN_BOOTSTRAP",
    resourceType: "user",
    resourceId: user.id,
    metadata: { email: user.email }
  });

  console.log(`Admin user ready: ${user.email} (${user.id})`);
}

main()
  .catch((err) => {
    console.error("Admin bootstrap failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
