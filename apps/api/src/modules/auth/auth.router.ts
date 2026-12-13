import { Router, type Request, type Response } from "express";
import {
  LoginRequestSchema,
  RefreshRequestSchema,
  RegisterRequestSchema
} from "@interviewer/shared-contracts";
import { getEnv } from "../../config/env.js";
import { verifyAccessToken } from "../../lib/crypto.js";
import { UnauthorizedError } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";
import { createRateLimiter, type RateLimitStore } from "../../middleware/rateLimiter.js";
import {
  getCurrentUser,
  listActiveSessions,
  loginUser,
  logoutAllSessions,
  logoutSession,
  refreshSession,
  registerCandidate,
  revokeUserSessionById,
  type RequestMeta
} from "./auth.service.js";

export const REFRESH_COOKIE_NAME = "rt_session";

function extractMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip,
    userAgent: req.header("user-agent"),
    correlationId: req.correlationId
  };
}

function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  const env = getEnv();
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/v1/auth",
    expires: expiresAt
  });
}

function clearRefreshCookie(res: Response): void {
  const env = getEnv();
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/v1/auth"
  });
}

export interface AuthRouterOptions {
  rateLimitStore?: RateLimitStore;
  disableRateLimit?: boolean;
}

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const router = Router();

  const authRateLimiter = createRateLimiter({
    keyPrefix: "rl:auth",
    windowSec: 60,
    maxRequests: 20,
    store: options.rateLimitStore,
    disabled: options.disableRateLimit
  });

  router.post("/register", authRateLimiter, async (req, res, next) => {
    try {
      const parsed = RegisterRequestSchema.parse(req.body);
      const result = await registerCandidate(parsed, extractMeta(req));
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
      res.status(201).json(result.session);
    } catch (err) {
      next(err);
    }
  });

  router.post("/login", authRateLimiter, async (req, res, next) => {
    try {
      const parsed = LoginRequestSchema.parse(req.body);
      const result = await loginUser(parsed, extractMeta(req));
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
      res.status(200).json(result.session);
    } catch (err) {
      next(err);
    }
  });

  router.post("/refresh", authRateLimiter, async (req, res, next) => {
    try {
      const body = RefreshRequestSchema.parse(req.body ?? {});
      const cookieToken =
        typeof req.cookies?.[REFRESH_COOKIE_NAME] === "string"
          ? req.cookies[REFRESH_COOKIE_NAME]
          : undefined;
      const rawToken = cookieToken || body.refreshToken;
      if (!rawToken) {
        throw new UnauthorizedError("Missing refresh token", "MISSING_REFRESH_TOKEN");
      }

      const result = await refreshSession(rawToken, extractMeta(req));
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
      res.status(200).json(result.session);
    } catch (err) {
      clearRefreshCookie(res);
      next(err);
    }
  });

  router.post("/logout", async (req, res, next) => {
    try {
      const rawRefreshToken =
        typeof req.cookies?.[REFRESH_COOKIE_NAME] === "string"
          ? req.cookies[REFRESH_COOKIE_NAME]
          : typeof req.body?.refreshToken === "string"
            ? req.body.refreshToken
            : undefined;

      let authContext;
      const authHeader = req.header("authorization");
      if (authHeader?.startsWith("Bearer ")) {
        try {
          const claims = await verifyAccessToken(
            authHeader.slice(7).trim(),
            getEnv().JWT_ACCESS_SECRET
          );
          authContext = {
            userId: claims.userId,
            role: claims.role,
            jti: claims.jti,
            exp: claims.exp
          };
        } catch {
          // Ignore expired/invalid access token during logout
        }
      }

      await logoutSession({
        rawRefreshToken,
        authContext,
        meta: extractMeta(req)
      });
      clearRefreshCookie(res);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.post("/logout-all", requireAuth, async (req, res, next) => {
    try {
      await logoutAllSessions({
        userId: req.auth!.userId,
        role: req.auth!.role,
        jti: req.auth!.jti,
        exp: req.auth!.exp,
        meta: extractMeta(req)
      });
      clearRefreshCookie(res);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.get("/me", requireAuth, async (req, res, next) => {
    try {
      const data = await getCurrentUser(req.auth!.userId);
      res.status(200).json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get("/sessions", requireAuth, async (req, res, next) => {
    try {
      const sessions = await listActiveSessions(req.auth!.userId);
      res.status(200).json({ sessions });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/sessions/:sessionId", requireAuth, async (req, res, next) => {
    try {
      await revokeUserSessionById({
        userId: req.auth!.userId,
        role: req.auth!.role,
        sessionId: String(req.params.sessionId),
        meta: extractMeta(req)
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
