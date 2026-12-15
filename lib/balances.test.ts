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
  vi.clearAllMocks();
  clients.abstract.getBlockNumber.mockResolvedValue(400n);
  clients.ethereum.getBlockNumber.mockResolvedValue(200n);
  clients.ethereum.multicall.mockResolvedValue(addresses.flatMap((_, i) =>
    Array.from({ length: 5 }, (_, j) => ({ status: "success", result: BigInt(i * 5 + j + 1) })),
  ));
});

it("pins both chains and keeps failed AGW reads distinct from EOAs", async () => {
  clients.abstract.multicall.mockResolvedValue(addresses.flatMap((_, i) => [
    { status: "success", result: BigInt(i + 1) }, { status: "failure" },
    ...Array.from({ length: 4 }, () => ({ status: "success", result: 7n })),
  ]));
  const result = await getBalances(addresses);
  expect(clients.abstract.multicall).toHaveBeenCalledWith(expect.objectContaining({ blockNumber: 400n }));
  expect(clients.ethereum.multicall).toHaveBeenCalledWith(expect.objectContaining({ blockNumber: 200n }));
  const l1Calls = clients.ethereum.multicall.mock.calls[0][0].contracts;
  expect(l1Calls).toHaveLength(250);
  expect(l1Calls[245]).toMatchObject({ functionName: "getEthBalance", args: [addresses[49]] });
  expect(l1Calls[249]).toMatchObject({ functionName: "balanceOf", args: [addresses[49]] });
  expect(result.wallets[49]).toMatchObject({
    agw: null, balances: { ETH: "50", USDT: "7" },
    mainnetBalances: { ETH: "246", WETH: "247", USDC: "248", USDT: "249", PENGU: "250" },
  });
  expect(result.mainnetTotals.PENGU).toBe("6375");
  expect(result.totals.ETH).toBe("1275");
});

it("rejects snapshots where every balance failed", async () => {
  clients.abstract.multicall.mockResolvedValue(Array(6).fill({ status: "failure" }));
  await expect(getBalances([addresses[0]])).rejects.toThrow(/no abstract balances/i);
});

it("omits incomplete mainnet totals and keeps successful zero balances", async () => {
  clients.abstract.multicall.mockResolvedValue(Array(12).fill({ status: "success", result: 1n }));
  const success = { status: "success", result: 0n };
  clients.ethereum.multicall.mockResolvedValueOnce([
    success, success, { status: "success", result: 4n }, success, success,
    success, success, { status: "failure" }, success, success,
  ]);
  const result = await getBalances(addresses.slice(0, 2));
  expect(result.wallets[0].mainnetBalances.USDC).toBe("4");
  expect(result.wallets[1].mainnetBalances.USDC).toBeUndefined();
  expect(result.mainnetTotals.USDC).toBeUndefined();
  expect(result.mainnetTotals.ETH).toBe("0");
});

it("keeps Abstract results when the Ethereum block is unavailable", async () => {
  clients.abstract.multicall.mockResolvedValue(Array(6).fill({ status: "success", result: 1n }));
  clients.ethereum.getBlockNumber.mockRejectedValueOnce(new Error("Unavailable"));
  const result = await getBalances([addresses[0]]);
  expect(clients.ethereum.multicall).not.toHaveBeenCalled();
  expect(result.ethereumBlock).toBeUndefined();
  expect(result.mainnetTotals).toEqual({});
  expect(result.wallets[0].balances.ETH).toBe("1");
});
