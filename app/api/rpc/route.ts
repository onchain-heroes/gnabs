import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, clientIpFromHeaders, rateLimitHeaders } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16_384;
const MAX_BATCH_ITEMS = 15;
const IP_LIMIT_PER_MIN = 120;
const GLOBAL_LIMIT_PER_MIN = 2_000;
const WINDOW_MS = 60_000;

const ALLOWED_METHODS = new Set([
  "eth_blockNumber",
  "eth_call",
  "eth_chainId",
  "eth_estimateGas",
  "eth_gasPrice",
  "eth_getBalance",
  "eth_getBlockByNumber",
  "eth_getCode",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "zks_L1ChainId",
  "zks_getBridgeContracts",
  "zks_getL1BatchDetails",
  "zks_getL2ToL1LogProof",
  "zks_getTransactionDetails",
]);

const STATIC_METHODS = new Set(["eth_chainId", "zks_L1ChainId", "zks_getBridgeContracts"]);
const STATIC_CACHE_TTL_MS = 60 * 60 * 1000;

const staticCache = new Map<string, { at: number; result: unknown }>();

type RpcItem = { jsonrpc?: string; id?: unknown; method: string; params?: unknown };

function parseAllowedItems(body: unknown): { items: RpcItem[]; isBatch: boolean } | null {
  const isBatch = Array.isArray(body);
  const raw = isBatch ? body : [body];
  if (raw.length === 0 || raw.length > MAX_BATCH_ITEMS) return null;
  for (const item of raw) {
    if (
      !item ||
      typeof item !== "object" ||
      typeof (item as { method?: unknown }).method !== "string" ||
      !ALLOWED_METHODS.has((item as { method: string }).method)
    ) {
      return null;
    }
  }
  return { items: raw as RpcItem[], isBatch };
}

function isSameOrigin(req: NextRequest): boolean {
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "same-site" && secFetchSite !== "none") {
    return false;
  }
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = req.headers.get("host");
  if (!host) return true;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Cross-origin RPC requests are not allowed." }, { status: 403 });
  }

  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "RPC payload too large." }, { status: 413 });
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return NextResponse.json({ error: "Could not read request body." }, { status: 400 });
  }
  if (rawText.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "RPC payload too large." }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ error: "Invalid JSON-RPC payload." }, { status: 400 });
  }

  const parsed = parseAllowedItems(body);
  if (!parsed) {
    return NextResponse.json({ error: "RPC method or batch size not allowed." }, { status: 403 });
  }

  // Serve single immutable static RPC methods directly from memory without spending quota or hitting upstream.
  if (!parsed.isBatch && STATIC_METHODS.has(parsed.items[0].method)) {
    const item = parsed.items[0];
    const hit = staticCache.get(item.method);
    if (hit && Date.now() - hit.at < STATIC_CACHE_TTL_MS) {
      return NextResponse.json(
        { jsonrpc: "2.0", id: item.id ?? null, result: hit.result },
        { headers: { "x-cache": "HIT" } },
      );
    }
  }

  const ip = clientIpFromHeaders(req.headers);
  const cost = parsed.items.length;

  const [ipLimit, globalLimit] = await Promise.all([
    checkRateLimit({
      bucket: "rpc:ip",
      identifier: ip,
      limit: IP_LIMIT_PER_MIN,
      windowMs: WINDOW_MS,
      cost,
    }),
    checkRateLimit({
      bucket: "rpc:global",
      identifier: "all",
      limit: GLOBAL_LIMIT_PER_MIN,
      windowMs: WINDOW_MS,
      cost,
    }),
  ]);

  const rlHeaders = rateLimitHeaders(ipLimit);
  if (!ipLimit.allowed || !globalLimit.allowed) {
    const retryAfter = String(
      !ipLimit.allowed ? ipLimit.retryAfterSec : globalLimit.retryAfterSec,
    );
    return NextResponse.json(
      { error: "Rate limit exceeded. Try again shortly." },
      { status: 429, headers: { ...rlHeaders, "Retry-After": retryAfter } },
    );
  }

  const upstream = process.env.ABSTRACT_RPC_URL || "https://api.mainnet.abs.xyz";
  try {
    const res = await fetch(upstream, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawText,
      signal: AbortSignal.timeout(12_000),
    });
    const text = await res.text();

    if (res.ok && !parsed.isBatch && STATIC_METHODS.has(parsed.items[0].method)) {
      try {
        const json = JSON.parse(text) as { result?: unknown };
        if (json.result !== undefined) {
          staticCache.set(parsed.items[0].method, { at: Date.now(), result: json.result });
        }
      } catch {
        /* Ignore non-JSON upstream body */
      }
    }

    return new NextResponse(text, {
      status: res.status,
      headers: { ...rlHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "Upstream Abstract RPC request failed." },
      { status: 502, headers: rlHeaders },
    );
  }
}
