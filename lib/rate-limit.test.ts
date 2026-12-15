import { describe, expect, it } from "vitest";
import {
  checkRateLimit,
  clientIpFromHeaders,
  createMemoryRateLimitStore,
  rateLimitHeaders,
} from "./rate-limit";

describe("rate limiter", () => {
  it("enforces limits and supports weighted batch cost", async () => {
    const store = createMemoryRateLimitStore();
    const first = await checkRateLimit({
      bucket: "rpc:ip",
      identifier: "1.2.3.4",
      limit: 10,
      windowMs: 60_000,
      cost: 6,
      store,
    });
    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(4);
    expect(rateLimitHeaders(first)["Retry-After"]).toBeUndefined();

    const second = await checkRateLimit({
      bucket: "rpc:ip",
      identifier: "1.2.3.4",
      limit: 10,
      windowMs: 60_000,
      cost: 5,
      store,
    });
    expect(second.allowed).toBe(false);
    expect(second.remaining).toBe(0);
    expect(Number(rateLimitHeaders(second)["Retry-After"])).toBeGreaterThanOrEqual(1);
  });

  it("extracts client IP from proxy headers", () => {
    expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": "10.0.0.1, 203.0.113.5" }))).toBe(
      "203.0.113.5",
    );
    expect(clientIpFromHeaders(new Headers({ "x-real-ip": "198.51.100.9" }))).toBe("198.51.100.9");
    expect(clientIpFromHeaders(new Headers())).toBe("local");
  });
});

it("does not charge the global budget when the client has exhausted its quota", async () => {
  const { admitRequest } = await import("./rate-limit");
  const store = createMemoryRateLimitStore();
  const opts = { bucket: "test", limit: 1, globalLimit: 2, windowMs: 60000, store };
  expect((await admitRequest({ ...opts, identifier: "a" })).allowed).toBe(true);
  expect((await admitRequest({ ...opts, identifier: "a" })).allowed).toBe(false);
  expect((await admitRequest({ ...opts, identifier: "b" })).allowed).toBe(true);
  expect((await admitRequest({ ...opts, identifier: "c" })).allowed).toBe(false);
});
