import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Address, type Hash, parseEther, pad, toEventSelector, toHex } from "viem";
import { l2BaseTokenAddress } from "viem/zksync";
import {
  BRIDGE_TOKENS, L1_NATIVE_TOKEN_VAULT, STARGATE_ROUTES, checkDestination, confirm, discoverWithdrawals, prepare, proveDestination, submit, type Source,
} from "./transactions";

const rpc = vi.hoisted(() => ({
  getBalance: vi.fn(), getCode: vi.fn(), readContract: vi.fn(),
  getTransactionReceipt: vi.fn(), call: vi.fn(), estimateGas: vi.fn(), getGasPrice: vi.fn(), waitForTransactionReceipt: vi.fn(),
}));
vi.mock("viem", async importOriginal => ({
  ...await importOriginal<typeof import("viem")>(), createPublicClient: ({ chain }: { chain: { id: number } }) => ({
    ...rpc, getChainId: async () => chain.id,
  }),
}));
vi.mock("viem/zksync", async importOriginal => ({
  ...await importOriginal<typeof import("viem/zksync")>(), getL1ChainId: async () => 1,
  getDefaultBridgeAddresses: async () => ({ sharedL2: "0x3333333333333333333333333333333333333333" }),
  getTransactionDetails: async () => ({ status: "included" }),
}));
vi.mock("@abstract-foundation/agw-client", () => ({ isAGWAccount: async () => false }));

const address: Address = "0x1111111111111111111111111111111111111111";
const to: Address = "0x2222222222222222222222222222222222222222";
const hash = toHex(1, { size: 32 }) as Hash;
const token = BRIDGE_TOKENS.find(t => t.symbol === "USDC")!;
let active = address;
const sends = vi.fn();
const provider = {
  async request({ method, params }: { method: string; params: unknown[] }) {
    if (method === "eth_chainId") return "0xab5";
    if (method === "eth_accounts" || method === "eth_requestAccounts") return [active];
    if (method === "eth_sendTransaction") {
      sends(params[0]);
      return hash;
    }
    throw new Error(method);
  },
} as unknown as Source["provider"];
const source = { address, agw: false, provider };
let amountSent: bigint, received: bigint, fee: bigint, allowance: bigint;
const quote = () => prepare(source, "Bridge", token, "1", to);

beforeEach(() => {
  vi.resetAllMocks();
  active = address;
  amountSent = received = allowance = 1000000n;
  fee = 100n;
  rpc.getBalance.mockResolvedValue(parseEther("1"));
  rpc.estimateGas.mockResolvedValue(100000n);
  rpc.getGasPrice.mockResolvedValue(1000000n);
  rpc.call.mockResolvedValue({ data: toHex(1, { size: 32 }) });
  rpc.readContract.mockImplementation(async ({ functionName }) => ({
    balanceOf: 1000000n, token: STARGATE_ROUTES.USDC.l2Token, allowance,
    quoteOFT: [{ minAmountLD: 1n, maxAmountLD: amountSent }, [], { amountReceivedLD: received, amountSentLD: amountSent }],
    quoteSend: { nativeFee: fee, lzTokenFee: 0n },
  } as Record<string, unknown>)[functionName]);
  rpc.waitForTransactionReceipt.mockResolvedValue({ status: "success", transactionHash: hash });
});

describe("reviewed Stargate transaction", () => {
  it("keeps the reviewed minimum", async () => {
    const review = await quote();
    received = 980000n;
    await expect(submit(source, review)).rejects.toThrow(/review/i);
    expect(sends).not.toHaveBeenCalled();
  });
  it("checks a zero fee before sending an approval", async () => {
    fee = allowance = 0n;
    const review = await quote();
    fee = 1n;
    await expect(submit(source, review)).rejects.toThrow(/review/i);
    expect(sends).not.toHaveBeenCalled();
  });
  it("checks the minimum again after approval", async () => {
    allowance = 0n;
    const review = await quote();
    sends.mockImplementationOnce(() => { allowance = 1000000n; received = 950000n; });
    await expect(submit(source, review)).rejects.toThrow(/review/i);
    expect(sends).toHaveBeenCalledTimes(1);
  });
  it("rejects partial route capacity before approving", async () => {
    amountSent = 500000n;
    await expect(quote()).rejects.toThrow(/capacity/i);
  });
  it("reserves gas on top of the messaging fee", async () => {
    rpc.getBalance.mockResolvedValue(fee + 1n);
    await expect(quote()).rejects.toThrow(/gas/i);
  });
  it("rejects a false approval", async () => {
    allowance = 0n;
    rpc.call.mockResolvedValue({ data: toHex(0, { size: 32 }) });
    await expect(quote()).rejects.toThrow(/approval/i);
  });
  it("rechecks the source at the wallet boundary", async () => {
    const review = await quote();
    rpc.call.mockImplementationOnce(async () => { active = to; return {}; });
    await expect(submit(source, review)).rejects.toThrow(/account changed/i);
    expect(sends).not.toHaveBeenCalled();
  });
  it("sends an unchanged reviewed call", async () => {
    const review = await quote();
    await expect(submit(source, review)).resolves.toBe(hash);
    expect(sends).toHaveBeenCalledWith(expect.objectContaining({ data: review.call.data }));
  });
});

it("rejects a pasted receiver different from the signing account", async () => {
  await expect(proveDestination(source, provider, { expected: to })).rejects.toThrow(/pasted/i);
});

it("rejects a successful cancellation receipt", async () => {
  rpc.waitForTransactionReceipt.mockImplementationOnce(async ({ onReplaced }) => {
    onReplaced?.({ reason: "cancelled" });
    return { status: "success", transactionHash: toHex(2, { size: 32 }) };
  });
  await expect(confirm(hash)).rejects.toThrow(/cancel/i);
});

it("uses the confirmed hash for a repriced transaction", async () => {
  const replacement = toHex(2, { size: 32 });
  rpc.waitForTransactionReceipt.mockImplementationOnce(async ({ onReplaced }) => {
    onReplaced({ reason: "repriced", transaction: { hash: replacement } });
    return { status: "success", transactionHash: replacement };
  });
  expect((await confirm(hash)).transactionHash).toBe(replacement);
});

it("never prompts after cancellation during approval", async () => {
  const controller = new AbortController();
  allowance = 0n;
  const review = await quote();
  sends.mockImplementationOnce(() => { allowance = 1000000n; controller.abort(); });
  await expect(submit(source, review, undefined, controller.signal)).rejects.toThrow();
  expect(sends).toHaveBeenCalledTimes(1);
});

it("does not let 30 saved hashes crowd out new explorer pages", async () => {
  const saved = Array.from({ length: 30 }, (_, i) => toHex(i + 10, { size: 32 }));
  const fetchSpy = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ items: [], meta: { totalPages: 2 } }))
    .mockResolvedValueOnce(Response.json({
      items: [{ type: "withdrawal", transactionHash: hash }], meta: { totalPages: 2 },
    }));
  try {
    rpc.getTransactionReceipt.mockRejectedValue(new Error("temporarily unavailable"));
    const result = await discoverWithdrawals([address], saved);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(rpc.getTransactionReceipt).toHaveBeenCalledWith({ hash });
    expect(result).toEqual({ items: [], incomplete: true });
  } finally {
    fetchSpy.mockRestore();
  }
});

it.each(["eth_chainId", "wallet_switchEthereumChain", "wallet_addEthereumChain"])(
  "stops wallet prompts on cancellation during %s", async stop => {
    const controller = new AbortController();
    const methods: string[] = [];
    const wallet = { async request({ method }: { method: string }) {
      methods.push(method);
      if (method === stop) controller.abort();
      if (method === "eth_chainId") return "0x1";
      if (method === "wallet_switchEthereumChain") throw Object.assign(new Error("Unknown chain"), { code: 4902 });
      if (method === "wallet_addEthereumChain") return null;
      throw new Error(method);
    } } as Source["provider"];
    await expect(submit({ ...source, provider: wallet }, await quote(), undefined, controller.signal))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(methods.at(-1)).toBe(stop);
  },
);

it("does not request accounts after cancellation during the permissions prompt", async () => {
  const controller = new AbortController();
  const request = vi.fn(async () => { controller.abort(); throw new Error("Unsupported"); });
  await expect(proveDestination(source, { request } as unknown as Source["provider"], { signal: controller.signal }))
    .rejects.toMatchObject({ name: "AbortError" });
  expect(request).toHaveBeenCalledTimes(1);
});

it("reports only distinct, uninspected withdrawals beyond the local scan budget", async () => {
  const hashes = Array.from({ length: 31 }, (_, i) => toHex(i + 100, { size: 32 }));
  rpc.getTransactionReceipt.mockResolvedValue({
    status: "success",
    logs: [
      {
        address: l2BaseTokenAddress,
        topics: [toEventSelector("Withdrawal(address,address,uint256)"), pad(address), pad(to)],
        data: toHex(1n, { size: 32 }),
      },
      { address: "0x0000000000000000000000000000000000008008", topics: [toEventSelector("L1MessageSent(address,bytes32,bytes)")] },
    ],
  });
  const limited = await discoverWithdrawals([], hashes);
  expect(limited.items).toHaveLength(30);
  expect(limited.incomplete).toBe(true);
  const duplicate = await discoverWithdrawals([], [...hashes.slice(0, 30), hashes[0]]);
  expect(duplicate.incomplete).toBe(false);
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
    items: [{ type: "withdrawal", transactionHash: hashes[0] }],
  }));
  try {
    const covered = await discoverWithdrawals([address], hashes);
    expect(covered.items).toHaveLength(31);
    expect(covered.incomplete).toBe(false);
  } finally {
    fetchSpy.mockRestore();
  }
});

describe("EIP-7702 destination checks", () => {
  const valid7702 = "0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b";

  it("allows an EIP-7702 EOA when its delegate accepts incoming ETH", async () => {
    rpc.getCode.mockResolvedValue(valid7702);
    rpc.call.mockResolvedValueOnce({ data: "0x" });
    await expect(checkDestination(source, to)).resolves.toBeUndefined();
    expect(rpc.call).toHaveBeenCalledWith({
      account: L1_NATIVE_TOKEN_VAULT,
      to,
      value: 1n,
      data: "0x",
    });
  });

  it("rejects an EIP-7702 EOA when its delegate reverts on incoming ETH", async () => {
    rpc.getCode.mockResolvedValue(valid7702);
    rpc.call.mockRejectedValueOnce(new Error("execution reverted"));
    await expect(checkDestination(source, to)).rejects.toThrow(/EIP-7702 delegate rejects incoming ETH/);
  });
});
