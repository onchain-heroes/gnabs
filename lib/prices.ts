const LLAMA_URL =
  "https://coins.llama.fi/prices/current/coingecko:ethereum,coingecko:usd-coin,coingecko:tether,coingecko:pudgy-penguins";
const PRICE_TTL_MS = 60_000;

export type TokenPrices = Record<string, number | null>;

let cached: { at: number; prices: TokenPrices } | null = null;
let inflight: Promise<TokenPrices> | null = null;

export async function getTokenPrices(): Promise<TokenPrices> {
  const now = Date.now();
  if (cached && now - cached.at < PRICE_TTL_MS) return cached.prices;
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const res = await fetch(LLAMA_URL, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(`DefiLlama ${res.status}`);
      const body = (await res.json()) as { coins?: Record<string, { price?: number }> };
      const eth = typeof body.coins?.["coingecko:ethereum"]?.price === "number"
        ? body.coins["coingecko:ethereum"].price
        : null;
      const usdc = typeof body.coins?.["coingecko:usd-coin"]?.price === "number"
        ? body.coins["coingecko:usd-coin"].price
        : null;
      const usdt = typeof body.coins?.["coingecko:tether"]?.price === "number"
        ? body.coins["coingecko:tether"].price
        : null;
      const pengu = typeof body.coins?.["coingecko:pudgy-penguins"]?.price === "number"
        ? body.coins["coingecko:pudgy-penguins"].price
        : null;

      const prices: TokenPrices = {
        ETH: eth,
        WETH: eth,
        USDC: usdc,
        USDT: usdt,
        PENGU: pengu,
      };
      cached = { at: Date.now(), prices };
      return prices;
    } catch {
      if (cached && now - cached.at < 5 * PRICE_TTL_MS) return cached.prices;
      return { ETH: null, WETH: null, USDC: null, USDT: null, PENGU: null };
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}
