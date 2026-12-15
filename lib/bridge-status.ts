import {
  createPublicClient,
  fallback,
  formatUnits,
  http,
  pad,
  parseAbi,
  zeroAddress,
  type Address,
} from "viem";
import { abstract } from "viem/chains";
import { getUpstashConfig, runRedisCommand, upstashPipeline } from "./redis";

export type BridgeStatusState = "live" | "paused" | "unavailable";

export type BridgeRouteStatus = {
  id: "native-eth" | "stargate-eth" | "stargate-usdc" | "stargate-usdt";
  label: string;
  bridge: "native" | "stargate";
  symbol: "ETH" | "USDC" | "USDT";
  status: BridgeStatusState;
  eta: string;
  detail: string;
  maxLiquidity?: string;
};

export type BridgeStatusResponse = {
  checkedAt: number;
  routes: BridgeRouteStatus[];
};

const L2_SHARED_BRIDGE: Address = "0x0000000000000000000000000000000000010003";
const STARGATE_ETH_POOL: Address = "0x221F0E1280Ec657503ca55c708105F1e1529527D";
const STARGATE_USDC_OFT: Address = "0x91a5Fe991ccB876d22847967CEd24dCd7A426e0E";
const STARGATE_USDT_OFT: Address = "0x943C484278b8bE05D119DfC73CfAa4c9D8f11A76";
const LAYERZERO_ETHEREUM_EID = 30101;

const CACHE_KEY = "gnabs:bridge-status:v1";
const CACHE_TTL_MS = 60_000;

const pausedAbi = parseAbi(["function paused() view returns (bool)"]);
const quoteOftAbi = parseAbi([
  "function quoteOFT((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam) view returns ((uint256 minAmountLD, uint256 maxAmountLD) limit, (int256 feeAmountLD, string description)[] oftFeeDetails, (uint256 amountSentLD, uint256 amountReceivedLD) receipt)",
]);

const client = createPublicClient({
  chain: abstract,
  transport: fallback([
    ...(process.env.ABSTRACT_RPC_URL ? [http(process.env.ABSTRACT_RPC_URL, { retryCount: 1 })] : []),
    http("https://abstract.drpc.org", { retryCount: 1 }),
    http("https://api.mainnet.abs.xyz", { retryCount: 1 }),
  ]),
});

let memoryCache: { expiresAt: number; data: BridgeStatusResponse } | null = null;
let inflight: Promise<BridgeStatusResponse> | null = null;

function makeProbeParam(amountLD: bigint) {
  return {
    dstEid: LAYERZERO_ETHEREUM_EID,
    to: pad(zeroAddress, { size: 32 }),
    amountLD,
    minAmountLD: 0n,
    extraOptions: "0x" as const,
    composeMsg: "0x" as const,
    oftCmd: "0x" as const,
  };
}

export function formatCompactLiquidity(raw: bigint, decimals: number, symbol: string): string {
  const num = Number(formatUnits(raw, decimals));
  if (!Number.isFinite(num) || num <= 0) return `0 ${symbol}`;
  if (symbol === "ETH") {
    return `${num >= 100 ? num.toFixed(1) : num.toFixed(2)} ETH`;
  }
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M ${symbol}`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k ${symbol}`;
  return `${num.toFixed(0)} ${symbol}`;
}

export function interpretStargateQuoteResult(
  res:
    | { status: "success"; result: readonly [{ minAmountLD: bigint; maxAmountLD: bigint }, unknown, unknown] }
    | { status: "failure"; error: Error },
  meta: {
    id: "stargate-eth" | "stargate-usdc" | "stargate-usdt";
    label: string;
    symbol: "ETH" | "USDC" | "USDT";
    decimals: number;
  },
): BridgeRouteStatus {
  if (res.status === "success") {
    const maxLD = res.result[0].maxAmountLD;
    if (maxLD <= 0n) {
      return {
        id: meta.id,
        label: meta.label,
        bridge: "stargate",
        symbol: meta.symbol,
        status: "paused",
        eta: "~1–5m",
        detail: `No Ethereum liquidity currently available in Stargate's ${meta.symbol} pool.`,
      };
    }
    const maxLiquidity = formatCompactLiquidity(maxLD, meta.decimals, meta.symbol);
    return {
      id: meta.id,
      label: meta.label,
      bridge: "stargate",
      symbol: meta.symbol,
      status: "live",
      eta: "~1–5m",
      maxLiquidity,
      detail: `Live onchain · ~1–5 min automatic delivery to Ethereum (up to ${maxLiquidity} available).`,
    };
  }

  const msg = res.error instanceof Error ? res.error.message : String(res.error ?? "");
  if (msg.includes("0x1dd77766")) {
    return {
      id: meta.id,
      label: meta.label,
      bridge: "stargate",
      symbol: meta.symbol,
      status: "paused",
      eta: "~1–5m",
      detail:
        meta.symbol === "ETH"
          ? "Paused onchain (FeeLib_Paused). Use Abstract Native Bridge for ETH."
          : `Stargate's Abstract ${meta.symbol} pool is currently paused onchain.`,
    };
  }

  return {
    id: meta.id,
    label: meta.label,
    bridge: "stargate",
    symbol: meta.symbol,
    status: "unavailable",
    eta: "~1–5m",
    detail: `Could not quote Stargate ${meta.symbol} pool right now.`,
  };
}

async function readRedisCache(): Promise<BridgeStatusResponse | null> {
  const upstash = getUpstashConfig();
  if (upstash) {
    try {
      const rows = await upstashPipeline(upstash, [["GET", CACHE_KEY]]);
      const raw = rows[0]?.result;
      if (typeof raw === "string") return JSON.parse(raw) as BridgeStatusResponse;
    } catch {
      return null;
    }
    return null;
  }

  try {
    const raw = await runRedisCommand((redis) => redis.get(CACHE_KEY));
    if (raw) return JSON.parse(raw) as BridgeStatusResponse;
  } catch {
    return null;
  }
  return null;
}

async function writeRedisCache(data: BridgeStatusResponse): Promise<void> {
  const payload = JSON.stringify(data);
  const ttlSec = Math.ceil(CACHE_TTL_MS / 1000);
  const upstash = getUpstashConfig();
  if (upstash) {
    try {
      await upstashPipeline(upstash, [["SET", CACHE_KEY, payload, "EX", ttlSec]]);
    } catch {
      // ignore cache write failure
    }
    return;
  }

  try {
    await runRedisCommand((redis) => redis.set(CACHE_KEY, payload, "EX", ttlSec));
  } catch {
    // ignore cache write failure
  }
}

async function fetchBridgeStatusOnchain(): Promise<BridgeStatusResponse> {
  const results = await client.multicall({
    allowFailure: true,
    contracts: [
      {
        address: L2_SHARED_BRIDGE,
        abi: pausedAbi,
        functionName: "paused",
      },
      {
        address: STARGATE_ETH_POOL,
        abi: quoteOftAbi,
        functionName: "quoteOFT",
        args: [makeProbeParam(10_000_000_000_000_000n)],
      },
      {
        address: STARGATE_USDC_OFT,
        abi: quoteOftAbi,
        functionName: "quoteOFT",
        args: [makeProbeParam(10_000_000n)],
      },
      {
        address: STARGATE_USDT_OFT,
        abi: quoteOftAbi,
        functionName: "quoteOFT",
        args: [makeProbeParam(10_000_000n)],
      },
    ],
  });

  const [nativeRes, ethRes, usdcRes, usdtRes] = results;

  const nativeRoute: BridgeRouteStatus =
    nativeRes.status === "success"
      ? nativeRes.result
        ? {
            id: "native-eth",
            label: "Native ETH",
            bridge: "native",
            symbol: "ETH",
            status: "paused",
            eta: "~24h + claim",
            detail: "Abstract L2 shared bridge reports paused onchain.",
          }
        : {
            id: "native-eth",
            label: "Native ETH",
            bridge: "native",
            symbol: "ETH",
            status: "live",
            eta: "~24h + claim",
            detail: "Live onchain · Official Abstract L2→L1 withdrawal (~24h timelock + Ethereum claim tx).",
          }
      : {
          id: "native-eth",
          label: "Native ETH",
          bridge: "native",
          symbol: "ETH",
          status: "unavailable",
          eta: "~24h + claim",
          detail: "Could not read Abstract native bridge status right now.",
        };

  const routes: BridgeRouteStatus[] = [
    nativeRoute,
    interpretStargateQuoteResult(
      ethRes as Parameters<typeof interpretStargateQuoteResult>[0],
      { id: "stargate-eth", label: "Stargate ETH", symbol: "ETH", decimals: 18 },
    ),
    interpretStargateQuoteResult(
      usdcRes as Parameters<typeof interpretStargateQuoteResult>[0],
      { id: "stargate-usdc", label: "Stargate USDC", symbol: "USDC", decimals: 6 },
    ),
    interpretStargateQuoteResult(
      usdtRes as Parameters<typeof interpretStargateQuoteResult>[0],
      { id: "stargate-usdt", label: "Stargate USDT", symbol: "USDT", decimals: 6 },
    ),
  ];

  return { checkedAt: Date.now(), routes };
}

export async function getBridgeStatus(): Promise<BridgeStatusResponse> {
  const now = Date.now();
  if (memoryCache && memoryCache.expiresAt > now) {
    return memoryCache.data;
  }

  if (inflight) return inflight;

  inflight = (async () => {
    const cached = await readRedisCache();
    if (cached && now - cached.checkedAt < CACHE_TTL_MS) {
      memoryCache = { expiresAt: cached.checkedAt + CACHE_TTL_MS, data: cached };
      return cached;
    }

    const fresh = await fetchBridgeStatusOnchain();
    memoryCache = { expiresAt: fresh.checkedAt + CACHE_TTL_MS, data: fresh };
    void writeRedisCache(fresh);
    return fresh;
  })().finally(() => {
    inflight = null;
  });

  return inflight;
}
