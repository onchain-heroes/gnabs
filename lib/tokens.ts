import type { Address } from "viem";

export type Token = {
  symbol: string;
  name: string;
  decimals: number;
  /** null for native ETH */
  address: Address | null;
};

// Abstract mainnet (chain 2741). Contracts checked with name/symbol/decimals
// calls on 15 Dec 2026.
export const TOKENS: readonly Token[] = [
  { symbol: "ETH", name: "Ether", decimals: 18, address: null },
  {
    symbol: "WETH",
    name: "Wrapped Ether",
    decimals: 18,
    address: "0x3439153EB7AF838Ad19d56E1571FBD09333C2809",
  },
  {
    symbol: "USDC",
    name: "Bridged USDC (Stargate) · USDC.e",
    decimals: 6,
    address: "0x84A71ccD554Cc1b02749b35d22F684CC8ec987e1",
  },
  {
    symbol: "USDT",
    name: "Tether USD (Stargate)",
    decimals: 6,
    address: "0x0709F39376dEEe2A2dfC94A58EdEb2Eb9DF012bD",
  },
  {
    symbol: "PENGU",
    name: "Pudgy Penguins",
    decimals: 18,
    address: "0x9eBe3A824Ca958e4b3Da772D2065518F009CBa62",
  },
] as const;

export const MAX_WALLETS = 50;
