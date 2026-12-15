import { isIP } from "node:net";
import { getTcpRedis, getUpstashConfig, upstashPipeline } from "./redis";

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

// Initialize the expiry atomically, including for old counters without a TTL.
const incrementScript = `
local count = redis.call("INCRBY", KEYS[1], ARGV[1])
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  ttl = tonumber(ARGV[2])
  redis.call("PEXPIRE", KEYS[1], ttl)
end
return {count, ttl}
`;

const defaultStore: RateLimitStore = {
  async increment(key, cost, windowMs) {
    try {
      const upstash = getUpstashConfig();
      let pair: unknown;
      if (upstash) {
        const [row] = await upstashPipeline(upstash, [["EVAL", incrementScript, 1, key, cost, windowMs]]);
        pair = row.result;
      } else {
        const redis = await getTcpRedis();
        if (!redis) return memoryIncrement(key, cost, windowMs);
        pair = await redis.eval(incrementScript, 1, key, cost, windowMs);
      }
      if (!Array.isArray(pair) || !Number.isSafeInteger(pair[0]) || !Number.isSafeInteger(pair[1]))
        throw new Error("Invalid counter response");
      return { count: pair[0], ttlMs: pair[1] };
    } catch {
      return memoryIncrement(key, cost, windowMs);
    }
  },
};

export function clientIpFromHeaders(headers: Pick<Headers, "get">): string {
  // Assumes one trusted ingress overwrites or appends the connecting IP.
  const ip = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()
    || headers.get("x-real-ip")?.trim();
  return ip && isIP(ip) ? ip : "local";
}

export async function admitRequest({
  bucket, globalLimit, ...opts
}: Parameters<typeof checkRateLimit>[0] & { globalLimit: number }) {
  const client = await checkRateLimit({ ...opts, bucket: bucket + ":ip" });
  if (!client.allowed) return client;
  const global = await checkRateLimit({
    ...opts, bucket: bucket + ":global", identifier: "all", limit: globalLimit,
  });
  return global.allowed ? client : global;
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
  const backend = store ?? defaultStore;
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
