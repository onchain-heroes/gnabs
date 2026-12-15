import { NextRequest, NextResponse } from "next/server";
import { admitRequest, clientIpFromHeaders, rateLimitHeaders } from "@/lib/rate-limit";
import { getVisitorStats, recordVisit } from "@/lib/visitors";

export async function GET(request: NextRequest) {
  const ip = clientIpFromHeaders(request.headers);
  const limit = await admitRequest({
    bucket: "visitors-read",
    identifier: ip,
    limit: 120,
    globalLimit: 3000,
    windowMs: 60_000,
  });
  const rlHeaders = rateLimitHeaders(limit);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests." },
      { status: 429, headers: rlHeaders },
    );
  }

  const stats = await getVisitorStats();
  return NextResponse.json(stats, {
    headers: {
      "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30",
      ...rlHeaders,
    },
  });
}

export async function POST(request: NextRequest) {
  const ip = clientIpFromHeaders(request.headers);
  const limit = await admitRequest({
    bucket: "visitors-write",
    identifier: ip,
    limit: 20,
    globalLimit: 1000,
    windowMs: 60_000,
  });
  const rlHeaders = rateLimitHeaders(limit);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests." },
      { status: 429, headers: rlHeaders },
    );
  }

  const ua = request.headers.get("user-agent") ?? "";
  const stats = await recordVisit(ip, ua);
  return NextResponse.json(stats, {
    headers: {
      "Cache-Control": "no-store",
      ...rlHeaders,
    },
  });
}
