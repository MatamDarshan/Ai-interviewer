import { PrismaClient } from "@prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var __prismaClient__: PrismaClient | undefined;
}

export const prisma =
  globalThis.__prismaClient__ ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"]
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__prismaClient__ = prisma;
}

export async function checkPostgresHealth(): Promise<{ status: "healthy" | "unhealthy"; latencyMs: number; detail?: string }> {
  const start = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: "healthy", latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    return {
      status: "unhealthy",
      latencyMs: Math.round(performance.now() - start),
      detail: err instanceof Error ? err.message : "Unknown PostgreSQL error"
    };
  }
}
