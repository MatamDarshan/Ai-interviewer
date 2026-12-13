import { QdrantClient } from "@qdrant/js-client-rest";
import { getEnv } from "../config/env.js";

let qdrantInstance: QdrantClient | null = null;

export function getQdrantClient(): QdrantClient {
  if (!qdrantInstance) {
    const env = getEnv();
    qdrantInstance = new QdrantClient({
      url: env.QDRANT_URL,
      apiKey: env.QDRANT_API_KEY || undefined,
      checkCompatibility: false
    });
  }
  return qdrantInstance;
}

export async function checkQdrantHealth(): Promise<{ status: "healthy" | "unhealthy"; latencyMs: number; detail?: string }> {
  const start = performance.now();
  try {
    const client = getQdrantClient();
    await client.getCollections();
    return { status: "healthy", latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    return {
      status: "unhealthy",
      latencyMs: Math.round(performance.now() - start),
      detail: err instanceof Error ? err.message : "Unknown Qdrant error"
    };
  }
}
