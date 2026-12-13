import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { unauthorized } from "./errors";

const CREW_TOKEN_BYTES = 32;
const ACCESS_TOKEN_BYTES = 18;

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function tokenMatches(token: string, storedHash: string): boolean {
  return safeEqual(hashToken(token), storedHash);
}

export function newCrewToken(): { token: string; hash: string } {
  const token = randomBytes(CREW_TOKEN_BYTES).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function newAccessToken(): string {
  return randomBytes(ACCESS_TOKEN_BYTES).toString("base64url").slice(0, 24);
}

export function crewTokenFromRequest(request: Request): string | null {
  const header = request.headers.get("x-crew-token");
  if (header && header.trim().length > 0) return header.trim();
  const authorization = request.headers.get("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    const token = authorization.slice("bearer ".length).trim();
    if (token.length > 0) return token;
  }
  return null;
}

export function requireCrewToken(request: Request): string {
  const token = crewTokenFromRequest(request);
  if (!token) {
    throw unauthorized("Missing crew token. Open the console from the link that created it.");
  }
  return token;
}

export function bearerTokenFromRequest(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (!authorization?.toLowerCase().startsWith("bearer ")) return null;
  const token = authorization.slice("bearer ".length).trim();
  return token.length > 0 ? token : null;
}
