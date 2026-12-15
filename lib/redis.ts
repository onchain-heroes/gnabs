import Redis from "ioredis";

export type UpstashConfig = { url: string; token: string };

let tcpClient: Redis | null = null;
let connecting: Promise<Redis | null> | null = null;
let retryAfter = 0;

export function getUpstashConfig(): UpstashConfig | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) return { url: url.replace(/\/$/, ""), token };
  return null;
}

export async function upstashPipeline(
  config: UpstashConfig,
  commands: Array<Array<string | number>>,
): Promise<Array<{ result?: unknown }>> {
  const res = await fetch(`${config.url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) throw new Error(`Upstash ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length !== commands.length ||
      rows.some(row => !row || typeof row !== "object" || "error" in row || !("result" in row))) {
    throw new Error("Redis pipeline failed");
  }
  return rows;
}

function startCooldown(client: Redis) {
  // A late command failure or end event must not evict a replacement connection.
  if (tcpClient !== client) return;
  tcpClient = null;
  retryAfter = Date.now() + 5000;
  client.disconnect();
}

export async function runRedisCommand<T>(command: (client: Redis) => Promise<T>): Promise<T | null> {
  const client = await getTcpRedis();
  if (!client) return null;
  try {
    return await command(client);
  } catch (error) {
    // ioredis rejects timed-out commands without necessarily closing the connection.
    if (error instanceof Error && error.message.startsWith("Command timed out")) startCooldown(client);
    throw error;
  }
}

export async function getTcpRedis(): Promise<Redis | null> {
  if (Date.now() < retryAfter) return null;
  if (tcpClient?.status === "ready") return tcpClient;
  if (connecting) return connecting;
  const url = process.env.REDIS_URL || "redis://127.0.0.1:6379";
  const client = new Redis(url, {
    maxRetriesPerRequest: 1,
    connectTimeout: 1500,
    commandTimeout: 2500,
    lazyConnect: true,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  client.on("error", () => {
    // connect() and individual commands reject on failure.
  });
  client.on("end", () => startCooldown(client));
  connecting = client.connect().then(() => {
    tcpClient = client;
    retryAfter = 0;
    return client;
  }).catch(() => {
    retryAfter = Date.now() + 5000;
    client.disconnect();
    return null;
  }).finally(() => {
    connecting = null;
  });
  return connecting;
}
