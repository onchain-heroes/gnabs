import { createHash } from "node:crypto";
import { getUpstashConfig, runRedisCommand, upstashPipeline } from "./redis";

const HLL_KEY = "gnabs:visitors:hll";
const VIEWS_KEY = "gnabs:visitors:views";
const READ_CACHE_TTL_MS = 15_000;
const MEMORY_SET_MAX = 50_000;

export type VisitorStats = {
  visitors: number;
  visits: number;
};

export type VisitorStore = {
  record(fingerprint: string): Promise<VisitorStats>;
  read(): Promise<VisitorStats>;
};

const memoryVisitors = new Set<string>();
let memoryVisits = 0;
let readCache: { expiresAt: number; stats: VisitorStats } | null = null;

export function createMemoryVisitorStore(): VisitorStore {
  const seen = new Set<string>();
  let total = 0;
  return {
    async record(fingerprint) {
      if (seen.size < MEMORY_SET_MAX) seen.add(fingerprint);
      total += 1;
      return { visitors: seen.size, visits: total };
    },
    async read() {
      return { visitors: seen.size, visits: total };
    },
  };
}

function memoryRecord(fingerprint: string): VisitorStats {
  if (memoryVisitors.size < MEMORY_SET_MAX) memoryVisitors.add(fingerprint);
  memoryVisits += 1;
  return { visitors: memoryVisitors.size, visits: memoryVisits };
}

function memoryRead(): VisitorStats {
  return { visitors: memoryVisitors.size, visits: memoryVisits };
}

export function hashVisitor(ip: string, userAgent: string): string {
  const salt = process.env.VISITOR_SALT || "gnabs-visitor-v1";
  const normalizedIp = ip.trim().toLowerCase() || "local";
  const normalizedUa = userAgent.trim().slice(0, 200) || "unknown";
  return createHash("sha256")
    .update(`${salt}:${normalizedIp}:${normalizedUa}`)
    .digest("hex")
    .slice(0, 24);
}

function parseNonNegativeInt(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
}

const defaultStore: VisitorStore = {
  async record(fingerprint) {
    const upstash = getUpstashConfig();
    if (upstash) {
      try {
        const rows = await upstashPipeline(upstash, [
          ["PFADD", HLL_KEY, fingerprint],
          ["INCR", VIEWS_KEY],
          ["PFCOUNT", HLL_KEY],
        ]);
        const visits = parseNonNegativeInt(rows[1]?.result);
        const visitors = Math.max(parseNonNegativeInt(rows[2]?.result), visits > 0 ? 1 : 0);
        return { visitors, visits };
      } catch {
        return memoryRecord(fingerprint);
      }
    }

    try {
      const result = await runRedisCommand(async (redis) => {
        const pipe = redis.pipeline();
        pipe.pfadd(HLL_KEY, fingerprint);
        pipe.incr(VIEWS_KEY);
        pipe.pfcount(HLL_KEY);
        const rows = await pipe.exec();
        if (!rows || rows.some(([err]) => err)) throw new Error("Redis pipeline failed");
        const visits = parseNonNegativeInt(rows[1]?.[1]);
        const visitors = Math.max(parseNonNegativeInt(rows[2]?.[1]), visits > 0 ? 1 : 0);
        return { visitors, visits };
      });
      if (result !== null) return result;
    } catch {
      // fall back to in-memory counter
    }
    return memoryRecord(fingerprint);
  },

  async read() {
    const upstash = getUpstashConfig();
    if (upstash) {
      try {
        const rows = await upstashPipeline(upstash, [
          ["PFCOUNT", HLL_KEY],
          ["GET", VIEWS_KEY],
        ]);
        const visitors = parseNonNegativeInt(rows[0]?.result);
        const visits = parseNonNegativeInt(rows[1]?.result);
        return { visitors, visits };
      } catch {
        return memoryRead();
      }
    }

    try {
      const result = await runRedisCommand(async (redis) => {
        const pipe = redis.pipeline();
        pipe.pfcount(HLL_KEY);
        pipe.get(VIEWS_KEY);
        const rows = await pipe.exec();
        if (!rows || rows.some(([err]) => err)) throw new Error("Redis pipeline failed");
        return {
          visitors: parseNonNegativeInt(rows[0]?.[1]),
          visits: parseNonNegativeInt(rows[1]?.[1]),
        };
      });
      if (result !== null) return result;
    } catch {
      // fall back to in-memory counter
    }
    return memoryRead();
  },
};

export async function recordVisit(
  ip: string,
  userAgent: string,
  store: VisitorStore = defaultStore,
): Promise<VisitorStats> {
  const fingerprint = hashVisitor(ip, userAgent);
  const stats = await store.record(fingerprint);
  if (store === defaultStore) {
    readCache = { expiresAt: Date.now() + READ_CACHE_TTL_MS, stats };
  }
  return stats;
}

export async function getVisitorStats(store: VisitorStore = defaultStore): Promise<VisitorStats> {
  if (store === defaultStore && readCache && readCache.expiresAt > Date.now()) {
    return readCache.stats;
  }
  const stats = await store.read();
  if (store === defaultStore) {
    readCache = { expiresAt: Date.now() + READ_CACHE_TTL_MS, stats };
  }
  return stats;
}
