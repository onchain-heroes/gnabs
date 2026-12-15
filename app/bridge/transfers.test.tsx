// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TransactionFailedError } from "./transactions";
import { Transfers, WITHDRAWAL_HISTORY_KEY, loadSavedWithdrawalHashes } from "./transfers";

const { hash, address, confirm, verify, scan } = vi.hoisted(() => ({
  hash: "0x" + "1".repeat(64), address: "0x" + "2".repeat(40),
  confirm: vi.fn(), verify: vi.fn(), scan: vi.fn(),
}));
vi.mock("wagmi", () => ({
  useConnect: () => ({ connectors: [{ id: "wallet", uid: "wallet", getProvider: () => ({ request: vi.fn() }) }] }),
}));
vi.mock("../connect-wallet", () => ({
  AGW_ID: "agw", ConnectorIcon: () => null, sortConnectors: (list: unknown[]) => list, label: () => "Wallet",
}));
vi.mock("@/lib/nicknames", () => ({ useWalletNicknames: () => ({ getNickname: () => "" }) }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => {
    if (queryKey[0] === "in-flight-withdrawals") scan(queryKey[2]);
    return { refetch: vi.fn() };
  },
}));
vi.mock("./transactions", () => ({
  BRIDGE_TOKENS: ["ETH", "WETH", "USDC", "USDT", "PENGU"].map(symbol => ({ symbol, decimals: 18 })), BRIDGEABLE_SYMBOLS: ["ETH"],
  stargateRouteFor: () => null, identify: () => ({ address, agw: false }), proveDestination: () => address,
  prepare: () => ({
    token: { symbol: "ETH" }, input: "1", to: address, action: "Bridge", routeKind: "native", requiresClaim: true,
  }),
  submit: () => hash, confirm, verifyTransferLogs: verify, TransactionFailedError: class extends Error {},
}));

let root: Root;
const success = vi.fn();
const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Transfers modal onSuccess={success} />));
  await click(".options button");
  await click(".options button");
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("button.primary");
  await click('input[type="checkbox"]');
});

afterEach(() => {
  act(() => root.unmount());
  localStorage.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("recovers the broadcast hash in Finalize after a timeout without confirming it", async () => {
  confirm.mockRejectedValueOnce(new Error("Timed out"));
  await click(".actions .primary");
  expect(confirm).toHaveBeenCalledWith(hash, false);
  expect(success).not.toHaveBeenCalled();
  expect(localStorage.getItem(WITHDRAWAL_HISTORY_KEY)).toBeNull();
  expect(loadSavedWithdrawalHashes()).toEqual([hash]);
  expect(document.body.textContent).toContain("Check in Finalize");
  await act(async () => root.render(<Transfers key="reopened" modal initialAction="Finalize" />));
  expect(scan).toHaveBeenLastCalledWith(hash);
});

it("promotes only the verified repriced hash", async () => {
  const replacement = "0x" + "3".repeat(64);
  let finish!: (value: unknown) => void;
  confirm.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click(".actions .primary");
  expect(loadSavedWithdrawalHashes()).toEqual([hash]);
  expect(localStorage.getItem(WITHDRAWAL_HISTORY_KEY)).toBeNull();
  await act(async () => finish({ transactionHash: replacement, blockNumber: 2n, logs: [] }));
  expect(verify).toHaveBeenCalledOnce();
  expect(loadSavedWithdrawalHashes()).toEqual([replacement]);
  expect(JSON.parse(localStorage.getItem(WITHDRAWAL_HISTORY_KEY)!)).toEqual([replacement]);
  expect(success).toHaveBeenCalledOnce();
});

it("drops a pending lookup if the mined receipt fails transfer verification", async () => {
  confirm.mockResolvedValueOnce({ transactionHash: hash, logs: [] });
  verify.mockImplementationOnce(() => { throw new Error("Wrong logs"); });
  await click(".actions .primary");
  expect(verify).toHaveBeenCalledOnce();
  expect(loadSavedWithdrawalHashes()).toEqual([]);
  expect(success).not.toHaveBeenCalled();
});

it("removes a cancelled withdrawal from the lookup queue", async () => {
  confirm.mockRejectedValueOnce(new TransactionFailedError("Cancelled"));
  await click(".actions .primary");
  expect(loadSavedWithdrawalHashes()).toEqual([]);
  expect(success).not.toHaveBeenCalled();
});

it("retains the pending lookup if confirmed history cannot be written", async () => {
  const write = Storage.prototype.setItem;
  const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key === WITHDRAWAL_HISTORY_KEY) throw new Error("Quota exceeded");
    write.call(this, key, value);
  });
  try {
    confirm.mockResolvedValueOnce({ transactionHash: hash, logs: [], blockNumber: 2n });
    await click(".actions .primary");
    expect(success).toHaveBeenCalledOnce();
    expect(loadSavedWithdrawalHashes()).toEqual([hash]);
  } finally {
    storage.mockRestore();
  }
});
