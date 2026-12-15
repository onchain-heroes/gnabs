import { afterEach, expect, it, vi } from "vitest";
import { getTcpRedis, upstashPipeline } from "./redis";

const connect = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("ioredis", () => ({
  default: class {
    status = "wait";
    on() {}
    async connect() {
      this.status = "connecting";
      await connect();
      this.status = "ready";
    }
    disconnect() {}
  },
}));

afterEach(() => vi.unstubAllGlobals());

it("shares one ready connection between concurrent callers", async () => {
  const [first, second] = await Promise.all([getTcpRedis(), getTcpRedis()]);
  expect(first?.status).toBe("ready");
  expect(first).toBe(second);
  expect(connect).toHaveBeenCalledTimes(1);
});

it("treats command errors inside HTTP 200 as store failures", async () => {
  vi.stubGlobal("fetch", async () => Response.json([{ error: "failed" }]));
  await expect(upstashPipeline({ url: "https://example.invalid", token: "" }, [["GET", "test"]]))
    .rejects.toThrow();
});
