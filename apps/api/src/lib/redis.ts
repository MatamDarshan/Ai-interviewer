import { Redis } from "ioredis";
import { getEnv } from "../config/env.js";

let redisInstance: Redis | null = null;

export function getRedisClient(): Redis {
  if (!redisInstance) {
    const env = getEnv();
    redisInstance = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true
    });
  }
  return redisInstance;
}

export async function checkRedisHealth(): Promise<{ status: "healthy" | "unhealthy"; latencyMs: number; detail?: string }> {
  const start = performance.now();
  try {
    const redis = getRedisClient();
    if (redis.status === "wait") {
      await redis.connect();
    }
    const pong = await redis.ping();
    if (pong !== "PONG") {
      return {
        status: "unhealthy",
        latencyMs: Math.round(performance.now() - start),
        detail: `Unexpected PING reply: ${pong}`
      };
    }
    return { status: "healthy", latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    return {
      status: "unhealthy",
      latencyMs: Math.round(performance.now() - start),
      detail: err instanceof Error ? err.message : "Unknown Redis error"
    };
  }
}

export async function closeRedisClient(): Promise<void> {
  if (redisInstance) {
    await redisInstance.quit();
    redisInstance = null;
  }
}
