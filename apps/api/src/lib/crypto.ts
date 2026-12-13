import crypto from "node:crypto";
import argon2 from "argon2";
import { SignJWT, jwtVerify } from "jose";
import type { UserRole } from "@interviewer/shared-contracts";

export interface AccessTokenClaims {
  userId: string;
  email: string;
  role: UserRole;
  jti: string;
  exp: number;
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1
  });
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(48).toString("base64url");
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export function hashIpAddress(ip: string | undefined, secret: string): string | null {
  if (!ip) {
    return null;
  }
  return crypto.createHmac("sha256", secret).update(ip, "utf8").digest("hex");
}

export async function signAccessToken(params: {
  userId: string;
  email: string;
  role: UserRole;
  jti: string;
  secret: string;
  ttlSec: number;
}): Promise<string> {
  const key = new TextEncoder().encode(params.secret);
  return new SignJWT({
    email: params.email,
    role: params.role
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(params.userId)
    .setJti(params.jti)
    .setIssuedAt()
    .setExpirationTime(`${params.ttlSec}s`)
    .sign(key);
}

export async function verifyAccessToken(
  token: string,
  secret: string
): Promise<AccessTokenClaims> {
  const key = new TextEncoder().encode(secret);
  const { payload } = await jwtVerify(token, key, {
    algorithms: ["HS256"]
  });

  if (
    typeof payload.sub !== "string" ||
    typeof payload.email !== "string" ||
    typeof payload.role !== "string" ||
    typeof payload.jti !== "string" ||
    typeof payload.exp !== "number"
  ) {
    throw new Error("Malformed access token claims");
  }

  return {
    userId: payload.sub,
    email: payload.email,
    role: payload.role as UserRole,
    jti: payload.jti,
    exp: payload.exp
  };
}
