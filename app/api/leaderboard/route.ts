import { NextRequest, NextResponse } from "next/server";
import { getLeaderboard } from "@/lib/leaderboard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const includeContracts = req.nextUrl.searchParams.get("contracts") === "1";
  const force = req.nextUrl.searchParams.get("refresh") === "1";
  try {
    const data = await getLeaderboard({ includeContracts, force });
    return NextResponse.json(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to load leaderboard.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
