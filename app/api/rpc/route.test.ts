import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const admit = vi.hoisted(() => vi.fn(async () => ({ allowed: true })));
vi.mock("@/lib/rate-limit", () => ({
  admitRequest: admit, clientIpFromHeaders: () => "local", rateLimitHeaders: () => ({}),
}));

function request(body: unknown, origin = "https://example.test") {
  return new NextRequest("https://example.test/api/rpc", {
    method: "POST", headers: { origin }, body: JSON.stringify(body),
  });
}
const rpc = { jsonrpc: "2.0", method: "eth_chainId", id: 7 };
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("checks origin, byte size, method, params and duplicate IDs before forwarding", async () => {
  expect((await POST(request(rpc, "http://example.test"))).status).toBe(403);
  expect((await POST(request("🌐".repeat(5000)))).status).toBe(413);
  for (const body of [{ ...rpc, params: [1] }, { ...rpc, method: "unknown" }, [rpc, rpc]]) {
    expect((await POST(request(body))).status).toBe(403);
  }
  expect(admit).not.toHaveBeenCalled();
});

it("sanitizes RPC errors and charges per batch item", async () => {
  const error = { code: -32603, message: "private diagnostic", data: "private diagnostic" };
  vi.stubGlobal("fetch", async () => Response.json([7, 8].map(id => ({ jsonrpc: "2.0", id, error }))));
  const res = await POST(request([rpc, { ...rpc, id: 8 }]));
  expect(admit).toHaveBeenCalledWith(expect.objectContaining({ cost: 2 }));
  expect(await res.text()).not.toContain("private");
});

it("only caches valid chain results and returns the caller's ID", async () => {
  const upstream = vi.fn()
    .mockResolvedValueOnce(Response.json({ jsonrpc: "2.0", id: 7, result: "0x1" }))
    .mockResolvedValueOnce(Response.json({ jsonrpc: "2.0", id: 7, result: "0xab5" }));
  vi.stubGlobal("fetch", upstream);
  expect((await POST(request(rpc))).status).toBe(502);
  expect((await POST(request(rpc))).status).toBe(200);
  const cached = await POST(request({ ...rpc, id: 10 }));
  expect(await cached.json()).toEqual({ jsonrpc: "2.0", id: 10, result: "0xab5" });
  expect(upstream).toHaveBeenCalledTimes(2);
});
