import { afterEach, expect, it, vi } from "vitest";
import { getTcpRedis, runRedisCommand, upstashPipeline } from "./redis";
import { admitRequest } from "./rate-limit";
import { getPortalUsernames } from "./portal-usernames";

const { evalCommand, mget, set, disconnect } = vi.hoisted(() => ({
  evalCommand: vi.fn(), mget: vi.fn(), set: vi.fn(), disconnect: vi.fn(),
}));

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
    eval = evalCommand;
    mget = mget;
    set = set;
    disconnect = disconnect;
  },
}));

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.clearAllMocks(); });

it("shares one ready connection between concurrent callers", async () => {
  // Other cases may already have warmed the shared connection.
  vi.resetModules();
  const cold = await import("./redis");
  const [first, second] = await Promise.all([cold.getTcpRedis(), cold.getTcpRedis()]);
  expect(first?.status).toBe("ready");
  expect(first).toBe(second);
  expect(connect).toHaveBeenCalledTimes(1);
});

it("treats command errors inside HTTP 200 as store failures", async () => {
  vi.stubGlobal("fetch", async () => Response.json([{ error: "failed" }]));
  await expect(upstashPipeline({ url: "https://example.invalid", token: "" }, [["GET", "test"]]))
    .rejects.toThrow();
});

it.each(["eval", "mget", "set"])("backs off after %s times out and reconnects once", async method => {
  vi.useFakeTimers();
  const first = await getTcpRedis();
  const timeout = new Error("Command timed out");
  if (method === "eval") {
    evalCommand.mockRejectedValueOnce(timeout);
    const result = await admitRequest({ bucket: "timeout", identifier: "ip", windowMs: 1000, limit: 5, globalLimit: 10 });
    expect(result.allowed).toBe(true);
    expect(evalCommand).toHaveBeenCalledTimes(1);
  } else {
    if (method === "mget") mget.mockRejectedValueOnce(timeout);
    else {
      mget.mockResolvedValueOnce([null]);
      set.mockRejectedValueOnce(timeout);
    }
    const address = method === "mget"
      ? "0x1111111111111111111111111111111111111111"
      : "0x2222222222222222222222222222222222222222";
    await getPortalUsernames([address], { fetchFn: async () => new Response(null, { status: 404 }) });
    expect(set).toHaveBeenCalledTimes(method === "mget" ? 0 : 1);
  }
  expect(disconnect).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(4999);
  expect(await getTcpRedis()).toBeNull();
  await vi.advanceTimersByTimeAsync(1);
  const [next, other] = await Promise.all([getTcpRedis(), getTcpRedis()]);
  expect(next?.status).toBe("ready");
  expect(next).not.toBe(first);
  expect(next).toBe(other);
});

it("ignores late timeouts from a disconnected client", async () => {
  vi.useFakeTimers();
  let reject!: (error: Error) => void;
  const delayed = new Promise<never>((_, fail) => { reject = fail; });
  const late = runRedisCommand(() => delayed);
  const timeout = new Error("Command timed out");
  await expect(runRedisCommand(async () => { throw timeout; })).rejects.toBe(timeout);
  await vi.advanceTimersByTimeAsync(5000);
  const replacement = await getTcpRedis();
  reject(timeout);
  await expect(late).rejects.toBe(timeout);
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(await getTcpRedis()).toBe(replacement);
});
