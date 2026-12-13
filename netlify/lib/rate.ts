import { tooManyRequests } from "./errors";

/**
 * Small fixed-window limiter used by the Vite dev server and as an in-function
 * guard. Netlify's own `config.rateLimit` protects distributed production
 * traffic at the edge; this layer keeps local development and a single warm
 * function honest without another database round-trip per request.
 */
type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let lastSweep = 0;

export type RateResult = {
  ok: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateResult {
  if (now - lastSweep > 60_000) {
    lastSweep = now;
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
  }

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, remaining: limit - 1, retryAfterSeconds: Math.ceil(windowMs / 1000) };
  }

  existing.count += 1;
  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  return {
    ok: existing.count <= limit,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSeconds,
  };
}

export function clientAddress(request: Request): string {
  const platform = request.headers.get("x-nf-client-connection-ip");
  if (platform) return platform.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "local";
}

export function enforceRateLimit(
  request: Request,
  scope: string,
  limit: number,
  windowMs = 60_000,
): void {
  const key = `${scope}:${clientAddress(request)}`;
  const result = rateLimit(key, limit, windowMs);
  if (result.ok) return;
  throw tooManyRequests(
    "Too many requests. Wait a moment and try again.",
    `Try again in about ${result.retryAfterSeconds} seconds.`,
  );
}

/** Tests call this between suites so one request budget does not leak. */
export function resetRateLimits(): void {
  buckets.clear();
  lastSweep = 0;
}
