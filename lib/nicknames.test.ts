import { describe, expect, it } from "vitest";
import { MAX_NICKNAME_LENGTH, normalizeNickname } from "./nicknames";

describe("wallet nicknames", () => {
  it("trims, collapses whitespace, and caps length", () => {
    expect(normalizeNickname("  Main   AGW  ")).toBe("Main AGW");
    expect(normalizeNickname("   ")).toBe("");
    expect(normalizeNickname("a".repeat(MAX_NICKNAME_LENGTH + 10))).toHaveLength(MAX_NICKNAME_LENGTH);
  });
});
