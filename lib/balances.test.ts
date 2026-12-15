import { beforeEach, expect, it, vi } from "vitest";
import { toHex } from "viem";
import { getBalances } from "./balances";

const clients = vi.hoisted(() => ({
  abstract: { getBlockNumber: vi.fn(), multicall: vi.fn() },
  ethereum: { getBlockNumber: vi.fn(), multicall: vi.fn() },
}));
vi.mock("viem", async importOriginal => ({
  ...await importOriginal<typeof import("viem")>(),
  createPublicClient: ({ chain }: { chain: { id: number } }) =>
    chain.id === 1 ? clients.ethereum : clients.abstract,
}));
vi.mock("./prices", () => ({ getTokenPrices: async () => ({}) }));
vi.mock("./portal-usernames", () => ({ getPortalUsernames: async () => ({}) }));

const addresses = Array.from({ length: 50 }, (_, i) => toHex(i + 1, { size: 20 }));
beforeEach(() => {
  clients.abstract.getBlockNumber.mockResolvedValue(400n);
  clients.ethereum.getBlockNumber.mockResolvedValue(200n);
  clients.ethereum.multicall.mockResolvedValue(addresses.map(() => ({ status: "success", result: 8n })));
});

it("pins both chains and keeps failed AGW reads distinct from EOAs", async () => {
  clients.abstract.multicall.mockResolvedValue(addresses.flatMap((_, i) => [
    { status: "success", result: BigInt(i + 1) }, { status: "failure" },
    ...Array.from({ length: 4 }, () => ({ status: "success", result: 7n })),
  ]));
  const result = await getBalances(addresses);
  expect(clients.abstract.multicall).toHaveBeenCalledWith(expect.objectContaining({ blockNumber: 400n }));
  expect(clients.ethereum.multicall).toHaveBeenCalledWith(expect.objectContaining({ blockNumber: 200n }));
  expect(result.wallets[49]).toMatchObject({ agw: null, balances: { ETH: "50", USDT: "7" }, mainnetEth: "8" });
  expect(result.totals.ETH).toBe("1275");
});

it("rejects snapshots where every balance failed", async () => {
  clients.abstract.multicall.mockResolvedValue(Array(6).fill({ status: "failure" }));
  await expect(getBalances([addresses[0]])).rejects.toThrow(/no abstract balances/i);
});
