import { describe, expect, it } from "vitest";
import { parseAddresses } from "./parse";
import { formatAmount } from "./format";

const A = "0x3439153EB7AF838Ad19d56E1571FBD09333C2809";

describe("parseAddresses", () => {
  it("splits on commas, spaces and newlines and dedupes case-insensitively", () => {
    const r = parseAddresses(`${A.toLowerCase()}, ${A}\n0x84A71ccD554Cc1b02749b35d22F684CC8ec987e1`);
    expect(r.addresses).toEqual([A, "0x84A71ccD554Cc1b02749b35d22F684CC8ec987e1"]);
    expect(r.invalid).toEqual([]);
  });

  it("reports invalid entries", () => {
    expect(parseAddresses("0x123 hello").invalid).toEqual(["0x123", "hello"]);
  });

  it("caps the number of wallets", () => {
    const many = Array.from({ length: 51 }, (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}`);
    const r = parseAddresses(many.join(","));
    expect(r.tooMany).toBe(true);
    expect(r.addresses).toHaveLength(50);
  });
});

describe("formatAmount", () => {
  it("formats with separators and trims zeros", () => {
    expect(formatAmount("1234567890000000000000", 18)).toBe("1,234.56789");
    expect(formatAmount("1500000", 6)).toBe("1.5");
    expect(formatAmount("0", 18)).toBe("0");
    expect(formatAmount("1", 18)).toBe("<0.000001");
  });
});
