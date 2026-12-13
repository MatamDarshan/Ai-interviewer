import type { NextFunction, Request, Response } from "express";
import { logger } from "../lib/logger.js";
import { getRedisClient } from "../lib/redis.js";

export interface RateLimitStore {
  increment(key: string, windowSec: number): Promise<{ count: number; ttlSec: number }>;
}

export class RedisRateLimitStore implements RateLimitStore {
  async increment(key: string, windowSec: number): Promise<{ count: number; ttlSec: number }> {
    const redis = getRedisClient();
    if (redis.status === "wait") {
      await redis.connect();
    }
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, windowSec);
    }
    const ttl = await redis.ttl(key);
    return { count, ttlSec: ttl > 0 ? ttl : windowSec };
  }
}

export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { count: number; expiresAtMs: number }>();

  async increment(key: string, windowSec: number): Promise<{ count: number; ttlSec: number }> {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.expiresAtMs <= now) {
      this.buckets.set(key, { count: 1, expiresAtMs: now + windowSec * 1000 });
      return { count: 1, ttlSec: windowSec };
    }
    existing.count += 1;
    const ttlSec = Math.max(1, Math.ceil((existing.expiresAtMs - now) / 1000));
    return { count: existing.count, ttlSec };
  }
}

export interface RateLimiterOptions {
  keyPrefix: string;
  windowSec: number;
  maxRequests: number;
  store?: RateLimitStore;
  disabled?: boolean;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const store = options.store ?? new RedisRateLimitStore();

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (options.disabled) {
      next();
      return;
    }

    const clientKey = `${options.keyPrefix}:${req.ip || "unknown"}`;
    try {
      const { count, ttlSec } = await store.increment(clientKey, options.windowSec);
      const remaining = Math.max(0, options.maxRequests - count);
      res.setHeader("X-RateLimit-Limit", String(options.maxRequests));
      res.setHeader("X-RateLimit-Remaining", String(remaining));

      if (count > options.maxRequests) {
        res.setHeader("Retry-After", String(ttlSec));
        res.status(429).json({
          error: {
            code: "RATE_LIMITED",
            message: "Too many requests. Please try again later.",
            correlationId: req.correlationId
          }
        });
        return;
      }
      next();
    } catch (err) {
      // Fail open on transient Redis outage while logging warning
      logger.warn({ err, keyPrefix: options.keyPrefix }, "Rate limiter store unavailable");
      next();
    }
  };
}
