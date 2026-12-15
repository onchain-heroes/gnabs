import { NextResponse, type NextRequest } from "next/server";
import { getBalances, type BalancesResponse } from "@/lib/balances";
import { parseAddresses } from "@/lib/parse";
import { checkRateLimit, clientIpFromHeaders, rateLimitHeaders } from "@/lib/rate-limit";
import { MAX_WALLETS } from "@/lib/tokens";

export const dynamic = "force-dynamic";

const BALANCES_LIMIT_PER_MIN = 30;
const BALANCES_WINDOW_MS = 60_000;
const RESPONSE_CACHE_TTL_MS = 10_000;

const responseCache = new Map<string, { at: number; data: BalancesResponse }>();

function pruneResponseCache(now: number) {
  if (responseCache.size < 200) return;
  for (const [k, v] of responseCache.entries()) {
    if (now - v.at >= RESPONSE_CACHE_TTL_MS) responseCache.delete(k);
  }
}

export async function GET(req: NextRequest) {
  const ip = clientIpFromHeaders(req.headers);
  const rl = await checkRateLimit({
    bucket: "balances",
    identifier: ip,
    limit: BALANCES_LIMIT_PER_MIN,
    windowMs: BALANCES_WINDOW_MS,
  });
  const rlHeaders = rateLimitHeaders(rl);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a few seconds and try again." },
      { status: 429, headers: rlHeaders },
    );
  }

  const raw = req.nextUrl.searchParams.getAll("address").join(",");
  const { addresses, invalid, tooMany } = parseAddresses(raw);

  if (invalid.length > 0) {
    return NextResponse.json(
      { error: `Not a valid address: ${invalid.slice(0, 5).join(", ")}` },
      { status: 400, headers: rlHeaders },
    );
  }
  if (tooMany) {
    return NextResponse.json(
      { error: `At most ${MAX_WALLETS} wallets per request` },
      { status: 400, headers: rlHeaders },
    );
  }
  if (addresses.length === 0) {
    return NextResponse.json(
      { error: "Pass at least one ?address=0x..." },
      { status: 400, headers: rlHeaders },
    );
  }

  const fresh = req.nextUrl.searchParams.get("fresh") === "1";
  const cacheKey = [...addresses].map((a) => a.toLowerCase()).sort().join(",");
  const now = Date.now();
  const cached = !fresh ? responseCache.get(cacheKey) : undefined;
  if (cached && now - cached.at < RESPONSE_CACHE_TTL_MS) {
    // Reorder cached wallets to match caller's requested order.
    const byAddr = new Map(cached.data.wallets.map((w) => [w.address.toLowerCase(), w]));
    const ordered = addresses.map((a) => byAddr.get(a.toLowerCase())!).filter(Boolean);
    if (ordered.length === addresses.length) {
      return NextResponse.json(
        { ...cached.data, wallets: ordered },
        {
          headers: {
            ...rlHeaders,
            "cache-control": "s-maxage=15, stale-while-revalidate=30",
            "x-cache": "HIT",
          },
        },
      );
    }
  }

  try {
    const data = await getBalances(addresses);
    pruneResponseCache(now);
    responseCache.set(cacheKey, { at: now, data });
    return NextResponse.json(data, {
      headers: {
        ...rlHeaders,
        "cache-control": fresh ? "no-store" : "s-maxage=15, stale-while-revalidate=30",
        "x-cache": fresh ? "BYPASS" : "MISS",
      },
    });
  } catch (err) {
    console.error("balances failed", err);
    return NextResponse.json(
      { error: "Could not reach Abstract RPC. Try again." },
      { status: 502, headers: rlHeaders },
    );
  }
}
