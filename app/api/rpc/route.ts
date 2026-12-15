import { NextRequest, NextResponse } from "next/server";
import { admitRequest, clientIpFromHeaders, rateLimitHeaders } from "@/lib/rate-limit";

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

type RpcItem = { jsonrpc: "2.0"; id: number | string; method: string; params?: unknown[] };

function validParams({ method, params = [] }: RpcItem) {
  if (!Array.isArray(params)) return false;
  const [a, b] = params;
  const hash = typeof a === "string" && /^0x[\da-f]{64}$/i.test(a);
  const block = (x: unknown) => typeof x === "string" && /^(latest|pending|safe|finalized|earliest|0x[\da-f]+)$/i.test(x);
  switch (method) {
    case "eth_getBalance":
    case "eth_getCode":
      return params.length === 2 && typeof a === "string" && /^0x[\da-f]{40}$/i.test(a) && block(b);
    case "eth_call":
    case "eth_estimateGas":
      return !!a && typeof a === "object" && !Array.isArray(a) &&
        (params.length === 1 || (params.length === 2 && block(b)));
    case "eth_getBlockByNumber":
      return params.length === 2 && block(a) && typeof b === "boolean";
    case "zks_getL1BatchDetails":
      return params.length === 1 && typeof a === "number" && Number.isSafeInteger(a) && a >= 0;
    case "zks_getL2ToL1LogProof":
      return hash && (params.length === 1 || (params.length === 2 && typeof b === "number" && Number.isSafeInteger(b) && b >= 0));
    case "eth_getTransactionReceipt":
    case "eth_getTransactionByHash":
    case "zks_getTransactionDetails":
      return params.length === 1 && hash;
    default:
      return params.length === 0;
  }
}

function parseAllowedItems(body: unknown): { items: RpcItem[]; isBatch: boolean } | null {
  const isBatch = Array.isArray(body);
  const raw = isBatch ? body : [body];
  if (raw.length === 0 || raw.length > MAX_BATCH_ITEMS) return null;
  const ids = new Set();
  for (const item of raw) {
    if (item?.jsonrpc !== "2.0" || !ALLOWED_METHODS.has(item.method) ||
        !(typeof item.id === "string" || Number.isSafeInteger(item.id)) ||
        ids.has(item.id) || !validParams(item)) return null;
    ids.add(item.id);
  }
  return { items: raw, isBatch };
}

function isSameOrigin(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.get("origin");
  return origin !== null && origin === req.nextUrl.origin;
}

async function readBody(req: NextRequest) {
  const reader = req.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_BODY_BYTES) {
      void reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

function validStaticResult(method: string, result: unknown) {
  if (method === "eth_chainId") return result === "0xab5";
  if (method === "zks_L1ChainId") return result === "0x1";
  if (method !== "zks_getBridgeContracts") return true;
  const data = result as Record<string, unknown> | null;
  return ["l1SharedDefaultBridge", "l2SharedDefaultBridge"].every(key => {
    const value = data?.[key];
    return typeof value === "string" && /^0x[\da-f]{40}$/i.test(value) && BigInt(value) !== 0n;
  });
}

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Cross-origin RPC requests are not allowed." }, { status: 403 });
  }

  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "RPC payload too large." }, { status: 413 });
  }

  let rawText: string | null;
  try {
    rawText = await readBody(req);
  } catch {
    return NextResponse.json({ error: "Could not read request body." }, { status: 400 });
  }
  if (rawText === null) {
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
        { headers: { "x-cache": "HIT", "Cache-Control": "no-store" } },
      );
    }
  }

  const ip = clientIpFromHeaders(req.headers);
  const cost = parsed.items.length;

  const limit = await admitRequest({
    bucket: "rpc", identifier: ip, limit: IP_LIMIT_PER_MIN,
    globalLimit: GLOBAL_LIMIT_PER_MIN, windowMs: WINDOW_MS, cost,
  });
  const rlHeaders = rateLimitHeaders(limit);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Try again shortly." },
      { status: 429, headers: rlHeaders },
    );
  }

  const upstream = process.env.ABSTRACT_RPC_URL || "https://api.mainnet.abs.xyz";
  try {
    const res = await fetch(upstream, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error("Upstream unavailable");
    const payload = await res.json();
    const rows = parsed.isBatch ? payload : [payload];
    if (!Array.isArray(rows) || rows.length !== parsed.items.length) throw new Error("Invalid RPC response");
    const requests = new Map(parsed.items.map(item => [item.id, item]));
    const replies = rows.map(row => {
      const item = requests.get(row?.id);
      if (!item || row.jsonrpc !== "2.0") throw new Error("Invalid RPC response");
      requests.delete(item.id);
      const envelope = { jsonrpc: "2.0", id: item.id };
      if (row.error) {
        const code = Number.isSafeInteger(row.error.code) ? row.error.code : -32603;
        return { ...envelope, error: { code, message: "Abstract RPC call failed" } };
      }
      if (!("result" in row) || !validStaticResult(item.method, row.result)) throw new Error("Invalid result");
      if (!parsed.isBatch && STATIC_METHODS.has(item.method))
        staticCache.set(item.method, { at: Date.now(), result: row.result });
      return { ...envelope, result: row.result };
    });
    return NextResponse.json(parsed.isBatch ? replies : replies[0], {
      headers: { ...rlHeaders, "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "Upstream Abstract RPC request failed." },
      { status: 502, headers: rlHeaders },
    );
  }
}
