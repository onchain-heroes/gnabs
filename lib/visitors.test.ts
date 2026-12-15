import { describe, expect, it } from "vitest";
import { createMemoryVisitorStore, getVisitorStats, hashVisitor, recordVisit } from "./visitors";

describe("visitor counter", () => {
  it("hashes IP and user-agent deterministically without leaking raw IP", () => {
    const a = hashVisitor("203.0.113.42", "Mozilla/5.0");
    const b = hashVisitor("203.0.113.42", "Mozilla/5.0");
    const c = hashVisitor("203.0.113.43", "Mozilla/5.0");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toContain("203.0.113.42");
    expect(a).toHaveLength(24);
  });

  it("deduplicates unique visitors while incrementing total visits", async () => {
    const store = createMemoryVisitorStore();
    expect(await getVisitorStats(store)).toEqual({ visitors: 0, visits: 0 });

    const first = await recordVisit("198.51.100.1", "Chrome", store);
    expect(first).toEqual({ visitors: 1, visits: 1 });

    const repeat = await recordVisit("198.51.100.1", "Chrome", store);
    expect(repeat).toEqual({ visitors: 1, visits: 2 });

    const secondVisitor = await recordVisit("198.51.100.2", "Safari", store);
    expect(secondVisitor).toEqual({ visitors: 2, visits: 3 });

    expect(await getVisitorStats(store)).toEqual({ visitors: 2, visits: 3 });
  });
});
