import type { Address } from "viem";
import { getTcpRedis, getUpstashConfig, upstashPipeline } from "./redis";

const KEY_PREFIX = "gnabs:portal:username:v2:";
const PORTAL_API = "https://backend.portal.abs.xyz/api/user/address";

export type UsernameCacheStore = {
  mget(keys: string[]): Promise<Array<string | null>>;
  set(key: string, value: string, ttl: number): Promise<void>;
};

const memoryFallback = new Map<string, { value: string; expires: number }>();

function cacheUsername(key: string, value: string, ttl: number) {
  if (memoryFallback.size >= 2000) memoryFallback.delete(memoryFallback.keys().next().value!);
  memoryFallback.set(key, { value, expires: Date.now() + ttl });
}

function cachedUsername(key: string) {
  const entry = memoryFallback.get(key);
  return entry && entry.expires > Date.now() ? entry.value : null;
}
const inflight = new Map<string, Promise<string | null>>();

function defaultStore(): UsernameCacheStore {
  const upstash = getUpstashConfig();
  if (upstash) {
    return {
      async mget(keys) {
        if (!keys.length) return [];
        try {
          const rows = await upstashPipeline(
            upstash,
            keys.map((k) => ["GET", k]),
          );
          return rows.map((r, i) =>
            typeof r?.result === "string" ? r.result : cachedUsername(keys[i]),
          );
        } catch {
          return keys.map(cachedUsername);
        }
      },
      async set(key, value, ttl) {
        cacheUsername(key, value, ttl);
        try {
          await upstashPipeline(upstash, [["SET", key, value, "PX", ttl]]);
        } catch {
          /* Keep in-memory cache populated */
        }
      },
    };
  }

  return {
    async mget(keys) {
      if (!keys.length) return [];
      const redis = await getTcpRedis();
      if (!redis) return keys.map(cachedUsername);
      try {
        const vals = await redis.mget(...keys);
        return vals.map((v, i) => v ?? cachedUsername(keys[i]));
      } catch {
        return keys.map(cachedUsername);
      }
    },
    async set(key, value, ttl) {
      cacheUsername(key, value, ttl);
      const redis = await getTcpRedis();
      if (!redis) return;
      try {
        await redis.set(key, value, "PX", ttl);
      } catch {
        // The bounded local entry remains available.
      }
    },
  };
}

export function parseCachedUsername(raw: string | null): { hit: boolean; username: string | null } {
  if (raw === null) return { hit: false, username: null };
  try {
    const parsed = JSON.parse(raw) as { username?: unknown };
    return {
      hit: true,
      username: typeof parsed.username === "string" && parsed.username.trim() ? parsed.username.trim() : null,
    };
  } catch {
    return { hit: false, username: null };
  }
}

export function extractPortalUsername(address: string, payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const user = (payload as { user?: { name?: unknown } }).user;
  if (!user || typeof user.name !== "string") return null;
  const trimmed = user.name.trim();
  if (!trimmed || trimmed.toLowerCase() === address.toLowerCase()) return null;
  return trimmed;
}

async function fetchOneUsername(
  address: string,
  store: UsernameCacheStore,
  fetchFn: typeof fetch,
): Promise<string | null> {
  const lower = address.toLowerCase();
  const key = KEY_PREFIX + lower;

  const existing = inflight.get(lower);
  if (existing) return existing;

  const task = (async () => {
    try {
      const res = await fetchFn(`${PORTAL_API}/${address}`, {
        signal: AbortSignal.timeout(4000),
      });
      if (res.status === 404) {
        await store.set(key, JSON.stringify({ username: null }), 300_000);
        return null;
      }
      if (!res.ok) {
        // Transient error (429 / 5xx): do not cache so a later request can retry.
        return null;
      }
      const body: unknown = await res.json();
      const username = extractPortalUsername(address, body);
      await store.set(key, JSON.stringify({ username }), username ? 3_600_000 : 300_000);
      return username;
    } catch {
      return null;
    } finally {
      inflight.delete(lower);
    }
  })();

  inflight.set(lower, task);
  return task;
}

async function mapPool<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

export async function getPortalUsernames(
  addresses: readonly Address[],
  opts?: { store?: UsernameCacheStore; fetchFn?: typeof fetch },
): Promise<Record<string, string | null>> {
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))];
  if (unique.length === 0) return {};

  const store = opts?.store ?? defaultStore();
  const fetchFn = opts?.fetchFn ?? fetch;
  const keys = unique.map((a) => KEY_PREFIX + a);
  const cached = await store.mget(keys);

  const result: Record<string, string | null> = {};
  const misses: string[] = [];

  unique.forEach((lower, i) => {
    const parsed = parseCachedUsername(cached[i] ?? null);
    if (parsed.hit) {
      result[lower] = parsed.username;
    } else {
      misses.push(lower);
    }
  });

  if (misses.length > 0) {
    const fetched = await mapPool(misses, 8, (addr) => fetchOneUsername(addr, store, fetchFn));
    misses.forEach((lower, i) => {
      result[lower] = fetched[i];
    });
  }

  return result;
}
