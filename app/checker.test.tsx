// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Checker } from "./checker";
import { BridgeModal } from "./bridge/bridge-modal";
import type { TransfersProps } from "./bridge/transfers";

const { address } = vi.hoisted(() => ({ address: "0x1111111111111111111111111111111111111111" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams({ a: address }),
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/lib/nicknames", () => ({ useWalletNicknames: () => ({ getNickname: () => "" }) }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({}) }));
vi.mock("./connect-wallet", () => ({ ConnectWallet: () => null }));
vi.mock("./leaderboard/leaderboard", () => ({ Leaderboard: () => null }));
vi.mock("./bridge/transactions", () => ({ BRIDGEABLE_SYMBOLS: ["ETH", "USDC", "USDT"] }));
vi.mock("./bridge/transfers", () => ({
  Transfers: ({ initialAction, onSigningChange, onSuccess }: TransfersProps) => <>
    <button id="sign" onClick={() => onSigningChange?.(true)}>{initialAction}</button>
    <button id="finish" onClick={() => {
      onSigningChange?.(false);
      onSuccess?.({ blockNumber: 20n, ethereum: true });
    }}>Finish</button>
  </>,
}));

const balances = { ETH: "1", WETH: "0", USDT: "0", USDC: "0", PENGU: "1000000000000000000" };
function snapshot(mainnetEth?: string, ethereumBlock?: string) {
  return Response.json({
    blockNumber: "10", ethereumBlock, prices: { PENGU: 2 }, totals: balances,
    wallets: [{ address, balances, mainnetEth, agw: false, errors: [] }],
  });
}
const read = vi.fn();
let root: Root;
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
const click = (selector: string) => act(async () => button(selector).click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", read.mockReset().mockResolvedValueOnce(snapshot("0", "10")));
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps background controls inert and the active request locked through signing", async () => {
  await act(async () => root.render(<Checker />));
  const notice = document.body.appendChild(document.createElement("a"));
  notice.setAttribute("data-bridge-background", "");
  const opener = button("button.bridge-link");
  opener.focus();
  await click("button.bridge-link");
  expect(document.activeElement === button(".bridge-modal-close")).toBe(true);
  expect(notice.hasAttribute("inert")).toBe(true);
  await click("#sign");
  expect(document.querySelectorAll("header[inert], main[inert]")).toHaveLength(2);
  await click('button[data-symbol="WETH"]');
  expect(button("#sign").textContent).toBe("Bridge");
  expect(button(".bridge-modal-close").disabled).toBe(true);
  read.mockResolvedValueOnce(snapshot("1", "20"));
  await click("#finish");
  await click(".bridge-modal-close");
  expect(document.querySelector("[inert]")).toBeNull();
  expect(document.activeElement === opener).toBe(true);
});

it("does not carry a signing lock over to another request", async () => {
  const close = vi.fn();
  await act(async () => root.render(<BridgeModal request={{ action: "Bridge" }} onClose={close} />));
  await click("#sign");
  await act(async () => root.render(<BridgeModal request={{ action: "Send" }} onClose={close} />));
  expect(button(".bridge-modal-close").disabled).toBe(false);
});

it("preserves Abstract balances after a confirmation when Ethereum is unavailable", async () => {
  await act(async () => root.render(<Checker />));
  expect(document.body.textContent).not.toContain("Ethereum ETH unavailable");
  await click("button.bridge-link");
  read.mockResolvedValueOnce(snapshot());
  await click("#finish");
  expect(document.querySelector('[data-symbol="PENGU"]')).toBeTruthy();
  expect(document.body.textContent).toContain("Ethereum ETH unavailable");
  expect(read).toHaveBeenCalledTimes(2);
});

it("still retries a known stale Ethereum height and distinguishes a failed wallet read from zero", async () => {
  vi.useFakeTimers();
  await act(async () => root.render(<Checker />));
  await click("button.bridge-link");
  read.mockResolvedValueOnce(snapshot("10", "19")).mockResolvedValueOnce(snapshot(undefined, "20"));
  await click("#finish");
  await act(async () => vi.advanceTimersByTimeAsync(1250).then(() => {}));
  expect(read).toHaveBeenCalledTimes(3);
  expect(document.body.textContent).toContain("Ethereum ETH unavailable");
});

it("makes a static token's price reachable by keyboard and screen reader", async () => {
  await act(async () => root.render(<Checker />));
  const pill = document.querySelector<HTMLElement>('.currency-pill.static[data-symbol="PENGU"]')!;
  pill.focus();
  expect(document.activeElement === pill).toBe(true);
  expect(pill.textContent).toContain(pill.dataset.usd);
});
