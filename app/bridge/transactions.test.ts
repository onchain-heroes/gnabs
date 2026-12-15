import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeFunctionData,
  encodeEventTopics,
  toHex,
  type Log,
  erc20Abi,
  isAddress,
  pad,
  parseAbi,
  parseEther,
  zeroAddress,
  type Address,
  type Hash,
} from "viem";
import { l2BaseTokenAddress } from "viem/zksync";
import { ETHEREUM_TOKENS, TOKENS } from "../../lib/tokens";
import {
  BRIDGE_TOKENS,
  CANONICAL_WETH,
  ETHEREUM_USDC,
  ETHEREUM_USDT,
  LAYERZERO_ETHEREUM_EID,
  STARGATE_ROUTES,
  buildApproveCall,
  buildCall,
  buildStargateCall,
  buildStargateSendParam,
  decodeStargateTaxiPayload,
  discoverStargateInFlight,
  formatRemainingCountdown,
  maxSpendable,
  readAmount,
  recipient,
  requestAccount,
  stargateRouteFor,
  submit,
  validateDestination,
  verifyTransferLogs,
  type Source,
} from "./transactions";

const eth = BRIDGE_TOKENS.find((t) => t.symbol === "ETH")!;
const weth = BRIDGE_TOKENS.find((t) => t.symbol === "WETH")!;
const usdc = BRIDGE_TOKENS.find((t) => t.symbol === "USDC")!;
const usdt = BRIDGE_TOKENS.find((t) => t.symbol === "USDT")!;
const pengu = BRIDGE_TOKENS.find((t) => t.symbol === "PENGU")!;
const from: Address = "0x1111111111111111111111111111111111111111";
const to: Address = "0x2222222222222222222222222222222222222222";
const source = { agw: true, address: from };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("transfer validation", () => {
  it("uses valid EIP-55 checksummed addresses for all configured tokens", () => {
    for (const token of [...TOKENS, ...ETHEREUM_TOKENS]) {
      if (token.address !== null) {
        expect(isAddress(token.address, { strict: true }), `${token.name} ${token.address}`).toBe(true);
      }
    }
  });

  it("rejects malformed, zero and excessive or silently rounded amounts", () => {
    for (const s of ["", "1.0000001", "0", "1e3", "-2", "0.0000005", "2", "1,000"]) {
      expect(() => readAmount(s, usdc, 1000000n)).toThrow();
    }
    expect(readAmount("0.000001", usdc, 1n)).toBe(1n);
    expect(readAmount(" 2.5 ", usdt, 5_000_000n)).toBe(2_500_000n);
    expect(() => readAmount("1", eth, parseEther("1"))).toThrow(/gas/);
  });

  it("computes max spendable with gas reserve for ETH and full balance for ERC-20s", () => {
    expect(maxSpendable(weth, parseEther("1.5"))).toBe("1.5");
    expect(maxSpendable(usdc, 25_500_000n)).toBe("25.5");
    expect(maxSpendable(eth, parseEther("0.0001"))).toBe("");
    expect(maxSpendable(eth, parseEther("1"))).toBe("0.9998");
  });

  it("rejects invalid and zero recipients", () => {
    expect(() => recipient("0x123")).toThrow();
    expect(() => recipient(zeroAddress)).toThrow();
    expect(recipient(to.toLowerCase())).toBe(to);
  });

  it("rejects the same AGW, other AGWs, and non-7702 contracts, while allowing valid EIP-7702 EOAs", () => {
    const valid7702 = "0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b" as const;
    const zero7702 = "0xef01000000000000000000000000000000000000000000" as const;
    expect(() => validateDestination(source, from, false)).toThrow(/different/);
    expect(() => validateDestination(source, from, false, valid7702)).toThrow(/different/);
    expect(() => validateDestination(source, to, true)).toThrow(/AGW/);
    expect(() => validateDestination(source, to, true, valid7702)).toThrow(/AGW/);
    expect(() => validateDestination(source, to, false, "0x6040")).toThrow(/contract code/);
    expect(() => validateDestination(source, to, false, "0xef0100")).toThrow(/contract code/);
    expect(() => validateDestination(source, to, false, zero7702)).toThrow(/contract code/);
    expect(() => validateDestination(source, to, false, valid7702)).not.toThrow();
    expect(() => validateDestination(source, to, false)).not.toThrow();
    expect(() => validateDestination({ ...source, agw: false }, from, false)).not.toThrow();
  });

  it("requests wallet permissions when choosing a different account and respects rejection", async () => {
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "wallet_requestPermissions") return [{ parentCapability: "eth_accounts" }];
      if (method === "eth_requestAccounts") return [to];
      return null;
    });
    const provider = { request } as unknown as Source["provider"];
    expect(await requestAccount(provider, { chooseAccount: true })).toBe(to);
    expect(request.mock.calls.map(([q]) => q.method)).toEqual([
      "wallet_requestPermissions",
      "eth_requestAccounts",
    ]);

    const rejected = vi.fn(async ({ method }: { method: string }) => {
      if (method === "wallet_requestPermissions") {
        const err = new Error("User rejected the request.") as Error & { code: number };
        err.code = 4001;
        throw err;
      }
      return [to];
    });
    await expect(
      requestAccount({ request: rejected } as unknown as Source["provider"], { chooseAccount: true }),
    ).rejects.toThrow(/rejected/i);
  });

  it("stops before requesting submission when the selected account changes", async () => {
    const request = vi.fn(async ({ method }) => (method === "eth_chainId" ? "0xab5" : [to]));
    const provider = { request } as unknown as Source["provider"];
    await expect(
      submit(
        { ...source, provider },
        {
          action: "Bridge",
          token: eth,
          input: "1",
          amount: 1n,
          to,
          call: buildCall("Bridge", eth, 1n, to),
          routeKind: "native",
          l1Token: undefined,
        },
      ),
    ).rejects.toThrow(/changed/);
    expect(request.mock.calls.some(([q]) => q.method === "eth_sendTransaction")).toBe(false);
  });

  it("adds Abstract chain on 4902 before retrying switchChain", async () => {
    let added = false;
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return added ? "0xab5" : "0x1";
      if (method === "wallet_switchEthereumChain") {
        if (!added) {
          const err = new Error("Unrecognized chain ID") as Error & { code: number };
          err.code = 4902;
          throw err;
        }
        return null;
      }
      if (method === "wallet_addEthereumChain") {
        added = true;
        return null;
      }
      if (method === "eth_accounts") return [to]; // triggers account-changed guard after chain switch
      return null;
    });
    const provider = { request } as unknown as Source["provider"];
    await expect(
      submit(
        { ...source, provider },
        {
          action: "Bridge",
          token: eth,
          input: "1",
          amount: 1n,
          to,
          call: buildCall("Bridge", eth, 1n, to),
          routeKind: "native",
        },
      ),
    ).rejects.toThrow(/changed/);
    expect(request.mock.calls.some(([q]) => q.method === "wallet_addEthereumChain")).toBe(true);
  });
});

describe("transaction construction", () => {
  it("withdraws native ETH to the specified Ethereum receiver via the base token", () => {
    const call = buildCall("Bridge", eth, 57n, to);
    expect(call.to).toBe(l2BaseTokenAddress);
    expect(call.value).toBe(57n);
    expect(
      decodeFunctionData({ abi: parseAbi(["function withdraw(address)"]), data: call.data }).args,
    ).toEqual([to]);
  });

  it("unwraps only canonical Abstract WETH and keeps send separate", () => {
    const unwrap = buildCall("Unwrap", weth, 7n, from);
    expect(unwrap.to).toBe(CANONICAL_WETH);
    expect(
      decodeFunctionData({ abi: parseAbi(["function withdraw(uint256)"]), data: unwrap.data }).args,
    ).toEqual([7n]);
    expect(() => buildCall("Unwrap", usdc, 5n, to)).toThrow();
    expect(() =>
      buildCall("Unwrap", { ...weth, address: to }, 5n, from),
    ).toThrow(/canonical/);
    expect(buildCall("Send", eth, 2n, to)).toEqual({ to, value: 2n, data: "0x" });
    expect(decodeFunctionData({ abi: erc20Abi, data: buildCall("Send", usdt, 9n, to).data })).toMatchObject({
      functionName: "transfer",
      args: [to, 9n],
    });
  });

  it("never defaults an unmapped token to a native bridge", () => {
    expect(() => buildCall("Bridge", usdc, 1n, to)).toThrow();
    expect(() => buildCall("Bridge", weth, 1n, to, from)).toThrow();
    const mapped = buildCall("Bridge", usdc, 1n, to, from);
    expect(mapped.to).toBe(from);
    expect(
      decodeFunctionData({ abi: parseAbi(["function withdraw(address,address,uint256)"]), data: mapped.data })
        .args,
    ).toEqual([to, usdc.address, 1n]);
  });

  it("routes Abstract ETH, USDC.e and USDT through canonical Stargate V2 contracts", () => {
    const ethRoute = stargateRouteFor(eth);
    const usdcRoute = stargateRouteFor(usdc);
    const usdtRoute = stargateRouteFor(usdt);
    expect(ethRoute?.oft).toBe(STARGATE_ROUTES.ETH.oft);
    expect(ethRoute?.l2Token).toBeNull();
    expect(usdcRoute?.oft).toBe(STARGATE_ROUTES.USDC.oft);
    expect(usdcRoute?.l1Token).toBe(ETHEREUM_USDC);
    expect(usdtRoute?.oft).toBe(STARGATE_ROUTES.USDT.oft);
    expect(usdtRoute?.l1Token).toBe(ETHEREUM_USDT);
    expect(stargateRouteFor(weth)).toBeUndefined();
    expect(stargateRouteFor(pengu)).toBeUndefined();

    const sendParam = buildStargateSendParam(to, 10_000_000n, 9_940_000n);
    expect(sendParam.dstEid).toBe(LAYERZERO_ETHEREUM_EID);
    expect(sendParam.to).toBe(pad(to, { size: 32 }));
    expect(sendParam.oftCmd).toBe("0x");

    const fee = 1_350_000_000_000_000n;
    const call = buildStargateCall(STARGATE_ROUTES.USDC.oft, to, 10_000_000n, 9_940_000n, fee, from);
    expect(call.to).toBe(STARGATE_ROUTES.USDC.oft);
    expect(call.value).toBe(fee);
    expect(call.data.slice(0, 10)).toBe("0xc7c7f5b3");

    const ethAmt = parseEther("0.25");
    const ethCall = buildStargateCall(STARGATE_ROUTES.ETH.oft, to, ethAmt, ethAmt, fee, from, true);
    expect(ethCall.to).toBe(STARGATE_ROUTES.ETH.oft);
    expect(ethCall.value).toBe(ethAmt + fee);
    expect(ethCall.data.slice(0, 10)).toBe("0xc7c7f5b3");

    const approve = buildApproveCall(usdc.address!, STARGATE_ROUTES.USDC.oft, 10_000_000n);
    expect(approve.to).toBe(usdc.address);
    expect(approve.value).toBe(0n);
    expect(decodeFunctionData({ abi: erc20Abi, data: approve.data })).toMatchObject({
      functionName: "approve",
      args: [STARGATE_ROUTES.USDC.oft, 10_000_000n],
    });
  });
});

describe("in-flight bridge discovery", () => {
  it("formats live settlement countdowns cleanly", () => {
    const now = Date.parse("2026-12-15T12:00:00.000Z");
    expect(formatRemainingCountdown("2026-12-16T06:30:00.000Z", now)).toBe("~18h 30m left");
    expect(formatRemainingCountdown("2026-12-15T12:42:00.000Z", now)).toBe("~42m left");
    expect(formatRemainingCountdown("2026-12-15T11:59:00.000Z", now)).toBe("Finalizing soon");
    expect(formatRemainingCountdown(undefined, now)).toBeNull();
  });

  it("decodes Stargate V2 Taxi payloads for USDC and USDT", () => {
    const usdcPayload =
      "0x010001000000000000000000000000cb70a771720240afea61ed09255ea8af4c8c0b7800000000346e6c33";
    expect(decodeStargateTaxiPayload(usdcPayload)).toEqual({
      symbol: "USDC",
      receiver: "0xCB70A771720240AFEA61Ed09255ea8af4C8C0b78",
      amount: "879.651891",
    });

    const usdtPayload =
      "0x0100020000000000000000000000000133f65ecb4e7560805457809e362295131516500000000001dc0c06";
    expect(decodeStargateTaxiPayload(usdtPayload)).toEqual({
      symbol: "USDT",
      receiver: "0x0133f65eCB4E7560805457809e36229513151650",
      amount: "31.198214",
    });

    const ethPayload =
      "0x01000d000000000000000000000000cb70a771720240afea61ed09255ea8af4c8c0b7800000000000f4240";
    expect(decodeStargateTaxiPayload(ethPayload)).toEqual({
      symbol: "ETH",
      receiver: "0xCB70A771720240AFEA61Ed09255ea8af4C8C0b78",
      amount: "1",
    });
  });

  it("filters LayerZero messages to in-flight Abstract → Ethereum transfers", async () => {
    const inflightHash: Hash =
      "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const deliveredHash: Hash =
      "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const wrongChainHash: Hash =
      "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

    const pathway = {
      srcEid: 30324, dstEid: 30101,
      sender: { address: "0x183d6b82680189bb4db826f739cdc9527d467b25" },
      receiver: { address: "0x6d6620efa72948c5f68a3c8646d58c00d3f4a980" },
    };
    const payload = "0x010001000000000000000000000000cb70a771720240afea61ed09255ea8af4c8c0b7800000000346e6c33";
    const message = {
      pathway, guid: inflightHash,
      source: { tx: { txHash: inflightHash, from, payload } },
      status: { name: "INFLIGHT" },
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      data: [
        message,
        message,
        { ...message, guid: deliveredHash, status: { name: "DELIVERED" } },
        { ...message, guid: wrongChainHash, pathway: { ...pathway, dstEid: 30184 } },
        { ...message, guid: wrongChainHash, pathway: { ...pathway, sender: { address: to } } },
        { ...message, guid: wrongChainHash, source: { tx: { ...message.source.tx, from: to } } },
        { ...message, guid: wrongChainHash, source: { tx: { ...message.source.tx, payload: "0x" } } },
        { ...message, guid: wrongChainHash, status: { name: "FAILED" } },
      ],
    }));

    const found = await discoverStargateInFlight([from]);
    expect(found.map(m => m.status)).toEqual(["INFLIGHT", "FAILED"]);
    expect(found[0]).toMatchObject({
      hash: inflightHash,
      status: "INFLIGHT",
      sender: from,
      scanUrl: `https://layerzeroscan.com/tx/${inflightHash}`,
    });
  });
});

it("requires an ERC-20 Transfer matching the reviewed token, amount and recipient", () => {
  const call = buildCall("Send", usdc, 20n, to);
  const review = { action: "Send" as const, amount: 20n, input: "0.00002", token: usdc, call, to };
  const log = {
    address: usdc.address!,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
    data: toHex(20n, { size: 32 }),
  } as Log;
  expect(() => verifyTransferLogs([log], from, review)).not.toThrow();
  expect(() => verifyTransferLogs([], from, review)).toThrow(/expected transfer/);
  expect(() => verifyTransferLogs([log], from, { ...review, amount: 19n })).toThrow();
  expect(() => verifyTransferLogs([{ ...log, address: usdt.address! }], from, review)).toThrow();
});
