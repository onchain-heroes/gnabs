import Redis from "ioredis";

export type UpstashConfig = { url: string; token: string };

let tcpClient: Redis | null = null;
let tcpUnavailable = false;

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
  return (await res.json()) as Array<{ result?: unknown }>;
}

export function getTcpRedis(): Redis | null {
  if (tcpUnavailable) return null;
  if (tcpClient) return tcpClient;
  const url = process.env.REDIS_URL || "redis://127.0.0.1:6379";
  tcpClient = new Redis(url, {
    maxRetriesPerRequest: 1,
    connectTimeout: 1500,
    lazyConnect: true,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  tcpClient.on("error", () => {
    tcpUnavailable = true;
  });
  return tcpClient;
}

export function markTcpRedisUnavailable() {
  tcpUnavailable = true;
}
