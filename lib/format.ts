import { formatUnits } from "viem";

/** Human amount with thousands separators, trimmed to a sensible precision. */
export function formatAmount(raw: string, decimals: number, maxFraction = 6): string {
  const value = formatUnits(BigInt(raw), decimals);
  const [whole, fraction = ""] = value.split(".");
  const wholeFmt = BigInt(whole).toLocaleString("en-US");
  const frac = fraction.slice(0, maxFraction).replace(/0+$/, "");
  if (frac) return `${wholeFmt}.${frac}`;
  if (BigInt(whole) === 0n && BigInt(raw) > 0n) return `<0.${"0".repeat(maxFraction - 1)}1`;
  return wholeFmt;
}
