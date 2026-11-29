/**
 * A small fixed-window rate limiter (web audit O-1), in memory per instance. It bounds abuse of one
 * instance cheaply; the database-backed daily caps (lib/reservation.ts) are the hard limits on
 * anything that costs money. Configured by JEBI_RATE_LIMIT* (lib/config.ts). Keys are hashed-free
 * strings like "claim:ip:1.2.3.4"; the table is swept so it cannot grow without bound.
 */
export interface Limiter {
  /** Counts one hit; true when it is within `limit` per `windowMs`. */
  hit(key: string, limit: number, windowMs?: number): { ok: boolean; retryAfter: number };
  size(): number;
}

export function createLimiter(now: () => number = () => Date.now(), maxKeys = 50_000): Limiter {
  const buckets = new Map<string, { start: number; count: number; windowMs: number }>();
  let lastSweep = now();
  const sweep = (t: number) => {
    if (t - lastSweep < 30_000 && buckets.size < maxKeys) return;
    lastSweep = t;
    for (const [k, b] of buckets) if (t - b.start >= b.windowMs) buckets.delete(k);
    // Still full (a flood of distinct keys): drop the oldest half rather than grow.
    if (buckets.size >= maxKeys) {
      const keys = [...buckets.keys()].slice(0, Math.ceil(buckets.size / 2));
      for (const k of keys) buckets.delete(k);
    }
  };
  return {
    hit(key, limit, windowMs = 60_000) {
      const t = now();
      sweep(t);
      const b = buckets.get(key);
      if (!b || t - b.start >= windowMs) {
        buckets.set(key, { start: t, count: 1, windowMs });
        return { ok: limit > 0, retryAfter: limit > 0 ? 0 : Math.ceil(windowMs / 1000) };
      }
      b.count++;
      return { ok: b.count <= limit, retryAfter: Math.max(1, Math.ceil((b.start + windowMs - t) / 1000)) };
    },
    size: () => buckets.size,
  };
}

const g = globalThis as unknown as { jebiLimiter?: Limiter };
/** The process-wide limiter. */
export const limiter: Limiter = g.jebiLimiter ?? (g.jebiLimiter = createLimiter());
