import { NextResponse, type NextRequest } from "next/server";
import { getBalances } from "@/lib/balances";
import { parseAddresses } from "@/lib/parse";
import { MAX_WALLETS } from "@/lib/tokens";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.getAll("address").join(",");
  const { addresses, invalid, tooMany } = parseAddresses(raw);

  if (invalid.length > 0) {
    return NextResponse.json(
      { error: `Not a valid address: ${invalid.slice(0, 5).join(", ")}` },
      { status: 400 },
    );
  }
  if (tooMany) {
    return NextResponse.json(
      { error: `At most ${MAX_WALLETS} wallets per request` },
      { status: 400 },
    );
  }
  if (addresses.length === 0) {
    return NextResponse.json(
      { error: "Pass at least one ?address=0x..." },
      { status: 400 },
    );
  }

  try {
    const data = await getBalances(addresses);
    return NextResponse.json(data, {
      headers: { "cache-control": "s-maxage=15, stale-while-revalidate=30" },
    });
  } catch (err) {
    console.error("balances failed", err);
    return NextResponse.json(
      { error: "Could not reach Abstract RPC. Try again." },
      { status: 502 },
    );
  }
}
