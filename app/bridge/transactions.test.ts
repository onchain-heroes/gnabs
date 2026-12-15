import { describe, expect, it, vi } from "vitest";
import { decodeFunctionData, erc20Abi, parseAbi, parseEther, zeroAddress, type Address } from "viem";
import { l2BaseTokenAddress } from "viem/zksync";
import { TOKENS } from "../../lib/tokens";
import { buildCall, readAmount, recipient, validateDestination, submit, type Source } from "./transactions";

const eth = TOKENS.find((t) => t.symbol === "ETH")!;
const weth = TOKENS.find((t) => t.symbol === "WETH")!;
const usdc = TOKENS.find((t) => t.symbol === "USDC")!;
const from: Address = "0x1111111111111111111111111111111111111111";
const to: Address = "0x2222222222222222222222222222222222222222";
const source = { agw: true, address: from };

describe("transfer validation", () => {
  it("rejects malformed, zero and excessive or silently rounded amounts", () => {
    for (const s of ["", "1.0000001", "0", "1e3", "-2", "0.0000005", "2", "1,000"]) {
      expect(() => readAmount(s, usdc, 1000000n)).toThrow();
    }
    expect(readAmount("0.000001", usdc, 1n)).toBe(1n);
    expect(() => readAmount("1", eth, parseEther("1"))).toThrow(/gas/);
  });
  it("rejects invalid and zero recipients", () => {
    expect(() => recipient("0x123")).toThrow();
    expect(() => recipient(zeroAddress)).toThrow();
  });
  it("rejects the same AGW, other AGWs, contracts, and delegated accounts", () => {
    expect(() => validateDestination(source, from, false)).toThrow(/different/);
    expect(() => validateDestination(source, to, true)).toThrow();
    expect(() => validateDestination(source, to, false, "0x6040")).toThrow();
    expect(() => validateDestination(source, to, false, "0xef0100")).toThrow();
    expect(() => validateDestination(source, to, false)).not.toThrow();
    expect(() => validateDestination({ ...source, agw: false }, from, false)).not.toThrow();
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
          to,
          call: buildCall("Bridge", eth, 1n, to),
          l1Token: undefined,
        },
      ),
    ).rejects.toThrow(/changed/);
    expect(request.mock.calls.some(([q]) => q.method === "eth_sendTransaction")).toBe(false);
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
  it("keeps unwrap and transfer separate from the withdrawal", () => {
    const unwrap = buildCall("Unwrap", weth, 7n, from);
    expect(unwrap.to).toBe(weth.address);
    expect(
      decodeFunctionData({ abi: parseAbi(["function withdraw(uint256)"]), data: unwrap.data }).args,
    ).toEqual([7n]);
    expect(() => buildCall("Unwrap", usdc, 5n, to)).toThrow();
    expect(buildCall("Send", eth, 2n, to)).toEqual({ to, value: 2n, data: "0x" });
    expect(decodeFunctionData({ abi: erc20Abi, data: buildCall("Send", usdc, 9n, to).data })).toMatchObject({
      functionName: "transfer",
      args: [to, 9n],
    });
  });
  it("never defaults an unmapped token to a bridge", () => {
    expect(() => buildCall("Bridge", usdc, 1n, to)).toThrow();
    expect(() => buildCall("Bridge", weth, 1n, to, from)).toThrow();
    const mapped = buildCall("Bridge", usdc, 1n, to, from);
    expect(mapped.to).toBe(from);
    expect(
      decodeFunctionData({ abi: parseAbi(["function withdraw(address,address,uint256)"]), data: mapped.data })
        .args,
    ).toEqual([to, usdc.address, 1n]);
  });
});
