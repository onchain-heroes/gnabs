"use client";

import { useEffect, useMemo, useState } from "react";
import {
  type Address,
  type EIP1193Provider,
  type Hash,
  formatUnits,
  getAddress,
  isAddress,
  isAddressEqual,
  isHash,
} from "viem";
import { useConnect, type Connector } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import { useWalletNicknames } from "@/lib/nicknames";
import { AgwBadge } from "../agw-badge";
import { AGW_ID, ConnectorIcon, label, sortConnectors } from "../connect-wallet";
import {
  BRIDGEABLE_SYMBOLS,
  BRIDGE_TOKENS,
  CANONICAL_WETH,
  checkDestination,
  confirm,
  discoverStargateInFlight,
  discoverWithdrawals,
  finalize,
  formatRemainingCountdown,
  identify,
  maxSpendable,
  prepare,
  proveDestination,
  recipient,
  requestAccount,
  stargateRouteFor,
  submit,
  walletBalances,
  withdrawalStatus,
  type PreparedTransfer,
  type SavedStargateTx,
  type SettlementSubstage,
  type Source,
  type WithdrawalStatus,
} from "./transactions";

export const actions = ["Bridge", "Finalize", "Unwrap", "Send"] as const;
export type TabAction = (typeof actions)[number];
export const WITHDRAWAL_HISTORY_KEY = "gnabs:abstract-withdrawals";
export const STARGATE_HISTORY_KEY = "gnabs:stargate-inflight";

export type TransfersProps = {
  modal?: boolean;
  initialWallet?: Address;
  initialAgw?: boolean;
  initialUsername?: string;
  initialAction?: TabAction;
  initialSymbol?: string;
  initialHash?: Hash;
  onSuccess?: () => void;
};

type SubmittedTx = {
  hash: Hash;
  ethereum: boolean;
  stargate?: boolean;
  done: boolean;
};

type ReceiverWallet = {
  address: Address;
  provider: EIP1193Provider;
  name: string;
};

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function formatCompact(value: bigint | undefined, decimals: number) {
  if (value === undefined) return "—";
  if (value === 0n) return "0";
  const raw = formatUnits(value, decimals);
  const [intPart, fracPart] = raw.split(".");
  if (!fracPart) return intPart;
  const maxFrac = decimals <= 6 ? 2 : 4;
  const trimmed = fracPart.slice(0, maxFrac).replace(/0+$/, "");
  if (!trimmed) return intPart === "0" ? `<0.${"0".repeat(maxFrac - 1)}1` : intPart;
  return `${intPart}.${trimmed}`;
}

function formatTime(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

const SUBSTAGE_LABEL: Record<SettlementSubstage, string> = {
  batching: "Batching",
  committed: "Committed",
  proved: "Proved",
  executed: "Executed",
};

function settlingBadgeText(item: WithdrawalStatus, nowMs: number) {
  const stage = SUBSTAGE_LABEL[item.substage] ?? "Settling";
  const left = formatRemainingCountdown(item.estimatedReadyAt, nowMs);
  return left ? `${stage} · ${left}` : `${stage} on Ethereum`;
}

function WalletOptions({
  onSelect,
  browserOnly = false,
  agwOnly = false,
}: {
  onSelect: (connector: Connector) => Promise<void>;
  browserOnly?: boolean;
  agwOnly?: boolean;
}) {
  const { connectors } = useConnect();
  return (
    <div className="options">
      {sortConnectors(connectors)
        .filter((c) => {
          if (agwOnly) return c.id === AGW_ID;
          if (browserOnly) return c.id !== AGW_ID;
          return true;
        })
        .map((c) => (
          <button type="button" className="secondary" key={c.uid} onClick={() => onSelect(c)}>
            <ConnectorIcon icon={c.icon} id={c.id} name={c.name} size={15} /> {label(c)}
          </button>
        ))}
    </div>
  );
}

async function providerFor(connector: Connector) {
  const provider = (await connector.getProvider()) as EIP1193Provider | undefined;
  if (!provider?.request) {
    if (connector.id === "metaMask" || /metamask/i.test(connector.name)) {
      throw new Error("MetaMask not found. Install or enable the MetaMask browser extension to continue.");
    }
    throw new Error("No browser wallet found. Install an Ethereum wallet to continue.");
  }
  return provider;
}

function quoteError(e: unknown) {
  const message = e instanceof Error ? e.message : "Request failed.";
  if (/rejected|cancelled|denied/i.test(message)) return "Request cancelled in your wallet.";
  return message.split("\n")[0].slice(0, 220);
}

export function loadSavedWithdrawalHashes(): Hash[] {
  if (typeof window === "undefined") return [];
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(WITHDRAWAL_HISTORY_KEY) ?? "[]");
    if (Array.isArray(saved)) return saved.filter((h): h is Hash => typeof h === "string" && isHash(h));
  } catch {
    /* Storage unavailable */
  }
  return [];
}

export function loadSavedStargateTxs(): SavedStargateTx[] {
  if (typeof window === "undefined") return [];
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STARGATE_HISTORY_KEY) ?? "[]");
    if (!Array.isArray(saved)) return [];
    const cutoff = Date.now() - 30 * 60_000;
    return saved.filter(
      (x): x is SavedStargateTx =>
        Boolean(
          x &&
            typeof x === "object" &&
            isHash((x as SavedStargateTx).hash) &&
            isAddress((x as SavedStargateTx).sender) &&
            isAddress((x as SavedStargateTx).receiver) &&
            ((x as SavedStargateTx).symbol === "USDC" || (x as SavedStargateTx).symbol === "USDT") &&
            typeof (x as SavedStargateTx).amount === "string" &&
            typeof (x as SavedStargateTx).createdAt === "number" &&
            (x as SavedStargateTx).createdAt >= cutoff,
        ),
    );
  } catch {
    /* Storage unavailable */
  }
  return [];
}

function saveStargateTx(entry: SavedStargateTx) {
  try {
    const next = [entry, ...loadSavedStargateTxs().filter((x) => x.hash !== entry.hash)].slice(0, 20);
    localStorage.setItem(STARGATE_HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* Storage unavailable */
  }
}

export function Transfers({
  modal = false,
  initialWallet,
  initialAgw,
  initialUsername,
  initialAction,
  initialSymbol,
  initialHash,
  onSuccess,
}: TransfersProps) {
  const [urlWallet, setUrlWallet] = useState<Address>();
  const initialTargetWallet = useMemo(() => {
    if (initialWallet && isAddress(initialWallet)) return getAddress(initialWallet);
    return urlWallet;
  }, [initialWallet, urlWallet]);

  const resolvedInitialTab: TabAction = initialAction ?? "Bridge";
  const resolvedInitialSymbol = initialSymbol ?? (resolvedInitialTab === "Unwrap" ? "WETH" : "ETH");

  const [action, setAction] = useState<TabAction>(resolvedInitialTab);
  const [source, setSource] = useState<Source>();
  const [verified, setVerified] = useState<Address>();
  const [verifiedBySignature, setVerifiedBySignature] = useState(false);
  const [manualReceiverInput, setManualReceiverInput] = useState("");
  const [eoaSelfEligible, setEoaSelfEligible] = useState<boolean | null>(null);
  const [useDifferentReceiver, setUseDifferentReceiver] = useState(false);

  const [symbol, setSymbol] = useState(resolvedInitialSymbol);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [review, setReview] = useState<PreparedTransfer>();
  const [claimAck, setClaimAck] = useState(false);

  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [tx, setTx] = useState<SubmittedTx>();

  // Finalize & in-flight discovery state
  const [receiverWallet, setReceiverWallet] = useState<ReceiverWallet>();
  const [scanInput, setScanInput] = useState("");
  const [extraScanAddrs, setExtraScanAddrs] = useState<Address[]>([]);
  const [hash, setHash] = useState<string>(initialHash ?? "");
  const [history, setHistory] = useState<Hash[]>([]);
  const [manualStatus, setManualStatus] = useState<WithdrawalStatus>();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const { getNickname } = useWalletNicknames();

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const token = BRIDGE_TOKENS.find((t) => t.symbol === symbol) ?? BRIDGE_TOKENS[0];
  const isStargateAsset = action === "Bridge" && Boolean(stargateRouteFor(token));

  // Read optional ?wallet= and ?action= query params when used on standalone /bridge page.
  useEffect(() => {
    if (modal || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const w = params.get("wallet") ?? "";
    if (isAddress(w)) setUrlWallet(getAddress(w));
    const a = params.get("action");
    if (a === "Finalize" || a === "Unwrap" || a === "Send" || a === "Bridge") {
      setAction(a);
      if (a === "Unwrap") setSymbol("WETH");
    }
  }, [modal]);

  // Load locally saved withdrawal hashes.
  useEffect(() => {
    const saved = loadSavedWithdrawalHashes();
    if (initialHash && isHash(initialHash) && !saved.includes(initialHash)) {
      setHistory([initialHash, ...saved]);
    } else {
      setHistory(saved);
    }
  }, [initialHash]);

  // If opened directly for a specific withdrawal hash, inspect it immediately.
  useEffect(() => {
    if (!initialHash || !isHash(initialHash)) return;
    let cancelled = false;
    withdrawalStatus(initialHash)
      .then((res) => {
        if (!cancelled) setManualStatus(res);
      })
      .catch(() => {
        /* Discovery list will still cover it */
      });
    return () => {
      cancelled = true;
    };
  }, [initialHash]);

  // Do not wipe `source` on `accountsChanged`: users often switch accounts inside Rabby
  // to verify a second receiving account or finalize on Ethereum, then switch back to sign.
  // `submit()` strictly verifies the active wallet matches `source.address` before sending.

  // For EOA source wallets, verify whether the same address is a clean Ethereum EOA (no code/delegation).
  useEffect(() => {
    let cancelled = false;
    if (!source || source.agw) {
      setEoaSelfEligible(null);
      return;
    }
    setEoaSelfEligible(null);
    checkDestination(source, source.address)
      .then(() => {
        if (!cancelled) setEoaSelfEligible(true);
      })
      .catch(() => {
        if (!cancelled) {
          setEoaSelfEligible(false);
          setUseDifferentReceiver(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [source]);

  const balances = useQuery({
    queryKey: ["bridge-balances", source?.address],
    queryFn: () => walletBalances(source!.address),
    enabled: !!source,
    retry: 1,
    refetchInterval: 30_000,
  });

  const currentBalance = balances.data?.[symbol];
  const wethBalance = balances.data?.WETH ?? 0n;

  // Auto-fill WETH amount when opened directly in Unwrap tab and WETH balance loads.
  useEffect(() => {
    if (action === "Unwrap" && !amount && wethBalance > 0n && resolvedInitialTab === "Unwrap") {
      setAmount(formatUnits(wethBalance, 18));
    }
  }, [action, amount, wethBalance, resolvedInitialTab]);

  // All addresses to scan for in-flight native withdrawals and Stargate transfers.
  const trackedAddresses = useMemo(() => {
    const list: Address[] = [];
    if (source?.address) list.push(source.address);
    if (verified) list.push(verified);
    if (receiverWallet?.address) list.push(receiverWallet.address);
    if (initialTargetWallet) list.push(initialTargetWallet);
    for (const a of extraScanAddrs) list.push(a);
    return [...new Set(list.map((a) => getAddress(a)))];
  }, [source?.address, verified, receiverWallet?.address, initialTargetWallet, extraScanAddrs]);

  const withdrawalsQuery = useQuery({
    queryKey: ["in-flight-withdrawals", trackedAddresses.join(","), history.join(",")],
    queryFn: () => discoverWithdrawals(trackedAddresses, history),
    enabled: trackedAddresses.length > 0 || history.length > 0,
    retry: 1,
    refetchInterval: action === "Finalize" ? 20_000 : 60_000,
  });

  const stargateQuery = useQuery({
    queryKey: ["in-flight-stargate", trackedAddresses.join(",")],
    queryFn: () => discoverStargateInFlight(trackedAddresses, loadSavedStargateTxs()),
    enabled: trackedAddresses.length > 0,
    retry: 0,
    refetchInterval: 20_000,
  });

  const detectedWithdrawals = withdrawalsQuery.data ?? [];
  const inFlightWithdrawals = detectedWithdrawals.filter((w) => !w.complete);
  const readyWithdrawals = inFlightWithdrawals.filter((w) => w.ready);
  const completedWithdrawals = detectedWithdrawals.filter((w) => w.complete);
  const inFlightStargate = stargateQuery.data ?? [];

  // Effective destination address for Bridge.
  const bridgeReceiver: Address | undefined =
    action !== "Bridge"
      ? undefined
      : source?.agw
        ? verified
        : useDifferentReceiver || eoaSelfEligible === false
          ? verified
          : eoaSelfEligible === true
            ? source?.address
            : undefined;

  function switchAction(next: TabAction, nextSymbol?: string, nextAmount = "") {
    setAction(next);
    setSymbol(nextSymbol ?? (next === "Unwrap" ? "WETH" : "ETH"));
    setAmount(nextAmount);
    setTo("");
    setReview(undefined);
    setClaimAck(false);
    setTx(undefined);
    setError("");
    setManualStatus(undefined);
  }

  async function run(text: string, task: () => Promise<void>) {
    if (busy) return;
    setBusy(text);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(quoteError(e));
    } finally {
      setBusy("");
    }
  }

  function saveWithdrawalHash(id: Hash) {
    setHash(id);
    const next = [id, ...history.filter((h) => h !== id)].slice(0, 30);
    setHistory(next);
    try {
      localStorage.setItem(WITHDRAWAL_HISTORY_KEY, JSON.stringify(next));
    } catch {
      /* Keep the hash visible for manual recovery. */
    }
  }

  async function track(
    id: Hash,
    opts: {
      ethereum: boolean;
      stargate?: { sender: Address; receiver: Address; symbol: "USDC" | "USDT"; amount: string };
    },
  ) {
    setTx({ hash: id, ethereum: opts.ethereum, stargate: Boolean(opts.stargate), done: false });
    setReview(undefined);
    setClaimAck(false);
    setAmount("");
    if (action === "Bridge" && !opts.stargate) {
      saveWithdrawalHash(id);
    } else if (opts.stargate) {
      saveStargateTx({ hash: id, ...opts.stargate, createdAt: Date.now() });
    }
    setBusy("Waiting for confirmation…");
    await confirm(id, opts.ethereum);
    setTx({ hash: id, ethereum: opts.ethereum, stargate: Boolean(opts.stargate), done: true });
    if (!opts.ethereum) {
      await balances.refetch();
      void withdrawalsQuery.refetch();
      if (opts.stargate) void stargateQuery.refetch();
      // Secondary refresh in case a fallback RPC lags 1 block behind the receipt.
      setTimeout(() => {
        void balances.refetch();
        onSuccess?.();
      }, 2500);
    } else {
      setManualStatus(undefined);
      void withdrawalsQuery.refetch();
    }
    onSuccess?.();
  }

  function inspectManualHash() {
    setManualStatus(undefined);
    void run("Checking Ethereum settlement…", async () => {
      const res = await withdrawalStatus(hash.trim());
      setManualStatus(res);
      saveWithdrawalHash(res.hash);
    });
  }

  function addScanAddress() {
    const trimmed = scanInput.trim();
    if (!trimmed) return;
    if (!isAddress(trimmed)) {
      setError("Enter a valid Abstract or Ethereum wallet address to scan.");
      return;
    }
    setError("");
    const addr = getAddress(trimmed);
    setExtraScanAddrs((prev) => (prev.some((a) => isAddressEqual(a, addr)) ? prev : [...prev, addr]));
    setScanInput("");
  }

  function resetSource() {
    setSource(undefined);
    setVerified(undefined);
    setVerifiedBySignature(false);
    setManualReceiverInput("");
    setEoaSelfEligible(null);
    setUseDifferentReceiver(false);
    switchAction(action);
  }

  async function applyManualReceiver() {
    if (!source) return;
    await run("Validating Ethereum EOA address…", async () => {
      const addr = recipient(manualReceiverInput.trim());
      await checkDestination(source, addr);
      setVerified(addr);
      setVerifiedBySignature(false);
      setManualReceiverInput("");
    });
  }

  async function connectReceiverWallet(connector: Connector) {
    await run("Connecting " + label(connector) + "…", async () => {
      const provider = await providerFor(connector);
      const address = await requestAccount(provider, { chooseAccount: true });
      setReceiverWallet({ address, provider, name: label(connector) });
    });
  }

  async function executeFinalize(item: WithdrawalStatus, provider: EIP1193Provider) {
    await run("Confirm finalization on Ethereum in your wallet…", async () => {
      const id = await finalize(provider, item.hash);
      await track(id, { ethereum: true });
    });
  }

  function renderWithdrawalCard(item: WithdrawalStatus) {
    const matchingReceiver =
      receiverWallet && isAddressEqual(receiverWallet.address, item.receiver) ? receiverWallet : undefined;

    return (
      <div className="withdrawal-card" key={item.hash}>
        <div className="withdrawal-head">
          <div className="withdrawal-amount">
            <strong>
              {item.amount} {item.symbol}
            </strong>
            <span
              className={`pill ${item.stage}`}
              title={
                item.stage === "settling"
                  ? "Abstract native withdrawals wait ~24h after L1 commit (Committed → ZK Proved → Executed on Ethereum) before claiming."
                  : undefined
              }
            >
              {item.stage === "ready" ? (
                <>
                  <Check size={12} /> Ready to finalize
                </>
              ) : item.stage === "finalized" ? (
                <>
                  <Check size={12} /> Finalized
                </>
              ) : (
                <>
                  <Clock size={12} /> {settlingBadgeText(item, nowMs)}
                </>
              )}
            </span>
          </div>
          <a
            className="tx-link"
            href={`https://abscan.org/tx/${item.hash}`}
            target="_blank"
            rel="noreferrer"
          >
            {item.hash.slice(0, 8)}…{item.hash.slice(-6)}
            <ArrowUpRight size={13} />
          </a>
        </div>
        <div className="withdrawal-meta">
          {item.sender && (
            <span>
              From <code>{shortAddr(item.sender)}</code>
            </span>
          )}
          <span>
            Receiver <code>{item.receiver}</code>
          </span>
          {item.timestamp && <span className="muted-inline">{formatTime(item.timestamp)}</span>}
        </div>
        {item.stage === "settling" && (
          <p className="muted-line">
            Abstract batches settle to Ethereum in ~24h (Committed → ZK Proved → Executed). Once
            executed, finalize with <code>{shortAddr(item.receiver)}</code>.
          </p>
        )}
        {item.stage === "ready" && (
          <div className="withdrawal-action">
            {matchingReceiver ? (
              <button
                type="button"
                className="primary"
                onClick={() => void executeFinalize(item, matchingReceiver.provider)}
              >
                Finalize with {shortAddr(matchingReceiver.address)} on Ethereum <ArrowRight />
              </button>
            ) : (
              <>
                <p>
                  Connect receiving wallet <code>{shortAddr(item.receiver)}</code> on Ethereum mainnet to
                  claim (requires ETH for Ethereum gas).
                </p>
                <WalletOptions
                  browserOnly
                  onSelect={async (c) => {
                    const provider = await providerFor(c);
                    await executeFinalize(item, provider);
                  }}
                />
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  const mainPanel = (
    <div className={modal ? "transfer transfer-modal-body" : "panel transfer"}>
      <fieldset disabled={!!busy}>
        <nav aria-label="Transfer action">
          {actions.map((a) => (
            <button
              type="button"
              key={a}
              aria-pressed={a === action}
              onClick={() => switchAction(a)}
            >
              {a}
              {a === "Finalize" && inFlightWithdrawals.length > 0 && (
                <span className={`nav-badge ${readyWithdrawals.length > 0 ? "ready" : ""}`}>
                  {inFlightWithdrawals.length}
                </span>
              )}
            </button>
          ))}
        </nav>

        {action === "Finalize" ? (
          <>
            <div className="heading">
              <h2>In-flight withdrawals &amp; Ethereum claim</h2>
              <button
                type="button"
                className="add"
                onClick={() => {
                  void withdrawalsQuery.refetch();
                  void stargateQuery.refetch();
                }}
              >
                <RefreshCw size={13} className={withdrawalsQuery.isFetching ? "spin" : ""} /> Refresh
              </button>
            </div>

            <p>
              Connect your Ethereum receiving wallet to detect in-flight Abstract withdrawals and
              finalize them on Ethereum mainnet.
            </p>

            {receiverWallet ? (
              <div className="receiver-bar">
                <div>
                  <span className="label-small">Connected receiving wallet ({receiverWallet.name})</span>
                  <code className="source">
                    <Check size={14} /> {receiverWallet.address}
                  </code>
                </div>
                <button type="button" className="add" onClick={() => setReceiverWallet(undefined)}>
                  Change
                </button>
              </div>
            ) : (
              <WalletOptions browserOnly onSelect={connectReceiverWallet} />
            )}

            <div className="scan-row">
              <input
                value={scanInput}
                placeholder="Also scan an Abstract or Ethereum address (0x…)"
                spellCheck={false}
                onChange={(e) => setScanInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addScanAddress();
                  }
                }}
              />
              <button type="button" className="secondary" onClick={addScanAddress}>
                Scan
              </button>
            </div>

            {trackedAddresses.length > 0 && (
              <p className="muted-line">Scanning {trackedAddresses.map(shortAddr).join(", ")}</p>
            )}

            {withdrawalsQuery.isLoading ? (
              <p role="status">
                <LoaderCircle size={15} className="spin" /> Scanning for in-flight withdrawals…
              </p>
            ) : inFlightWithdrawals.length > 0 ? (
              <div className="withdrawal-list">
                <h3>In-flight native withdrawals ({inFlightWithdrawals.length})</h3>
                {inFlightWithdrawals.map(renderWithdrawalCard)}
              </div>
            ) : trackedAddresses.length > 0 || history.length > 0 ? (
              <div className="summary">
                <strong>No unfinalized native withdrawals found</strong>
                <p>
                  If you just initiated a withdrawal, wait a few seconds and refresh, or look it up by
                  transaction hash below.
                </p>
              </div>
            ) : null}

            {inFlightStargate.length > 0 && (
              <div className="summary">
                <strong>In-transit Stargate USDC / USDT transfers ({inFlightStargate.length})</strong>
                <p>Stargate bridges deliver automatically on Ethereum mainnet—no claim needed.</p>
                {inFlightStargate.map((m) => (
                  <a key={m.hash} href={m.scanUrl} target="_blank" rel="noreferrer">
                    {m.hash.slice(0, 10)}…{m.hash.slice(-6)} ({m.status}) <ExternalLink size={12} />
                  </a>
                ))}
              </div>
            )}

            {completedWithdrawals.length > 0 && (
              <details className="completed-details">
                <summary>Already finalized ({completedWithdrawals.length})</summary>
                <div className="withdrawal-list">
                  {completedWithdrawals.map(renderWithdrawalCard)}
                </div>
              </details>
            )}

            <div className="divider" />

            <h3>Look up by Abstract transaction hash</h3>
            <div className="scan-row">
              <input
                value={hash}
                placeholder="0x… Abstract withdrawal hash"
                spellCheck={false}
                onChange={(e) => {
                  setHash(e.target.value);
                  setManualStatus(undefined);
                  setTx(undefined);
                }}
              />
              <button type="button" className="secondary" onClick={inspectManualHash}>
                Check
              </button>
            </div>
            {manualStatus &&
              !inFlightWithdrawals.some((w) => w.hash === manualStatus.hash) &&
              renderWithdrawalCard(manualStatus)}
          </>
        ) : (
          <>
            <div className="heading">
              <h2>
                <Wallet />
                {source
                  ? source.agw
                    ? "Abstract Global Wallet"
                    : "Abstract Wallet"
                  : "Connect Abstract wallet"}
              </h2>
              {source && (
                <div className="heading-right">
                  {source.agw ? (
                    <AgwBadge />
                  ) : (
                    <span className="pill eoa">EOA</span>
                  )}
                  <button type="button" className="add" onClick={resetSource}>
                    Change
                  </button>
                </div>
              )}
            </div>

            {!source ? (
              <>
                {initialTargetWallet && (
                  <div className="claim-banner compact">
                    <Wallet size={15} />
                    <div>
                      <strong>
                        Selected wallet{" "}
                        {[
                          initialUsername ? `@${initialUsername}` : null,
                          getNickname(initialTargetWallet),
                        ]
                          .filter(Boolean)
                          .join(" · ") || shortAddr(initialTargetWallet)}
                        {(initialUsername || getNickname(initialTargetWallet)) &&
                          ` (${shortAddr(initialTargetWallet)})`}
                      </strong>
                      <p>
                        Connect this wallet below to unwrap WETH or bridge ETH / USDC / USDT.
                        {inFlightWithdrawals.length > 0 && (
                          <>
                            {" "}
                            <strong>
                              {inFlightWithdrawals.length} in-flight withdrawal
                              {inFlightWithdrawals.length === 1 ? "" : "s"} detected.
                            </strong>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                )}
                <p>
                  Connect the wallet holding your funds on Abstract. You’ll review every transaction
                  before signing.
                </p>
                <WalletOptions
                  agwOnly={initialAgw === true}
                  browserOnly={initialAgw === false}
                  onSelect={(c) =>
                    run("Connecting to " + label(c) + "…", async () => {
                      const identified = await identify(await providerFor(c), c.id === AGW_ID, {
                        chooseAccount: true,
                      });
                      setSource(identified);
                      setVerified(undefined);
                      setVerifiedBySignature(false);
                      setUseDifferentReceiver(false);
                    })
                  }
                />
                {inFlightWithdrawals.length > 0 && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => switchAction("Finalize")}
                  >
                    View {inFlightWithdrawals.length} in-flight withdrawal
                    {inFlightWithdrawals.length === 1 ? "" : "s"} <ArrowRight size={14} />
                  </button>
                )}
              </>
            ) : (
              <>
                <code className="source">
                  {getNickname(source.address) && (
                    <span className="source-nick">{getNickname(source.address)}</span>
                  )}
                  {source.address}
                </code>

                {initialTargetWallet && !isAddressEqual(source.address, initialTargetWallet) && (
                  <p className="important">
                    Connected {shortAddr(source.address)} (different from selected wallet{" "}
                    {shortAddr(initialTargetWallet)}).
                  </p>
                )}

                {/* Per-wallet live balances & quick actions */}
                <div className="wallet-strip">
                  {(["ETH", "WETH", "USDC", "USDT"] as const).map((sym) => {
                    const t = BRIDGE_TOKENS.find((item) => item.symbol === sym)!;
                    const bal = balances.data?.[sym];
                    const active =
                      (action === "Unwrap" && sym === "WETH") ||
                      ((action === "Bridge" || action === "Send") && symbol === sym);
                    return (
                      <button
                        type="button"
                        key={sym}
                        className={`asset-chip ${active ? "active" : ""}`}
                        onClick={() => {
                          if (action === "Send") {
                            setSymbol(sym);
                            setAmount("");
                            setReview(undefined);
                            setTx(undefined);
                            setError("");
                          } else if (sym === "WETH") {
                            switchAction(
                              "Unwrap",
                              "WETH",
                              bal && bal > 0n ? formatUnits(bal, t.decimals) : "",
                            );
                          } else {
                            switchAction("Bridge", sym);
                          }
                        }}
                        title={
                          action === "Send"
                            ? `Select ${sym} to send on Abstract`
                            : sym === "WETH"
                              ? "Click to unwrap WETH to ETH"
                              : `Click to bridge ${sym} to Ethereum`
                        }
                      >
                        <span>{sym}</span>
                        <strong>{balances.isLoading ? "…" : formatCompact(bal, t.decimals)}</strong>
                      </button>
                    );
                  })}
                </div>

                {/* In-flight withdrawal alert for this wallet */}
                {inFlightWithdrawals.length > 0 && !review && (
                  <div className="inflight-bar">
                    <span>
                      <Clock size={14} />
                      {readyWithdrawals.length > 0
                        ? `${readyWithdrawals.length} withdrawal${readyWithdrawals.length === 1 ? "" : "s"} ready to finalize on Ethereum`
                        : `${inFlightWithdrawals.length} withdrawal${inFlightWithdrawals.length === 1 ? "" : "s"} settling on Ethereum`}
                    </span>
                    <button
                      type="button"
                      className="add"
                      onClick={() => switchAction("Finalize")}
                    >
                      Finalize <ArrowRight size={13} />
                    </button>
                  </div>
                )}

                {/* Quick WETH unwrap callout when on Bridge tab */}
                {action === "Bridge" && wethBalance > 0n && !review && !tx && (
                  <div className="unwrap-nudge">
                    <span>
                      You have <strong>{formatCompact(wethBalance, 18)} WETH</strong> on Abstract.
                    </span>
                    <button
                      type="button"
                      className="add"
                      onClick={() =>
                        switchAction("Unwrap", "WETH", formatUnits(wethBalance, 18))
                      }
                    >
                      Unwrap WETH <ArrowRight size={13} />
                    </button>
                  </div>
                )}

                {review ? (
                  <div className="summary">
                    <strong>Review {review.action.toLowerCase()}</strong>
                    <p>
                      {review.input} {review.token.symbol}{" "}
                      {review.action === "Unwrap"
                        ? "→ ETH on Abstract (canonical WETH)"
                        : review.action === "Send"
                          ? "on Abstract"
                          : review.routeKind === "stargate"
                            ? `→ ${review.l1Symbol ?? review.token.symbol} on Ethereum mainnet via Stargate V2`
                            : "→ ETH on Ethereum mainnet via Abstract native bridge"}
                    </p>
                    <p>
                      Recipient <code>{review.to}</code>
                    </p>
                    {review.action === "Unwrap" && (
                      <p>
                        Canonical WETH contract <code>{CANONICAL_WETH}</code>
                      </p>
                    )}
                    {review.routeKind === "stargate" && (
                      <>
                        <p>
                          Estimated received on Ethereum:{" "}
                          <strong>
                            ~{review.estimatedReceived} {review.l1Symbol}
                          </strong>{" "}
                          (min {review.minReceived} {review.l1Symbol})
                        </p>
                        <p>
                          Stargate bridge fee:{" "}
                          <strong>
                            ~{Number(review.bridgeFeeEth ?? "0").toFixed(5)} ETH
                          </strong>{" "}
                          (paid on Abstract · auto-delivers on Ethereum, no claim tx needed)
                        </p>
                        {review.l1Token && (
                          <p>
                            Ethereum token <code>{review.l1Token}</code>
                          </p>
                        )}
                        {review.approvalCall && (
                          <p className="important">
                            Requires 2 wallet prompts: 1) Approve {review.token.symbol} spend, 2) Bridge
                            via Stargate.
                          </p>
                        )}
                      </>
                    )}

                    {/* Explicit withdrawal claim acknowledgment gate for native ETH bridge */}
                    {review.requiresClaim && (
                      <div className="claim-banner" role="note">
                        <AlertTriangle size={18} />
                        <div>
                          <strong>Withdrawal claim required</strong>
                          <p>
                            After this transaction is executed on Ethereum, you will need to claim
                            (finalize) your funds using <code>{shortAddr(review.to)}</code>, which
                            requires signing a second transaction and paying Ethereum gas.
                          </p>
                          <label className="ack-check">
                            <input
                              type="checkbox"
                              checked={claimAck}
                              onChange={(e) => setClaimAck(e.target.checked)}
                            />
                            <span>
                              I own <code>{shortAddr(review.to)}</code> on Ethereum mainnet and
                              understand I must sign a claim transaction and pay Ethereum gas.
                            </span>
                          </label>
                        </div>
                      </div>
                    )}

                    <p className="terms-inline-note">
                      Interacts directly with existing third-party contracts. Double-check the
                      contract address, amount, and recipient in your wallet before signing. Use at
                      your own risk —{" "}
                      <a href="/terms" target="_blank" rel="noreferrer">
                        Terms of Use
                      </a>
                      .
                    </p>

                    <div className="actions">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          setReview(undefined);
                          setClaimAck(false);
                        }}
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        className="primary"
                        disabled={review.requiresClaim && !claimAck}
                        onClick={() =>
                          run(
                            review.approvalCall
                              ? `Approve ${review.token.symbol} in your wallet (step 1 of 2)…`
                              : "Confirm in your wallet…",
                            async () => {
                              const id = await submit(source, review, (msg) => setBusy(msg));
                              await track(id, {
                                ethereum: false,
                                stargate:
                                  review.routeKind === "stargate" &&
                                  (review.token.symbol === "USDC" || review.token.symbol === "USDT")
                                    ? {
                                        sender: source.address,
                                        receiver: review.to,
                                        symbol: review.token.symbol,
                                        amount: review.estimatedReceived ?? review.input,
                                      }
                                    : undefined,
                              });
                            },
                          )
                        }
                      >
                        {review.requiresClaim
                          ? "I understand, proceed to withdrawal"
                          : review.approvalCall
                            ? `Approve & bridge ${review.token.symbol}`
                            : `Confirm ${action.toLowerCase()}`}{" "}
                        <ArrowRight />
                      </button>
                    </div>
                  </div>
                ) : (
                  !tx && (
                    <>
                      <div className="fields">
                        <label>
                          Amount
                          <input
                            value={amount}
                            inputMode="decimal"
                            placeholder="0.00"
                            onChange={(e) => setAmount(e.target.value)}
                          />
                        </label>
                        <label>
                          Asset
                          <select
                            disabled={action === "Unwrap"}
                            value={symbol}
                            onChange={(e) => {
                              setSymbol(e.target.value);
                              setAmount("");
                              setError("");
                            }}
                          >
                            {BRIDGE_TOKENS.filter((t) =>
                              action === "Bridge"
                                ? (BRIDGEABLE_SYMBOLS as readonly string[]).includes(t.symbol)
                                : true,
                            ).map((t) => (
                              <option key={t.symbol} value={t.symbol}>
                                {t.symbol}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="balance-row">
                        <span>
                          Available ·{" "}
                          {currentBalance === undefined
                            ? balances.isError
                              ? "Lookup failed"
                              : "Checking…"
                            : `${formatUnits(currentBalance, token.decimals)} ${symbol}`}
                        </span>
                        {currentBalance !== undefined && currentBalance > 0n && (
                          <button
                            type="button"
                            className="max-btn"
                            onClick={() => {
                              const max = maxSpendable(token, currentBalance);
                              if (max) setAmount(max);
                              else setError("Balance is too small to leave gas headroom.");
                            }}
                          >
                            Max
                          </button>
                        )}
                      </div>

                      {action === "Bridge" && (
                        <p className="route-note">
                          {isStargateAsset
                            ? `Bridges via Stargate V2 to canonical Ethereum ${symbol} (auto-delivers, pays LayerZero fee in ETH on Abstract).`
                            : "Bridges via Abstract native bridge (2-step: requires claiming on Ethereum mainnet and paying ETH gas)."}
                        </p>
                      )}

                      {action === "Unwrap" && (
                        <p className="route-note">
                          Unwraps via canonical Abstract WETH contract{" "}
                          <code>{shortAddr(CANONICAL_WETH)}</code> into native ETH on Abstract.
                        </p>
                      )}

                      {action === "Send" && (
                        <label>
                          Recipient on Abstract
                          <input
                            value={to}
                            spellCheck={false}
                            placeholder="0x…"
                            onChange={(e) => setTo(e.target.value)}
                          />
                        </label>
                      )}

                      {action === "Bridge" && (
                        <div className="destination-box">
                          <h3>Ethereum receiving wallet</h3>
                          {source.agw ? (
                            <>
                              <div className="agw-warning">
                                <ShieldAlert size={16} />
                                <div>
                                  <strong>AGW detected — destination wallet required</strong>
                                  <p>
                                    Your Abstract Global Wallet cannot sign on Ethereum mainnet.
                                    Connect a different Ethereum EOA wallet you control and sign a
                                    verification message so you can claim and access your funds.
                                  </p>
                                </div>
                              </div>
                              {verified ? (
                                <div className="receiver-bar">
                                  <div>
                                    <span className="label-small">
                                      {verifiedBySignature
                                        ? "Signature-verified Ethereum EOA"
                                        : "Verified clean Ethereum EOA (make sure you own this key)"}
                                    </span>
                                    <code className="source">
                                      <Check size={15} /> {verified}
                                    </code>
                                  </div>
                                  <button
                                    type="button"
                                    className="add"
                                    onClick={() => {
                                      setVerified(undefined);
                                      setVerifiedBySignature(false);
                                    }}
                                  >
                                    Change
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <WalletOptions
                                    browserOnly
                                    onSelect={(c) =>
                                      run("Verify receiving wallet ownership…", async () => {
                                        const addr = await proveDestination(
                                          source,
                                          await providerFor(c),
                                          { requireDifferent: true },
                                        );
                                        setVerified(addr);
                                        setVerifiedBySignature(true);
                                      })
                                    }
                                  />
                                  <div className="manual-receiver">
                                    <span className="label-small">
                                      Using another account in Rabby or a hardware wallet? Paste its
                                      Ethereum EOA address:
                                    </span>
                                    <div className="scan-row">
                                      <input
                                        value={manualReceiverInput}
                                        placeholder="0x… Ethereum EOA address you control"
                                        spellCheck={false}
                                        onChange={(e) => setManualReceiverInput(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault();
                                            void applyManualReceiver();
                                          }
                                        }}
                                      />
                                      <button
                                        type="button"
                                        className="secondary"
                                        disabled={!manualReceiverInput.trim()}
                                        onClick={() => void applyManualReceiver()}
                                      >
                                        Use
                                      </button>
                                    </div>
                                  </div>
                                </>
                              )}
                            </>
                          ) : !useDifferentReceiver && eoaSelfEligible === true ? (
                            <div className="receiver-bar">
                              <div>
                                <span className="label-small">
                                  Same EOA wallet on Ethereum mainnet (you own this key)
                                </span>
                                <code className="source">
                                  <Check size={15} /> {source.address}
                                </code>
                              </div>
                              <button
                                type="button"
                                className="add"
                                onClick={() => {
                                  setUseDifferentReceiver(true);
                                  setVerified(undefined);
                                }}
                              >
                                Use another
                              </button>
                            </div>
                          ) : eoaSelfEligible === null && !useDifferentReceiver ? (
                            <p role="status">
                              <LoaderCircle size={14} className="spin" /> Checking Ethereum EOA
                              compatibility…
                            </p>
                          ) : (
                            <>
                              {eoaSelfEligible === false && (
                                <p className="important">
                                  This address has contract or delegated code on Ethereum mainnet.
                                  Choose a standard Ethereum EOA you control instead.
                                </p>
                              )}
                              {verified ? (
                                <div className="receiver-bar">
                                  <div>
                                    <span className="label-small">
                                      {verifiedBySignature
                                        ? "Signature-verified Ethereum EOA"
                                        : "Verified clean Ethereum EOA (make sure you own this key)"}
                                    </span>
                                    <code className="source">
                                      <Check size={15} /> {verified}
                                    </code>
                                  </div>
                                  <button
                                    type="button"
                                    className="add"
                                    onClick={() => {
                                      setVerified(undefined);
                                      setVerifiedBySignature(false);
                                    }}
                                  >
                                    Change
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <p>
                                    Switch to your receiving account in Rabby/your wallet and click
                                    below to verify, or paste its Ethereum EOA address directly.
                                  </p>
                                  <WalletOptions
                                    browserOnly
                                    onSelect={(c) =>
                                      run("Verify receiving wallet ownership…", async () => {
                                        const addr = await proveDestination(
                                          source,
                                          await providerFor(c),
                                          { requireDifferent: true },
                                        );
                                        setVerified(addr);
                                        setVerifiedBySignature(true);
                                      })
                                    }
                                  />
                                  <div className="manual-receiver">
                                    <div className="scan-row">
                                      <input
                                        value={manualReceiverInput}
                                        placeholder="Or paste 0x… Ethereum EOA address you control"
                                        spellCheck={false}
                                        onChange={(e) => setManualReceiverInput(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault();
                                            void applyManualReceiver();
                                          }
                                        }}
                                      />
                                      <button
                                        type="button"
                                        className="secondary"
                                        disabled={!manualReceiverInput.trim()}
                                        onClick={() => void applyManualReceiver()}
                                      >
                                        Use
                                      </button>
                                    </div>
                                  </div>
                                  {eoaSelfEligible === true && (
                                    <button
                                      type="button"
                                      className="add"
                                      onClick={() => setUseDifferentReceiver(false)}
                                    >
                                      Use same EOA ({shortAddr(source.address)})
                                    </button>
                                  )}
                                </>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        className="primary"
                        disabled={
                          !amount ||
                          (action === "Bridge" && !bridgeReceiver) ||
                          (action === "Send" && !to)
                        }
                        onClick={() =>
                          run(
                            isStargateAsset ? "Fetching Stargate quote…" : "Checking the transfer…",
                            async () => {
                              const receiver =
                                action === "Bridge"
                                  ? bridgeReceiver!
                                  : action === "Send"
                                    ? recipient(to.trim())
                                    : source.address;
                              setClaimAck(false);
                              setReview(await prepare(source, action, token, amount, receiver));
                            },
                          )
                        }
                      >
                        Review {action.toLowerCase()}
                        <ArrowRight />
                      </button>
                    </>
                  )
                )}
              </>
            )}
          </>
        )}

        {tx && (
          <div className="summary">
            <strong>{tx.done ? "Transaction confirmed" : "Transaction submitted"}</strong>
            <a
              href={(tx.ethereum ? "https://etherscan.io/tx/" : "https://abscan.org/tx/") + tx.hash}
              target="_blank"
              rel="noreferrer"
            >
              {tx.hash}
              <ArrowUpRight size={16} />
            </a>
            {tx.stargate && (
              <>
                <p>
                  Stargate is delivering your tokens automatically to Ethereum mainnet (typically
                  1–5 minutes). No Ethereum claim transaction is needed.
                </p>
                <a
                  href={`https://layerzeroscan.com/tx/${tx.hash}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Track delivery on LayerZero Scan <ExternalLink size={13} />
                </a>
              </>
            )}
            {action === "Bridge" && !tx.stargate ? (
              <>
                <p>
                  Saved to your in-flight list. Return to Finalize once Ethereum settlement is
                  complete to claim with your receiving wallet.
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => switchAction("Finalize")}
                >
                  View in-flight withdrawals <ArrowRight size={16} />
                </button>
              </>
            ) : action === "Unwrap" ? (
              <button
                type="button"
                className="primary"
                onClick={() => switchAction("Bridge", "ETH")}
              >
                Bridge ETH to Ethereum <ArrowRight size={16} />
              </button>
            ) : (
              <button
                type="button"
                className="secondary"
                onClick={() => switchAction("Bridge")}
              >
                Back to bridge
              </button>
            )}
          </div>
        )}
      </fieldset>
      {busy && (
        <p role="status">
          <LoaderCircle size={16} className="spin" /> {busy}
        </p>
      )}
      {error && (
        <div className="alert error" role="alert">
          <CircleAlert size={16} />
          {error}
        </div>
      )}
    </div>
  );

  if (modal) return mainPanel;

  return (
    <div className="wrap content transfer-layout">
      {mainPanel}
      <aside className="panel transfer">
        <h2>
          {action === "Send"
            ? "Stay on Abstract"
            : action === "Unwrap"
              ? "Canonical WETH unwrap"
              : "How bridging works"}
        </h2>
        {action === "Send" ? (
          <p>Moves funds between Abstract addresses. Use Bridge to move funds to Ethereum mainnet.</p>
        ) : action === "Unwrap" ? (
          <>
            <p>
              Unwraps canonical Abstract WETH (<code>{shortAddr(CANONICAL_WETH)}</code>) 1:1 into
              native ETH in the same wallet.
            </p>
            <p>Once confirmed, switch to Bridge to withdraw ETH to Ethereum mainnet.</p>
          </>
        ) : (
          <>
            <h3>ETH · Native Abstract Bridge</h3>
            <p>
              Unwrap WETH first. Native ETH withdrawals settle to Ethereum and require a second
              claim transaction signed by the receiving Ethereum wallet (with ETH on Ethereum for
              gas).
            </p>
            <h3>USDC &amp; USDT · Stargate V2</h3>
            <p>
              Abstract’s USDC.e and USDT bridge via Stargate V2 to canonical Ethereum USDC/USDT.
              LayerZero fee is paid in ETH on Abstract and funds arrive automatically on Ethereum.
            </p>
            <h3>AGW wallets</h3>
            <p>
              Abstract Global Wallets only exist on Abstract. Always set a separate Ethereum EOA
              wallet you own as the destination.
            </p>
          </>
        )}
        <a href="https://native-bridge.abs.xyz/bridge/withdraw/" target="_blank" rel="noreferrer">
          Official Abstract bridge <ExternalLink size={12} />
        </a>
      </aside>
    </div>
  );
}
