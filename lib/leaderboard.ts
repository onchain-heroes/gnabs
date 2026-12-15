import {
  createPublicClient,
  erc20Abi,
  formatUnits,
  getAddress,
  http,
  isAddress,
  parseAbi,
  type Address,
} from "viem";
import { abstract } from "viem/chains";
import { LEADERBOARD_SEEDS, type SeedWallet, type WalletKind } from "./leaderboard-seeds";

export type LeaderboardSymbol = "ETH" | "WETH" | "USDC" | "USDT" | "PENGU";

export type LeaderboardToken = {
  symbol: LeaderboardSymbol;
  label: string;
  decimals: number;
  address: Address | null;
  icon: string;
};

export const LEADERBOARD_TOKENS: readonly LeaderboardToken[] = [
  { symbol: "ETH", label: "ETH", decimals: 18, address: null, icon: "/tokens/eth.svg" },
  {
    symbol: "WETH",
    label: "WETH",
    decimals: 18,
    address: "0x3439153EB7AF838Ad19d56E1571FBD09333C2809",
    icon: "/tokens/weth.png",
  },
  {
    symbol: "USDC",
    label: "USDC.e",
    decimals: 6,
    address: "0x84A71ccD554Cc1b02749b35d22F684CC8ec987e1",
    icon: "/tokens/usdc.png",
  },
  {
    symbol: "USDT",
    label: "USDT",
    decimals: 6,
    address: "0x0709f39376deee2a2dfc94a58edeb2eb9df012bd",
    icon: "/tokens/usdt.svg",
  },
  {
    symbol: "PENGU",
    label: "PENGU",
    decimals: 18,
    address: "0x9eBe3A824Ca958e4b3Da772D2065518F009CBa62",
    icon: "/tokens/pengu.png",
  },
] as const;

export type HolderProfile = {
  username: string | null;
  avatar: string | null;
  tier: number | null;
  bio: string | null;
  hasTwitterBadge: boolean;
  xHandle: string | null;
  ens: string | null;
  farcaster: string | null;
};

export type LeaderboardEntry = {
  rank: number;
  address: Address;
  kind: WalletKind;
  ethValue: number;
  usdValue: number;
  balances: Record<LeaderboardSymbol, number>;
  profile: HolderProfile | null;
};

export type LeaderboardResponse = {
  blockNumber: string;
  updatedAt: string;
  prices: Record<LeaderboardSymbol, number>;
  totals: {
    ethValue: number;
    usdValue: number;
    tokens: Record<LeaderboardSymbol, number>;
  };
  entries: LeaderboardEntry[];
  totalCandidates: number;
};

const RPC_URL = process.env.ABSTRACT_RPC_URL || "https://api.mainnet.abs.xyz";
const client = createPublicClient({ chain: abstract, transport: http(RPC_URL) });
const MULTICALL3 = abstract.contracts.multicall3.address;
const getEthBalanceAbi = parseAbi(["function getEthBalance(address addr) view returns (uint256 balance)"]);

type CacheBox<T> = { at: number; value: T };
const priceCache: { box: CacheBox<Record<LeaderboardSymbol, number>> | null } = { box: null };
const portalCache = new Map<string, CacheBox<HolderProfile | null>>();
const boardCache = new Map<string, CacheBox<LeaderboardResponse>>();
const recentCache: { box: CacheBox<Address[]> | null } = { box: null };

async function getPrices(): Promise<Record<LeaderboardSymbol, number>> {
  const now = Date.now();
  if (priceCache.box && now - priceCache.box.at < 60_000) return priceCache.box.value;
  try {
    const res = await fetch(
      "https://coins.llama.fi/prices/current/coingecko:ethereum,coingecko:usd-coin,coingecko:tether,coingecko:pudgy-penguins",
      { signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) throw new Error(`DefiLlama ${res.status}`);
    const body = (await res.json()) as { coins?: Record<string, { price?: number }> };
    const eth = body.coins?.["coingecko:ethereum"]?.price ?? 2500;
    const usdc = body.coins?.["coingecko:usd-coin"]?.price ?? 1;
    const usdt = body.coins?.["coingecko:tether"]?.price ?? 1;
    const pengu = body.coins?.["coingecko:pudgy-penguins"]?.price ?? 0;
    const prices: Record<LeaderboardSymbol, number> = {
      ETH: eth,
      WETH: eth,
      USDC: usdc,
      USDT: usdt,
      PENGU: pengu,
    };
    priceCache.box = { at: now, value: prices };
    return prices;
  } catch {
    if (priceCache.box) return priceCache.box.value;
    return { ETH: 1400, WETH: 1400, USDC: 1, USDT: 1, PENGU: 0.003 };
  }
}

function extractXHandle(text?: string | null): string | null {
  if (!text) return null;
  const urlMatch = text.match(/(?:https?:\/\/)?(?:www\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,15})\b/i);
  if (urlMatch) {
    const handle = urlMatch[1];
    if (!["home", "search", "explore", "intent", "i", "status"].includes(handle.toLowerCase())) {
      return handle;
    }
  }
  const atMatch = text.match(/(?:^|\s)@([A-Za-z0-9_]{2,15})\b/);
  return atMatch ? atMatch[1] : null;
}

async function fetchProfile(address: Address, kind: WalletKind): Promise<HolderProfile | null> {
  const key = address.toLowerCase();
  const now = Date.now();
  const cached = portalCache.get(key);
  if (cached && now - cached.at < 15 * 60_000) return cached.value;

  let profile: HolderProfile | null = null;
  try {
    const res = await fetch(`https://backend.portal.abs.xyz/api/user/address/${address}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const body = (await res.json()) as {
        user?: {
          name?: string;
          description?: string;
          tier?: number;
          overrideProfilePictureUrl?: string;
          badges?: Array<{ badge?: { icon?: string }; claimed?: boolean }>;
        };
      };
      const u = body.user;
      if (u) {
        const rawName = u.name?.trim() || null;
        const username = rawName && rawName.toLowerCase() !== key ? rawName : null;
        const avatar =
          u.overrideProfilePictureUrl && /^https?:\/\//i.test(u.overrideProfilePictureUrl)
            ? u.overrideProfilePictureUrl
            : null;
        const bio = u.description?.trim() || null;
        const hasTwitterBadge = Boolean(u.badges?.some((b) => b.claimed && b.badge?.icon === "twitter"));
        profile = {
          username,
          avatar,
          tier: typeof u.tier === "number" ? u.tier : null,
          bio,
          hasTwitterBadge,
          xHandle: extractXHandle(bio),
          ens: null,
          farcaster: null,
        };
      }
    }
  } catch {
    /* Best-effort profile lookup */
  }

  // Enrich EOAs (or wallets missing an X handle) via Web3.bio for ENS/X/Farcaster
  if (kind !== "Contract" && !profile?.xHandle) {
    try {
      const res = await fetch(`https://api.web3.bio/profile/${address}`, {
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const items = (await res.json()) as Array<{
          platform?: string;
          identity?: string;
          displayName?: string;
          avatar?: string | null;
          links?: { twitter?: { handle?: string } };
        }>;
        if (Array.isArray(items)) {
          let xHandle: string | null = null;
          let ens: string | null = null;
          let farcaster: string | null = null;
          let avatar: string | null = null;
          for (const item of items) {
            if (!xHandle && item.links?.twitter?.handle) xHandle = item.links.twitter.handle;
            if (!ens && item.platform === "ens" && item.identity) ens = item.identity;
            if (!farcaster && item.platform === "farcaster" && item.identity) farcaster = item.identity;
            if (!avatar && item.avatar && /^https?:\/\//i.test(item.avatar)) avatar = item.avatar;
          }
          if (xHandle || ens || farcaster) {
            profile = {
              username: profile?.username ?? ens ?? farcaster ?? null,
              avatar: profile?.avatar ?? avatar,
              tier: profile?.tier ?? null,
              bio: profile?.bio ?? null,
              hasTwitterBadge: profile?.hasTwitterBadge ?? false,
              xHandle: profile?.xHandle ?? xHandle,
              ens,
              farcaster,
            };
          }
        }
      }
    } catch {
      /* Optional enrichment */
    }
  }

  portalCache.set(key, { at: now, value: profile });
  return profile;
}

async function fetchRecentAddresses(): Promise<Address[]> {
  const now = Date.now();
  if (recentCache.box && now - recentCache.box.at < 120_000) return recentCache.box.value;
  const found = new Set<Address>();
  const tokenAddrs = LEADERBOARD_TOKENS.filter((t) => t.address).map((t) => t.address!);
  await Promise.all(
    tokenAddrs.map(async (addr) => {
      try {
        const res = await fetch(
          `https://block-explorer-api.mainnet.abs.xyz/tokens/${addr}/transfers?limit=40`,
          { signal: AbortSignal.timeout(4000) },
        );
        if (!res.ok) return;
        const body = (await res.json()) as { items?: Array<{ to?: string; from?: string }> };
        for (const item of body.items ?? []) {
          for (const candidate of [item.to, item.from]) {
            if (candidate && isAddress(candidate)) found.add(getAddress(candidate));
          }
        }
      } catch {
        /* Keep seed list working even if explorer feed is slow */
      }
    }),
  );
  const list = [...found];
  recentCache.box = { at: now, value: list };
  return list;
}

async function mapPool<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

export async function getLeaderboard({
  includeContracts = false,
  force = false,
}: {
  includeContracts?: boolean;
  force?: boolean;
} = {}): Promise<LeaderboardResponse> {
  const cacheKey = includeContracts ? "all" : "users";
  const now = Date.now();
  const cached = boardCache.get(cacheKey);
  if (!force && cached && now - cached.at < 45_000) return cached.value;

  const [prices, blockNumber, recent] = await Promise.all([
    getPrices(),
    client.getBlockNumber(),
    fetchRecentAddresses(),
  ]);

  const seedMap = new Map<string, SeedWallet>();
  for (const s of LEADERBOARD_SEEDS) {
    seedMap.set(s.address.toLowerCase(), s);
  }
  for (const addr of recent) {
    const k = addr.toLowerCase();
    if (!seedMap.has(k)) seedMap.set(k, { address: addr, kind: "EOA" });
  }

  const candidates = [...seedMap.values()].filter((w) => includeContracts || w.kind !== "Contract");

  // Fetch all 5 token balances for every candidate via batched Multicall3
  const CHUNK = 80;
  const rawBalances = new Map<string, Record<LeaderboardSymbol, number>>();
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const slice = candidates.slice(i, i + CHUNK);
    const calls = slice.flatMap((w) =>
      LEADERBOARD_TOKENS.map((t) =>
        t.address
          ? {
              address: t.address,
              abi: erc20Abi,
              functionName: "balanceOf" as const,
              args: [w.address] as const,
            }
          : {
              address: MULTICALL3,
              abi: getEthBalanceAbi,
              functionName: "getEthBalance" as const,
              args: [w.address] as const,
            },
      ),
    );
    const results = await client.multicall({ contracts: calls, blockNumber, allowFailure: true });
    slice.forEach((w, wi) => {
      const rec = {} as Record<LeaderboardSymbol, number>;
      LEADERBOARD_TOKENS.forEach((t, ti) => {
        const res = results[wi * LEADERBOARD_TOKENS.length + ti];
        rec[t.symbol] = res.status === "success" ? Number(formatUnits(res.result as bigint, t.decimals)) : 0;
      });
      rawBalances.set(w.address.toLowerCase(), rec);
    });
  }

  const ethPrice = prices.ETH || 1;
  const ranked = candidates
    .map((w) => {
      const b = rawBalances.get(w.address.toLowerCase())!;
      const usdValue =
        b.ETH * prices.ETH +
        b.WETH * prices.WETH +
        b.USDC * prices.USDC +
        b.USDT * prices.USDT +
        b.PENGU * prices.PENGU;
      const ethValue = usdValue / ethPrice;
      return { address: w.address, kind: w.kind, ethValue, usdValue, balances: b };
    })
    .filter((r) => r.ethValue > 0.0001)
    .sort((a, b) => b.ethValue - a.ethValue)
    .slice(0, 100);

  // Enrich top 100 with Abstract Portal + Web3.bio profiles concurrently
  const profiles = await mapPool(ranked, 20, (r) => fetchProfile(r.address, r.kind));

  const totals = {
    ethValue: 0,
    usdValue: 0,
    tokens: { ETH: 0, WETH: 0, USDC: 0, USDT: 0, PENGU: 0 } as Record<LeaderboardSymbol, number>,
  };
  const entries: LeaderboardEntry[] = ranked.map((r, i) => {
    totals.ethValue += r.ethValue;
    totals.usdValue += r.usdValue;
    for (const t of LEADERBOARD_TOKENS) totals.tokens[t.symbol] += r.balances[t.symbol];
    return {
      rank: i + 1,
      ...r,
      profile: profiles[i],
    };
  });

  const payload: LeaderboardResponse = {
    blockNumber: blockNumber.toString(),
    updatedAt: new Date().toISOString(),
    prices,
    totals,
    entries,
    totalCandidates: candidates.length,
  };
  boardCache.set(cacheKey, { at: now, value: payload });
  return payload;
}
