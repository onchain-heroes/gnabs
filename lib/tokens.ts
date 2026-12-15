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
  { symbol: "ETH", name: "Ether (Abstract)", decimals: 18, address: null },
  {
    symbol: "WETH",
    name: "Wrapped Ether (Abstract)",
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
    name: "Pudgy Penguins (Abstract)",
    decimals: 18,
    address: "0x9eBe3A824Ca958e4b3Da772D2065518F009CBa62",
  },
] as const;

// Canonical Ethereum mainnet (chain 1) counterparts, verified onchain on 15 Dec 2026.
export const ETHEREUM_TOKENS: readonly Token[] = [
  { symbol: "ETH", name: "Ether (Ethereum Mainnet)", decimals: 18, address: null },
  {
    symbol: "WETH",
    name: "Wrapped Ether (Ethereum Mainnet)",
    decimals: 18,
    address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
  },
  {
    symbol: "USDC",
    name: "USD Coin (Ethereum Mainnet)",
    decimals: 6,
    address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  },
  {
    symbol: "USDT",
    name: "Tether USD (Ethereum Mainnet)",
    decimals: 6,
    address: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
  },
  {
    symbol: "PENGU",
    name: "Pudgy Penguins (Ethereum Mainnet)",
    decimals: 18,
    address: "0x6418c0dd099a9FDA397C766304CDd918233E8847",
  },
] as const;

export const MAX_WALLETS = 50;
