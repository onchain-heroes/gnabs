import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const { admit, read } = vi.hoisted(() => ({ admit: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  admitRequest: admit, clientIpFromHeaders: () => "local", rateLimitHeaders: () => ({}),
}));
vi.mock("@/lib/balances", () => ({ getBalances: read }));
vi.mock("@/lib/parse", () => import("../../../lib/parse"));
vi.mock("@/lib/tokens", () => import("../../../lib/tokens"));

const address = "0x1111111111111111111111111111111111111111";
const query = (fresh = false) => GET(new NextRequest(
  "https://example.test/api/balances?address=" + address + (fresh ? "&fresh=1" : ""),
));
const data = (blockNumber: string, agw: boolean | null = false) => ({
  blockNumber, ethereumBlock: "99", wallets: [{ address, errors: [], agw, mainnetEth: "0" }],
});
beforeEach(() => {
  admit.mockReset().mockResolvedValue({ allowed: true });
  read.mockReset();
});

it("does not cache an unknown AGW result or bypass admission on a fresh read", async () => {
  read.mockResolvedValueOnce(data("90", null));
  expect((await query(true)).headers.get("cache-control")).toBe("no-store");
  admit.mockResolvedValueOnce({ allowed: false });
  expect((await query(true)).status).toBe(429);
  read.mockResolvedValueOnce(data("91"));
  expect((await (await query()).json()).blockNumber).toBe("91");
  expect(read).toHaveBeenCalledTimes(2);
});

it("prevents a slow older read from replacing a newer snapshot", async () => {
  let finish!: (result: ReturnType<typeof data>) => void;
  const older = new Promise(resolve => { finish = resolve; });
  read.mockReturnValueOnce(older).mockResolvedValueOnce(data("200"));
  const first = query(true);
  const second = await query(true);
  expect(second.headers.get("x-cache")).toBe("BYPASS");
  finish(data("100"));
  await first;
  expect((await (await query()).json()).blockNumber).toBe("200");
});
