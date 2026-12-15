import { NextRequest, NextResponse } from "next/server";
import { getBridgeStatus } from "@/lib/bridge-status";
import { admitRequest, clientIpFromHeaders, rateLimitHeaders } from "@/lib/rate-limit";

const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120",
};

export async function GET(request: NextRequest) {
  const ip = clientIpFromHeaders(request.headers);
  const limit = await admitRequest({
    bucket: "bridge-status",
    identifier: ip,
    limit: 60,
    globalLimit: 2000,
    windowMs: 60_000,
  });
  const rlHeaders = rateLimitHeaders(limit);

  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: rlHeaders },
    );
  }

  try {
    const status = await getBridgeStatus();
    return NextResponse.json(status, {
      headers: { ...CACHE_HEADERS, ...rlHeaders },
    });
  } catch (e) {
    console.error("bridge-status fetch failed:", e);
    return NextResponse.json(
      { error: "Unable to check bridge status right now." },
      { status: 502, headers: rlHeaders },
    );
  }
}
