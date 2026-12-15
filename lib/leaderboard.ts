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
import { SEED_PROFILES, type HolderProfile } from "./leaderboard-profiles";
import { LEADERBOARD_SEEDS, type SeedWallet, type WalletKind } from "./leaderboard-seeds";

export type { HolderProfile };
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

export type LeaderboardEntry = {
  rank: number;
  address: Address;
  kind: WalletKind;
  ethValue: number;
  usdValue: number;
  balances: Record<LeaderboardSymbol, number>;
  profile: HolderProfile | null;
};

export type LeaderboardGroup = {
  totals: {
    ethValue: number;
    usdValue: number;
    tokens: Record<LeaderboardSymbol, number>;
  };
  entries: LeaderboardEntry[];
};

export type LeaderboardResponse = {
  blockNumber: string;
  updatedAt: string;
  prices: Record<LeaderboardSymbol, number>;
  /** Default view (users = AGW + EOA, or all when ?contracts=1 is requested) */
  totals: LeaderboardGroup["totals"];
  entries: LeaderboardEntry[];
  /** Both pre-computed slices from the same single RPC snapshot so UI tab switches make 0 API calls */
  groups: {
    users: LeaderboardGroup;
    all: LeaderboardGroup;
  };
  totalCandidates: number;
};

const RPC_URL = process.env.ABSTRACT_RPC_URL || "https://api.mainnet.abs.xyz";
const client = createPublicClient({
  chain: abstract,
  transport: http(RPC_URL, { batch: { batchSize: 10, wait: 10 }, retryCount: 2 }),
});
const MULTICALL3 = abstract.contracts.multicall3.address;
const multicallHelpersAbi = parseAbi([
  "function getBlockNumber() view returns (uint256 blockNumber)",
  "function getEthBalance(address addr) view returns (uint256 balance)",
]);

const SNAPSHOT_TTL_MS = 60_000; // Fresh for 60s
const SNAPSHOT_STALE_MS = 5 * 60_000; // Serve stale instantly up to 5m while revalidating
const REFRESH_COOLDOWN_MS = 20_000; // Prevent ?refresh=1 button spam
const PRICE_TTL_MS = 60_000;
const RECENT_TTL_MS = 5 * 60_000;
const LIVE_PROFILE_TTL_MS = 6 * 60 * 60_000; // 6h for newly discovered wallets

const SEED_MAP = new Map<string, SeedWallet>(
  LEADERBOARD_SEEDS.map((s) => [s.address.toLowerCase(), s]),
);

const MIN_RECENT_RAW: Record<string, bigint> = {
  "0x3439153eb7af838ad19d56e1571fbd09333c2809": 50_000_000_000_000_000n, // 0.05 WETH
  "0x84a71ccd554cc1b02749b35d22f684cc8ec987e1": 50_000_000n, // $50 USDC
  "0x0709f39376deee2a2dfc94a58edeb2eb9df012bd": 50_000_000n, // $50 USDT
  "0x9ebe3a824ca958e4b3da772d2065518f009cba62": 15_000n * 10n ** 18n, // 15k PENGU
};

type CacheBox<T> = { at: number; value: T };

type Snapshot = {
  blockNumber: string;
  updatedAt: string;
  prices: Record<LeaderboardSymbol, number>;
  users: LeaderboardGroup;
  all: LeaderboardGroup;
  totalCandidates: number;
};

let priceBox: CacheBox<Record<LeaderboardSymbol, number>> | null = null;
let priceInflight: Promise<Record<LeaderboardSymbol, number>> | null = null;

let recentBox: CacheBox<Address[]> | null = null;
let recentInflight: Promise<Address[]> | null = null;

let snapshotBox: CacheBox<Snapshot> | null = null;
let snapshotInflight: Promise<Snapshot> | null = null;

const liveProfileCache = new Map<string, CacheBox<HolderProfile | null>>();
const liveProfileInflight = new Map<string, Promise<HolderProfile | null>>();

function getPrices(): Promise<Record<LeaderboardSymbol, number>> {
  const now = Date.now();
  if (priceBox && now - priceBox.at < PRICE_TTL_MS) return Promise.resolve(priceBox.value);
  if (priceInflight) return priceInflight;
  priceInflight = (async () => {
    try {
      const res = await fetch(
        "https://coins.llama.fi/prices/current/coingecko:ethereum,coingecko:usd-coin,coingecko:tether,coingecko:pudgy-penguins",
        { signal: AbortSignal.timeout(5000), next: { revalidate: 60 } },
      );
      if (!res.ok) throw new Error(`DefiLlama ${res.status}`);
      const body = (await res.json()) as { coins?: Record<string, { price?: number }> };
      const eth = body.coins?.["coingecko:ethereum"]?.price ?? 1400;
      const usdc = body.coins?.["coingecko:usd-coin"]?.price ?? 1;
      const usdt = body.coins?.["coingecko:tether"]?.price ?? 1;
      const pengu = body.coins?.["coingecko:pudgy-penguins"]?.price ?? 0.003;
      const prices: Record<LeaderboardSymbol, number> = {
        ETH: eth,
        WETH: eth,
        USDC: usdc,
        USDT: usdt,
        PENGU: pengu,
      };
      priceBox = { at: Date.now(), value: prices };
      return prices;
    } catch {
      if (priceBox) return priceBox.value;
      return { ETH: 1400, WETH: 1400, USDC: 1, USDT: 1, PENGU: 0.003 };
    } finally {
      priceInflight = null;
    }
  })();
  return priceInflight;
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

function getProfile(address: Address, kind: WalletKind): Promise<HolderProfile | null> {
  const key = address.toLowerCase();

  // Zero outbound API calls for all pre-baked seed wallets (whether they have a profile or not)
  if (SEED_MAP.has(key)) {
    return Promise.resolve(SEED_PROFILES[key] ?? null);
  }
  if (kind === "Contract") return Promise.resolve(null);

  const now = Date.now();
  const cached = liveProfileCache.get(key);
  if (cached && now - cached.at < LIVE_PROFILE_TTL_MS) return Promise.resolve(cached.value);
  const existing = liveProfileInflight.get(key);
  if (existing) return existing;

  const task = (async () => {
    let profile: HolderProfile | null = null;
    try {
      const res = await fetch(`https://backend.portal.abs.xyz/api/user/address/${address}`, {
        signal: AbortSignal.timeout(3500),
        next: { revalidate: 21600 },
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
          const hasTwitterBadge = Boolean(u.badges?.some((b) => b.claimed && b.badge?.icon === "twitter"));
          profile = {
            username,
            avatar,
            tier: typeof u.tier === "number" ? u.tier : null,
            hasTwitterBadge,
            xHandle: extractXHandle(u.description),
            ens: null,
            farcaster: null,
          };
        }
      }
    } catch {
      /* Best-effort */
    }
    liveProfileCache.set(key, { at: Date.now(), value: profile });
    liveProfileInflight.delete(key);
    return profile;
  })();

  liveProfileInflight.set(key, task);
  return task;
}

/** Non-blocking 5-min SWR discovery of non-dust wallets from recent Abstract transfers. */
function getRecentAddresses(): Address[] {
  const now = Date.now();
  if ((!recentBox || now - recentBox.at >= RECENT_TTL_MS) && !recentInflight) {
    recentInflight = (async () => {
      const found = new Set<Address>();
      const tokenAddrs = LEADERBOARD_TOKENS.filter((t) => t.address).map((t) => t.address!);
      await Promise.all(
        tokenAddrs.map(async (addr) => {
          const minRaw = MIN_RECENT_RAW[addr.toLowerCase()] ?? 0n;
          try {
            const res = await fetch(
              `https://block-explorer-api.mainnet.abs.xyz/tokens/${addr}/transfers?limit=25`,
              { signal: AbortSignal.timeout(3500), next: { revalidate: 300 } },
            );
            if (!res.ok) return;
            const body = (await res.json()) as {
              items?: Array<{ to?: string; from?: string; amount?: string }>;
            };
            for (const item of body.items ?? []) {
              try {
                if (item.amount && BigInt(item.amount) < minRaw) continue;
              } catch {
                continue;
              }
              for (const candidate of [item.to, item.from]) {
                if (candidate && isAddress(candidate)) {
                  const checksummed = getAddress(candidate);
                  if (!SEED_MAP.has(checksummed.toLowerCase())) found.add(checksummed);
                }
              }
            }
          } catch {
            /* Keep seed list working */
          }
        }),
      );
      const list = [...found].slice(0, 30);
      recentBox = { at: Date.now(), value: list };
      recentInflight = null;
      return list;
    })();
  }
  return recentBox?.value ?? [];
}

function buildGroup(
  ranked: Array<{
    address: Address;
    kind: WalletKind;
    ethValue: number;
    usdValue: number;
    balances: Record<LeaderboardSymbol, number>;
  }>,
  profiles: Map<string, HolderProfile | null>,
): LeaderboardGroup {
  const top = ranked.slice(0, 100);
  const totals = {
    ethValue: 0,
    usdValue: 0,
    tokens: { ETH: 0, WETH: 0, USDC: 0, USDT: 0, PENGU: 0 } as Record<LeaderboardSymbol, number>,
  };
  const entries: LeaderboardEntry[] = top.map((r, i) => {
    totals.ethValue += r.ethValue;
    totals.usdValue += r.usdValue;
    for (const t of LEADERBOARD_TOKENS) totals.tokens[t.symbol] += r.balances[t.symbol];
    return {
      rank: i + 1,
      ...r,
      profile: profiles.get(r.address.toLowerCase()) ?? null,
    };
  });
  return { totals, entries };
}

async function computeSnapshot(): Promise<Snapshot> {
  const recent = getRecentAddresses();
  const candidates: SeedWallet[] = [
    ...LEADERBOARD_SEEDS,
    ...recent.map((address): SeedWallet => ({ address, kind: "EOA" })),
  ];

  // ONE single Multicall3 eth_call fetches blockNumber + all 5 balances for all candidates atomically!
  const contracts = [
    { address: MULTICALL3, abi: multicallHelpersAbi, functionName: "getBlockNumber" as const },
    ...candidates.flatMap((w) =>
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
              abi: multicallHelpersAbi,
              functionName: "getEthBalance" as const,
              args: [w.address] as const,
            },
      ),
    ),
  ];

  const [prices, mcResults] = await Promise.all([
    getPrices(),
    client.multicall({ contracts, allowFailure: true, batchSize: 0 }),
  ]);

  const blockRes = mcResults[0];
  const blockNumber =
    blockRes?.status === "success"
      ? (blockRes.result as bigint).toString()
      : (await client.getBlockNumber()).toString();

  const ethPrice = prices.ETH || 1;
  const allScored = candidates
    .map((w, wi) => {
      const b = {} as Record<LeaderboardSymbol, number>;
      LEADERBOARD_TOKENS.forEach((t, ti) => {
        const res = mcResults[1 + wi * LEADERBOARD_TOKENS.length + ti];
        b[t.symbol] = res?.status === "success" ? Number(formatUnits(res.result as bigint, t.decimals)) : 0;
      });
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
    .sort((a, b) => b.ethValue - a.ethValue);

  const usersRanked = allScored.filter((r) => r.kind !== "Contract");
  const visible = new Map<string, { address: Address; kind: WalletKind }>();
  for (const r of [...usersRanked.slice(0, 100), ...allScored.slice(0, 100)]) {
    visible.set(r.address.toLowerCase(), { address: r.address, kind: r.kind });
  }

  // Pre-baked seed wallets resolve synchronously with 0 network calls; only novel recent addrs fetch once.
  const profileEntries = await Promise.all(
    [...visible.entries()].map(async ([k, w]) => [k, await getProfile(w.address, w.kind)] as const),
  );
  const profileMap = new Map<string, HolderProfile | null>(profileEntries);

  return {
    blockNumber,
    updatedAt: new Date().toISOString(),
    prices,
    users: buildGroup(usersRanked, profileMap),
    all: buildGroup(allScored, profileMap),
    totalCandidates: candidates.length,
  };
}

function refreshSnapshot(): Promise<Snapshot> {
  if (snapshotInflight) return snapshotInflight;
  snapshotInflight = computeSnapshot()
    .then((snap) => {
      snapshotBox = { at: Date.now(), value: snap };
      return snap;
    })
    .finally(() => {
      snapshotInflight = null;
    });
  return snapshotInflight;
}

export async function getLeaderboard({
  includeContracts = false,
  force = false,
}: {
  includeContracts?: boolean;
  force?: boolean;
} = {}): Promise<LeaderboardResponse> {
  const now = Date.now();
  let snap: Snapshot;

  if (snapshotBox) {
    const age = now - snapshotBox.at;
    if (force && age >= REFRESH_COOLDOWN_MS) {
      snap = await refreshSnapshot();
    } else if (age < SNAPSHOT_TTL_MS) {
      snap = snapshotBox.value;
    } else if (age < SNAPSHOT_STALE_MS) {
      // Stale-while-revalidate: return warm snapshot immediately and refresh once in background
      void refreshSnapshot().catch(() => {});
      snap = snapshotBox.value;
    } else {
      snap = await refreshSnapshot();
    }
  } else {
    snap = await refreshSnapshot();
  }

  const active = includeContracts ? snap.all : snap.users;
  return {
    blockNumber: snap.blockNumber,
    updatedAt: snap.updatedAt,
    prices: snap.prices,
    totals: active.totals,
    entries: active.entries,
    groups: {
      users: snap.users,
      all: snap.all,
    },
    totalCandidates: snap.totalCandidates,
  };
}
