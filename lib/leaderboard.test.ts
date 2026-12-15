import { describe, expect, it } from "vitest";
import { isAddress } from "viem";
import { SEED_PROFILES } from "./leaderboard-profiles";
import { LEADERBOARD_SEEDS } from "./leaderboard-seeds";
import { LEADERBOARD_TOKENS } from "./leaderboard";

describe("leaderboard configuration", () => {
  it("defines ETH, WETH, USDC.e, USDT, and PENGU", () => {
    expect(LEADERBOARD_TOKENS.map((t) => t.symbol)).toEqual(["ETH", "WETH", "USDC", "USDT", "PENGU"]);
    for (const t of LEADERBOARD_TOKENS) {
      if (t.address !== null) expect(isAddress(t.address)).toBe(true);
    }
  });

  it("contains valid unique seed wallets with valid wallet kinds", () => {
    expect(LEADERBOARD_SEEDS.length).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (const s of LEADERBOARD_SEEDS) {
      expect(isAddress(s.address)).toBe(true);
      expect(["AGW", "EOA", "Contract"]).toContain(s.kind);
      const key = s.address.toLowerCase();
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it("pre-bakes valid lowercase-keyed seed profiles for seeded wallets", () => {
    const seedKeys = new Set(LEADERBOARD_SEEDS.map((s) => s.address.toLowerCase()));
    const profileKeys = Object.keys(SEED_PROFILES);
    expect(profileKeys.length).toBeGreaterThan(0);
    for (const key of profileKeys) {
      expect(key).toBe(key.toLowerCase());
      expect(seedKeys.has(key)).toBe(true);
    }
  });
});
