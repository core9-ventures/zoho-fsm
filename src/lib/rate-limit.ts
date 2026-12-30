import "server-only";
import { TooManyRequestsError } from "./errors";

/**
 * Fixed-window in-memory limiter. Good for a single instance; swap for a Postgres/Redis
 * store when running several app instances.
 */
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

export type RateLimitOptions = { key: string; limit: number; windowMs: number };

export function rateLimit({ key, limit, windowMs }: RateLimitOptions) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
  } else if (++bucket.count > limit) {
    throw new TooManyRequestsError();
  }

  // Opportunistic clean-up so the map doesn't grow forever.
  if (buckets.size > 10_000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
}

/** Starts the count again, for example after the right password. */
export const forgive = (key: string) => void buckets.delete(key);

/**
 * The caller's address. Nginx writes X-Real-IP itself. X-Forwarded-For only gets the real address added at the end:
 * everything before it was sent by the caller, who could invent a new address for every guess.
 */
export const clientIp = (headers: Headers) =>
  headers.get("x-real-ip")?.trim() || headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
