import { getAddress, isAddress, type Address } from "viem";
import { MAX_WALLETS } from "./tokens";

export type ParseResult = {
  addresses: Address[];
  invalid: string[];
  tooMany: boolean;
};

/** Split free text (commas, spaces, newlines) into unique checksummed addresses. */
export function parseAddresses(input: string): ParseResult {
  const parts = input
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const addresses: Address[] = [];
  const invalid: string[] = [];

  for (const part of parts) {
    if (!isAddress(part, { strict: false })) {
      invalid.push(part);
      continue;
    }
    const checksummed = getAddress(part);
    const key = checksummed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    addresses.push(checksummed);
  }

  const tooMany = addresses.length > MAX_WALLETS;
  return { addresses: addresses.slice(0, MAX_WALLETS), invalid, tooMany };
}
