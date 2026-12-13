import type { NextFunction, Request, Response } from "express";
import type { UserRole } from "@interviewer/shared-contracts";
import { getEnv } from "../config/env.js";
import { verifyAccessToken } from "../lib/crypto.js";
import { ForbiddenError, UnauthorizedError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { getRedisClient } from "../lib/redis.js";

export interface AuthContext {
  userId: string;
  email: string;
  role: UserRole;
  jti: string;
  exp: number;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export interface AuthMiddlewareDeps {
  isTokenRevoked?: (jti: string) => Promise<boolean>;
  findActiveUser?: (userId: string) => Promise<{ id: string; email: string; role: UserRole; isActive: boolean } | null>;
}

async function defaultIsTokenRevoked(jti: string): Promise<boolean> {
  try {
    const redis = getRedisClient();
    if (redis.status === "wait") {
      await redis.connect();
    }
    const val = await redis.get(`revoked:jti:${jti}`);
    return val === "1";
  } catch {
    return false;
  }
}

async function defaultFindActiveUser(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, role: true, isActive: true }
  });
}

export function createRequireAuth(deps: AuthMiddlewareDeps = {}) {
  const isTokenRevoked = deps.isTokenRevoked ?? defaultIsTokenRevoked;
  const findActiveUser = deps.findActiveUser ?? defaultFindActiveUser;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const authHeader = req.header("authorization");
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        throw new UnauthorizedError("Missing Bearer access token");
      }

      const token = authHeader.slice(7).trim();
      if (!token) {
        throw new UnauthorizedError("Empty Bearer access token");
      }

      const env = getEnv();
      let claims;
      try {
        claims = await verifyAccessToken(token, env.JWT_ACCESS_SECRET);
      } catch {
        throw new UnauthorizedError("Invalid or expired access token", "INVALID_TOKEN");
      }

      if (await isTokenRevoked(claims.jti)) {
        throw new UnauthorizedError("Access token has been revoked", "TOKEN_REVOKED");
      }

      const user = await findActiveUser(claims.userId);
      if (!user || !user.isActive) {
        throw new UnauthorizedError("Account is inactive or no longer exists", "ACCOUNT_INACTIVE");
      }

      req.auth = {
        userId: user.id,
        email: user.email,
        role: user.role,
        jti: claims.jti,
        exp: claims.exp
      };

      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireAuth = createRequireAuth();

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError("Authentication required"));
      return;
    }
    if (!allowedRoles.includes(req.auth.role)) {
      next(new ForbiddenError(`Requires one of roles: ${allowedRoles.join(", ")}`));
      return;
    }
    next();
  };
}
