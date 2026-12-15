import { describe, expect, it, vi } from "vitest";
import type { Address } from "viem";
import {
  extractPortalUsername,
  getPortalUsernames,
  type UsernameCacheStore,
} from "./portal-usernames";

function makeMemoryStore(): UsernameCacheStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async mget(keys) {
      return keys.map((k) => data.get(k) ?? null);
    },
    async set(key, value) {
      data.set(key, value);
    },
  };
}

const addrA: Address = "0x4e788c53b6250a60eD7F87E3cceAc652D3F51aCc";
const addrB: Address = "0xCfa086D3D4993262B2ce381979B6E4D619798f4d";
const addrC: Address = "0x0000000000000000000000000000000000000001";
const addrD: Address = "0x0000000000000000000000000000000000000002";

describe("portal usernames", () => {
  it("extracts real usernames and ignores default address names", () => {
    expect(extractPortalUsername(addrA, { user: { name: " Mnimiy " } })).toBe("Mnimiy");
    expect(extractPortalUsername(addrB, { user: { name: addrB.toLowerCase() } })).toBeNull();
    expect(extractPortalUsername(addrB, { user: { name: "   " } })).toBeNull();
    expect(extractPortalUsername(addrB, {})).toBeNull();
  });

  it("caches hits and 404s permanently so each address is fetched only once", async () => {
    const store = makeMemoryStore();
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input).toLowerCase();
      if (url.endsWith(addrA.toLowerCase())) {
        return new Response(JSON.stringify({ user: { name: "Mnimiy" } }), { status: 200 });
      }
      if (url.endsWith(addrB.toLowerCase())) {
        return new Response(JSON.stringify({ user: { name: addrB.toLowerCase() } }), { status: 200 });
      }
      if (url.endsWith(addrC.toLowerCase())) {
        return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
      }
      return new Response("server error", { status: 500 });
    }) as unknown as typeof fetch;

    const first = await getPortalUsernames([addrA, addrB, addrC, addrD], { store, fetchFn });
    expect(first).toEqual({
      [addrA.toLowerCase()]: "Mnimiy",
      [addrB.toLowerCase()]: null,
      [addrC.toLowerCase()]: null,
      [addrD.toLowerCase()]: null,
    });
    expect(fetchFn).toHaveBeenCalledTimes(4);
    // Transient 500 on addrD must NOT be cached; A/B/C MUST be cached.
    expect(store.data.size).toBe(3);

    // Second lookup for A, B, C hits Redis cache with ZERO Portal fetches.
    const second = await getPortalUsernames([addrA, addrB, addrC], { store, fetchFn });
    expect(second).toEqual({
      [addrA.toLowerCase()]: "Mnimiy",
      [addrB.toLowerCase()]: null,
      [addrC.toLowerCase()]: null,
    });
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });
});
