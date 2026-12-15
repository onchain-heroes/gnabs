import { getTcpRedis, getUpstashConfig, markTcpRedisUnavailable, upstashPipeline } from "./redis";

const RATE_PREFIX = "gnabs:rl:";

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSec: number;
};

export type RateLimitStore = {
  increment(key: string, cost: number, windowMs: number): Promise<{ count: number; ttlMs: number }>;
};

const memoryBuckets = new Map<string, { count: number; expiresAt: number }>();

function pruneMemory(now: number) {
  if (memoryBuckets.size < 2000) return;
  for (const [k, v] of memoryBuckets.entries()) {
    if (v.expiresAt <= now) memoryBuckets.delete(k);
  }
}

export function createMemoryRateLimitStore(): RateLimitStore {
  const local = new Map<string, { count: number; expiresAt: number }>();
  return {
    async increment(key, cost, windowMs) {
      const now = Date.now();
      const existing = local.get(key);
      if (!existing || existing.expiresAt <= now) {
        const entry = { count: cost, expiresAt: now + windowMs };
        local.set(key, entry);
        return { count: cost, ttlMs: windowMs };
      }
      existing.count += cost;
      return { count: existing.count, ttlMs: Math.max(1, existing.expiresAt - now) };
    },
  };
}

function memoryIncrement(key: string, cost: number, windowMs: number) {
  const now = Date.now();
  pruneMemory(now);
  const existing = memoryBuckets.get(key);
  if (!existing || existing.expiresAt <= now) {
    memoryBuckets.set(key, { count: cost, expiresAt: now + windowMs });
    return { count: cost, ttlMs: windowMs };
  }
  existing.count += cost;
  return { count: existing.count, ttlMs: Math.max(1, existing.expiresAt - now) };
}

function defaultRateLimitStore(): RateLimitStore {
  const upstash = getUpstashConfig();
  if (upstash) {
    return {
      async increment(key, cost, windowMs) {
        try {
          const rows = await upstashPipeline(upstash, [
            ["INCRBY", key, cost],
            ["PTTL", key],
          ]);
          const count = Number(rows[0]?.result ?? cost);
          let ttlMs = Number(rows[1]?.result ?? -1);
          if (ttlMs < 0) {
            await upstashPipeline(upstash, [["PEXPIRE", key, windowMs]]);
            ttlMs = windowMs;
          }
          return { count, ttlMs };
        } catch {
          return memoryIncrement(key, cost, windowMs);
        }
      },
    };
  }

  return {
    async increment(key, cost, windowMs) {
      const redis = getTcpRedis();
      if (!redis) return memoryIncrement(key, cost, windowMs);
      try {
        if (redis.status === "wait") await redis.connect();
        const count = await redis.incrby(key, cost);
        let ttlMs = await redis.pttl(key);
        if (ttlMs < 0) {
          await redis.pexpire(key, windowMs);
          ttlMs = windowMs;
        }
        return { count, ttlMs };
      } catch {
        markTcpRedisUnavailable();
        return memoryIncrement(key, cost, windowMs);
      }
    },
  };
}

export function clientIpFromHeaders(headers: Pick<Headers, "get">): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim() || headers.get("cf-connecting-ip")?.trim();
  return realIp || "local";
}

export async function checkRateLimit({
  bucket,
  identifier,
  limit,
  windowMs,
  cost = 1,
  store,
}: {
  bucket: string;
  identifier: string;
  limit: number;
  windowMs: number;
  cost?: number;
  store?: RateLimitStore;
}): Promise<RateLimitResult> {
  const safeCost = Math.max(1, Math.floor(cost));
  const key = `${RATE_PREFIX}${bucket}:${identifier}`;
  const backend = store ?? defaultRateLimitStore();
  const { count, ttlMs } = await backend.increment(key, safeCost, windowMs);
  const now = Date.now();
  const allowed = count <= limit;
  const remaining = Math.max(0, limit - count);
  const resetAt = Math.ceil((now + ttlMs) / 1000);
  const retryAfterSec = Math.max(1, Math.ceil(ttlMs / 1000));
  return { allowed, limit, remaining, resetAt, retryAfterSec };
}

export function rateLimitHeaders(res: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(res.limit),
    "X-RateLimit-Remaining": String(res.remaining),
    "X-RateLimit-Reset": String(res.resetAt),
  };
  if (!res.allowed) headers["Retry-After"] = String(res.retryAfterSec);
  return headers;
}
