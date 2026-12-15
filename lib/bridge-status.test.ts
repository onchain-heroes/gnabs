import { describe, expect, it } from "vitest";
import { formatCompactLiquidity, interpretStargateQuoteResult } from "./bridge-status";

describe("formatCompactLiquidity", () => {
  it("formats USDC/USDT compactly in k and M", () => {
    expect(formatCompactLiquidity(232_716_301_852n, 6, "USDC")).toBe("232.7k USDC");
    expect(formatCompactLiquidity(1_500_000_000_000n, 6, "USDT")).toBe("1.50M USDT");
    expect(formatCompactLiquidity(450_000_000n, 6, "USDC")).toBe("450 USDC");
  });

  it("formats ETH liquidity with sensible precision", () => {
    expect(formatCompactLiquidity(12_340_000_000_000_000_000n, 18, "ETH")).toBe("12.34 ETH");
    expect(formatCompactLiquidity(125_500_000_000_000_000_000n, 18, "ETH")).toBe("125.5 ETH");
  });
});

describe("interpretStargateQuoteResult", () => {
  it("marks FeeLib_Paused (0x1dd77766) as paused", () => {
    const res = interpretStargateQuoteResult(
      { status: "failure", error: new Error("reverted with signature 0x1dd77766") },
      { id: "stargate-eth", label: "Stargate ETH", symbol: "ETH", decimals: 18 },
    );
    expect(res.status).toBe("paused");
    expect(res.detail).toContain("Paused onchain");
  });

  it("marks positive maxAmountLD as live with formatted liquidity", () => {
    const res = interpretStargateQuoteResult(
      {
        status: "success",
        result: [{ minAmountLD: 1n, maxAmountLD: 54_621_116_837n }, [], {}],
      },
      { id: "stargate-usdt", label: "Stargate USDT", symbol: "USDT", decimals: 6 },
    );
    expect(res.status).toBe("live");
    expect(res.maxLiquidity).toBe("54.6k USDT");
  });

  it("marks zero maxAmountLD as paused", () => {
    const res = interpretStargateQuoteResult(
      {
        status: "success",
        result: [{ minAmountLD: 0n, maxAmountLD: 0n }, [], {}],
      },
      { id: "stargate-usdc", label: "Stargate USDC", symbol: "USDC", decimals: 6 },
    );
    expect(res.status).toBe("paused");
  });
});
