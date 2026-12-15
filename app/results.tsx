import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Box,
  Check,
  CircleAlert,
  Clock,
  Copy,
  CornerDownRight,
  ExternalLink,
  Link2,
  List,
  LoaderCircle,
  Pencil,
  Tag,
  X,
} from "lucide-react";
import { formatUnits, isAddressEqual, type Address } from "viem";
import type { BalancesResponse } from "@/lib/balances";
import { formatAmount } from "@/lib/format";
import { MAX_NICKNAME_LENGTH, useWalletNicknames } from "@/lib/nicknames";
import { ETHEREUM_TOKENS, TOKENS, type Token } from "@/lib/tokens";
import { AgwBadge, AgwIcon } from "./agw-badge";
import type { BridgeModalRequest } from "./bridge/bridge-modal";
import {
  BRIDGEABLE_SYMBOLS,
  discoverStargateInFlight,
  discoverWithdrawals,
  formatRemainingCountdown,
  type SettlementSubstage,
  type StargateInFlight,
  type WithdrawalStatus,
} from "./bridge/transactions";
import { loadSavedStargateTxs, loadSavedWithdrawalHashes } from "./bridge/transfers";

// Private HTTP previews may not have access to the secure Clipboard API.
async function copyText(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const field = document.createElement("textarea");
  field.value = text;
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand("copy")) throw new Error("Copy failed");
  } finally {
    field.remove();
  }
}

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

const SUBSTAGE_LABEL: Record<SettlementSubstage, string> = {
  batching: "Batching",
  committed: "Committed",
  proved: "Proved",
  executed: "Executed",
};

function settlingText(w: WithdrawalStatus, nowMs: number) {
  if (w.proofUnavailable) return "Executed · claim status unavailable";
  const stage = SUBSTAGE_LABEL[w.substage] ?? "Settling";
  const left = formatRemainingCountdown(w.estimatedReadyAt, nowMs);
  return left ? `${stage} · ${left}` : `${stage} on Ethereum`;
}

export function CopyButton({ address }: { address?: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (status === "idle") return;
    const timeout = setTimeout(() => setStatus("idle"), 2000);
    return () => clearTimeout(timeout);
  }, [status]);

  const label = address ? `Copy address ${address}` : "Copy share link";
  const Icon = status === "copied" ? Check : status === "failed" ? CircleAlert : address ? Copy : Link2;
  return (
    <button
      type="button"
      className={address ? "copy icon" : "share secondary"}
      title={label}
      aria-label={label}
      onClick={async () => {
        try {
          await copyText(address ?? window.location.href);
          setStatus("copied");
        } catch {
          setStatus("failed");
        }
      }}
    >
      <Icon size={address ? 13 : 14} />
      {!address && <span>Share</span>}
      <span role="status" className="feedback">
        {status === "copied" ? "Copied!" : status === "failed" ? "Copy failed" : ""}
      </span>
    </button>
  );
}

function Logo({
  token,
  size = 20,
  chain = "abstract",
}: {
  token: Token;
  size?: number;
  chain?: "abstract" | "ethereum";
}) {
  const file =
    token.symbol === "ETH" || token.symbol === "USDT"
      ? token.symbol.toLowerCase() + ".svg"
      : token.symbol.toLowerCase() + ".png";
  if (chain === "abstract" && token.symbol === "ETH") {
    return (
      <span className="token-icon-wrap" title="ETH on Abstract (L2)">
        <img className="token" src={`/tokens/${file}`} alt="" width={size} height={size} />
        <span className="chain-badge-dot" aria-hidden="true">
          <AgwIcon size={Math.max(8, Math.round(size * 0.52))} />
        </span>
      </span>
    );
  }
  return <img className="token" src={`/tokens/${file}`} alt="" width={size} height={size} />;
}

function formatUsd(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  if (value === 0) return "$0.00";
  if (value > 0 && value < 0.01) return "<$0.01";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value >= 1000 ? 0 : 2,
    minimumFractionDigits: value >= 1000 ? 0 : 2,
  }).format(value);
}

function tokenUsdValue(raw: string | undefined, token: Token, price: number | null | undefined): number | null {
  if (raw === undefined || price === null || price === undefined) return null;
  const qty = Number(formatUnits(BigInt(raw), token.decimals));
  if (!Number.isFinite(qty)) return null;
  return qty * price;
}

function Amount({ value, token }: { value?: string; token: Token }) {
  if (value === undefined) return <span className="error">Unavailable</span>;
  const amount = formatAmount(value, token.decimals);
  return <span className={amount.length > 13 ? "long" : undefined}>{amount}</span>;
}

function WalletNickname({
  address,
  value,
  onSave,
}: {
  address: string;
  value?: string;
  onSave: (name: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setDraft(value ?? "");
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [editing, value]);

  function commit() {
    onSave(draft);
    setEditing(false);
  }

  if (editing) {
    return (
      <form
        className="nickname-form"
        onSubmit={(e) => {
          e.preventDefault();
          commit();
        }}
      >
        <input
          ref={inputRef}
          className="nickname-input"
          value={draft}
          maxLength={MAX_NICKNAME_LENGTH}
          placeholder="Add nickname…"
          aria-label={`Nickname for ${address}`}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setEditing(false);
            }
          }}
        />
        {draft && (
          <button
            type="button"
            className="icon nickname-clear"
            title="Clear nickname"
            aria-label="Clear nickname"
            onMouseDown={(e) => {
              e.preventDefault();
              onSave("");
              setEditing(false);
            }}
          >
            <X size={12} />
          </button>
        )}
      </form>
    );
  }

  if (value) {
    return (
      <button
        type="button"
        className="nickname-inline"
        title="Click to edit local nickname (saved in this browser)"
        onClick={() => setEditing(true)}
      >
        <span>{value}</span>
        <Pencil size={11} />
      </button>
    );
  }

  return (
    <button
      type="button"
      className="icon nickname-icon-btn"
      title="Add local nickname (saved in this browser)"
      aria-label={`Add nickname for ${address}`}
      onClick={() => setEditing(true)}
    >
      <Tag size={12} />
    </button>
  );
}

type Props = {
  data: BalancesResponse | null;
  loading: boolean;
  count: number;
  refreshKey?: number;
  onOpenBridge?: (req: BridgeModalRequest) => void;
};

export function Results({ data, loading, count, refreshKey = 0, onOpenBridge }: Props) {
  const { getNickname, setNickname } = useWalletNicknames();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const incomplete = TOKENS.filter((t) => data?.wallets.some((w) => w.balances[t.symbol] === undefined));
  const total = (t: Token) => (incomplete.includes(t) ? undefined : data?.totals[t.symbol]);
  const totalUsdBySymbol = useMemo(() => {
    const out: Record<string, number | null> = {};
    for (const t of TOKENS) {
      const raw = incomplete.includes(t) ? undefined : data?.totals[t.symbol];
      out[t.symbol] = tokenUsdValue(raw, t, data?.prices?.[t.symbol]);
    }
    return out;
  }, [data, incomplete]);

  const grandTotalUsd = useMemo(() => {
    if (!data) return null;
    let sum = 0;
    let anyKnown = false;
    for (const t of TOKENS) {
      const v = totalUsdBySymbol[t.symbol];
      if (v !== null) {
        sum += v;
        anyKnown = true;
      }
    }
    return anyKnown ? sum : null;
  }, [data, totalUsdBySymbol]);

  const mainnetTotalUsdBySymbol = useMemo(() => {
    const out: Record<string, number | null> = {};
    for (const t of ETHEREUM_TOKENS) {
      out[t.symbol] = tokenUsdValue(data?.mainnetTotals?.[t.symbol], t, data?.prices?.[t.symbol]);
    }
    return out;
  }, [data]);

  const grandTotalMainnetUsd = useMemo(() => {
    if (!data) return null;
    let sum = 0;
    let anyKnown = false;
    for (const t of ETHEREUM_TOKENS) {
      const v = mainnetTotalUsdBySymbol[t.symbol];
      if (v !== null) {
        sum += v;
        anyKnown = true;
      }
    }
    return anyKnown ? sum : null;
  }, [data, mainnetTotalUsdBySymbol]);

  const hasAnyMainnetTotal = useMemo(
    () =>
      Boolean(
        data &&
          ETHEREUM_TOKENS.some((t) => {
            const raw = data.mainnetTotals?.[t.symbol];
            return raw !== undefined && BigInt(raw) > 0n;
          }),
      ),
    [data],
  );

  const walletAddresses = useMemo(
    () => (data?.wallets.map((w) => w.address) ?? []) as Address[],
    [data],
  );
  const walletKey = walletAddresses.join(",");

  const withdrawalsQuery = useQuery({
    queryKey: ["wallet-in-flight", walletKey, refreshKey],
    queryFn: () => discoverWithdrawals(walletAddresses, loadSavedWithdrawalHashes()),
    enabled: walletAddresses.length > 0,
    retry: 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const stargateQuery = useQuery({
    queryKey: ["wallet-stargate-in-flight", walletKey, refreshKey],
    queryFn: () => discoverStargateInFlight(walletAddresses, loadSavedStargateTxs()),
    enabled: walletAddresses.length > 0,
    retry: 0,
    staleTime: 15_000,
    refetchInterval: (query) => ((query.state.data?.length ?? 0) > 0 ? 15_000 : false),
    refetchOnWindowFocus: false,
  });

  const inFlightWithdrawals = useMemo(
    () => (withdrawalsQuery.data?.items ?? []).filter((w) => !w.complete),
    [withdrawalsQuery.data],
  );
  const inFlightStargate = stargateQuery.data ?? [];

  function withdrawalsForWallet(address: Address): WithdrawalStatus[] {
    return inFlightWithdrawals.filter(
      (w) =>
        (w.sender && isAddressEqual(w.sender, address)) ||
        isAddressEqual(w.receiver, address),
    );
  }

  function stargateForWallet(address: Address): StargateInFlight[] {
    return inFlightStargate.filter(
      (m) =>
        (m.sender && isAddressEqual(m.sender, address)) ||
        (m.receiver && isAddressEqual(m.receiver, address)),
    );
  }

  const totalInFlight = inFlightWithdrawals.length + inFlightStargate.length;

  return (
    <section aria-label="Balances" aria-busy={loading}>
      {incomplete.length > 0 && (
        <p className="error alert" role="alert">
          <CircleAlert size={16} /> Some balances could not be read. Refresh to retry.
        </p>
      )}

      {/* Unified Abstract summary strip */}
      <div className="panel summary-strip abstract-strip">
        <div className="strip-head">
          <span className="chain-title abstract">
            <i aria-hidden="true" /> Abstract
          </span>
          <div className="strip-right">
            {data && grandTotalUsd !== null && (
              <strong className="strip-total" title="Estimated total USD value on Abstract">
                {TOKENS.some(t => totalUsdBySymbol[t.symbol] === null) && "Partial total "}
                {formatUsd(grandTotalUsd)}
              </strong>
            )}
            {data && (
              <span className="block">
                <Box size={12} /> #{Number(data.blockNumber).toLocaleString("en-US")}
              </span>
            )}
          </div>
        </div>
        <div className="stat-grid">
          {TOKENS.map((t) => {
            const usd = formatUsd(totalUsdBySymbol[t.symbol]);
            const raw = total(t);
            const isZero = raw === "0";
            return (
              <div
                className={`stat-cell ${isZero ? "muted-cell" : ""}`}
                key={t.symbol}
                title={t.name}
              >
                <div className="stat-label">
                  <Logo token={t} size={18} />
                  <span>{t.symbol}</span>
                </div>
                <div className="stat-value">
                  {loading ? (
                    <span className="skeleton" />
                  ) : data ? (
                    <Amount value={raw} token={t} />
                  ) : (
                    <span className="empty" aria-label="No balance checked">
                      —
                    </span>
                  )}
                </div>
                <div className="stat-usd">
                  {loading ? (
                    <span className="skeleton usd-skeleton" />
                  ) : data && usd ? (
                    usd
                  ) : (
                    <span className="empty">—</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Unified Ethereum Mainnet summary strip (only when wallets hold mainnet balances) */}
      {data && hasAnyMainnetTotal && (
        <div className="panel summary-strip mainnet-strip">
          <div className="strip-head">
            <span className="chain-title ethereum">
              <i aria-hidden="true" /> Ethereum Mainnet
            </span>
            {grandTotalMainnetUsd !== null && (
              <strong
                className="strip-total ethereum"
                title="Estimated total USD value on Ethereum mainnet"
              >
                {ETHEREUM_TOKENS.some(t => mainnetTotalUsdBySymbol[t.symbol] === null) && "Partial total "}
                {formatUsd(grandTotalMainnetUsd)}
              </strong>
            )}
          </div>
          <div className="stat-grid">
            {ETHEREUM_TOKENS.map((t) => {
              const raw = data.mainnetTotals?.[t.symbol];
              const usd = formatUsd(mainnetTotalUsdBySymbol[t.symbol]);
              const isZero = !raw || raw === "0";
              return (
                <div
                  className={`stat-cell ${isZero ? "muted-cell" : ""}`}
                  key={`eth-${t.symbol}`}
                  title={t.name}
                >
                  <div className="stat-label">
                    <Logo token={t} size={13} chain="ethereum" />
                    <span>{t.symbol}</span>
                  </div>
                  <div className="stat-value">
                    <Amount value={raw} token={t} />
                  </div>
                  <div className="stat-usd">{usd ?? <span className="empty">—</span>}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(loading || data) && (
        <>
          <div className="heading breakdown-heading">
            <h2>
              <List /> Wallets
            </h2>
            {data && (
              <span className="inflight-status-hint">
                {withdrawalsQuery.isFetching ? (
                  <>
                    <LoaderCircle size={12} className="spin" /> Checking bridges…
                  </>
                ) : totalInFlight > 0 ? (
                  <span className="pill ready">
                    <Clock size={11} /> {totalInFlight} in progress
                  </span>
                ) : null}
              </span>
            )}
          </div>
          {(withdrawalsQuery.isError || withdrawalsQuery.data?.incomplete) && (
            <p role="alert">Withdrawal scan incomplete. Refresh or check by hash in Finalize.</p>
          )}
          <div className="wallet-list">
            {loading &&
              Array.from({ length: Math.min(count, 6) }, (_, i) => (
                <div className="panel wallet-item" key={i}>
                  <div className="wallet-top">
                    <span className="skeleton" style={{ width: 160 }} />
                  </div>
                  <div className="currency-pills">
                    <span className="currency-pill skeleton-pill">
                      <span className="skeleton" style={{ width: 72 }} />
                    </span>
                    <span className="currency-pill skeleton-pill">
                      <span className="skeleton" style={{ width: 72 }} />
                    </span>
                  </div>
                </div>
              ))}

            {data?.wallets.map(({ address, agw, username, balances, mainnetBalances }) => {
              const hasWeth = Boolean(balances.WETH && BigInt(balances.WETH) > 0n);
              const absNonZeroTokens = TOKENS.filter((t) => {
                const raw = balances[t.symbol];
                return raw !== undefined && BigInt(raw) > 0n;
              });
              const ethNonZeroTokens = ETHEREUM_TOKENS.filter((t) => {
                const raw = mainnetBalances?.[t.symbol];
                return raw !== undefined && BigInt(raw) > 0n;
              });
              const missingAbs = TOKENS.filter(t => balances[t.symbol] === undefined);
              const missingEth = ETHEREUM_TOKENS.filter(t => mainnetBalances?.[t.symbol] === undefined);
              const walletWithdrawals = withdrawalsForWallet(address);
              const walletStargate = stargateForWallet(address);
              const hasInFlight = walletWithdrawals.length > 0 || walletStargate.length > 0;
              const nickname = getNickname(address);

              return (
                <div className="panel wallet-item" key={address}>
                  <div className="wallet-top">
                    <div className="wallet-identity">
                      {agw && <AgwBadge />}
                      {nickname && (
                        <WalletNickname
                          address={address}
                          value={nickname}
                          onSave={(name) => setNickname(address, name)}
                        />
                      )}
                      {username && (
                        <a
                          className="portal-handle"
                          href={`https://portal.abs.xyz/profile/${address}`}
                          target="_blank"
                          rel="noreferrer"
                          title={`Abstract Portal profile: @${username}`}
                        >
                          @{username}
                        </a>
                      )}
                      <a
                        className={nickname || username ? "addr-link muted" : "addr-link"}
                        href={`https://abscan.org/address/${address}`}
                        target="_blank"
                        rel="noreferrer"
                        title={address}
                      >
                        <code>{shortAddr(address)}</code>
                        <ArrowUpRight size={12} />
                      </a>
                      <div className="wallet-tools">
                        <CopyButton address={address} />
                        {!nickname && (
                          <WalletNickname
                            address={address}
                            value={undefined}
                            onSave={(name) => setNickname(address, name)}
                          />
                        )}
                      </div>
                    </div>
                    {onOpenBridge && (
                      <div className="wallet-actions">
                        {hasWeth && (
                          <button
                            type="button"
                            className="wallet-action-btn unwrap-tint"
                            onClick={() =>
                              onOpenBridge({
                                wallet: address,
                                agw: agw ?? undefined,
                                username: username ?? undefined,
                                action: "Unwrap",
                                symbol: "WETH",
                              })
                            }
                          >
                            Unwrap
                          </button>
                        )}
                        <button
                          type="button"
                          className="wallet-action-btn"
                          onClick={() =>
                            onOpenBridge({
                              wallet: address,
                              agw: agw ?? undefined,
                              username: username ?? undefined,
                              action: "Bridge",
                            })
                          }
                        >
                          <ArrowLeftRight size={11} /> Bridge
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Abstract balances row (non-zero tokens only) */}
                  <div className="chain-row abstract-row">
                    <span className="chain-row-label abstract">
                      <i aria-hidden="true" /> Abstract
                    </span>
                    <div className="currency-pills">
                      {missingAbs.length > 0 && (
                        <span className="chain-empty">{missingAbs.map(t => t.symbol).join(", ")} unavailable</span>
                      )}
                      {absNonZeroTokens.length === 0 ? (
                        !missingAbs.length && <span className="chain-empty">No balances</span>
                      ) : (
                        absNonZeroTokens.map((t) => {
                          const raw = balances[t.symbol];
                          const pillUsd = formatUsd(tokenUsdValue(raw, t, data.prices?.[t.symbol]));
                          const isWeth = t.symbol === "WETH";
                          const isBridgeable = (BRIDGEABLE_SYMBOLS as readonly string[]).includes(
                            t.symbol,
                          );
                          const clickable = Boolean(onOpenBridge && (isWeth || isBridgeable));
                          const actionHint = isWeth ? `Unwrap ${t.symbol}` : `Bridge ${t.symbol}`;
                          const titleText = pillUsd
                            ? `${pillUsd} · ${clickable ? actionHint : t.name}`
                            : clickable
                              ? `${actionHint} for ${shortAddr(address)}`
                              : t.name;

                          if (clickable) {
                            return (
                              <button
                                type="button"
                                key={t.symbol}
                                className="currency-pill"
                                data-symbol={t.symbol}
                                data-usd={pillUsd ?? undefined}
                                title={titleText}
                                onClick={() =>
                                  onOpenBridge?.({
                                    wallet: address,
                                    agw: agw ?? undefined,
                                    username: username ?? undefined,
                                    action: isWeth ? "Unwrap" : "Bridge",
                                    symbol: t.symbol,
                                  })
                                }
                              >
                                <Logo token={t} size={16} />
                                <span className="pill-sym">{t.symbol}</span>
                                <strong className="pill-amt">
                                  <Amount value={raw} token={t} />
                                </strong>
                              </button>
                            );
                          }

                          return (
                            <span
                              key={t.symbol}
                              className="currency-pill static"
                              data-symbol={t.symbol}
                              data-usd={pillUsd ?? undefined}
                              title={titleText}
                              tabIndex={pillUsd ? 0 : undefined}
                            >
                              <Logo token={t} size={16} />
                              <span className="pill-sym">{t.symbol}</span>
                              <strong className="pill-amt">
                                <Amount value={raw} token={t} />
                              </strong>
                              {pillUsd && <span className="pill-usd"> {pillUsd}</span>}
                            </span>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Ethereum mainnet row (non-zero holdings and any unavailable reads, secondary compact styling) */}
                  {(ethNonZeroTokens.length > 0 || missingEth.length > 0) && (
                    <div className="chain-row ethereum-row">
                      <span className="chain-row-label ethereum">
                        <i aria-hidden="true" /> Ethereum
                      </span>
                      <div className="mainnet-readouts">
                        {missingEth.length > 0 && (
                          <span className="chain-empty">
                            {missingEth.length === ETHEREUM_TOKENS.length
                              ? "Balances unavailable"
                              : missingEth.map(t => t.symbol).join(", ") + " unavailable"}
                          </span>
                        )}
                        {ethNonZeroTokens.map((t) => {
                          const raw = mainnetBalances?.[t.symbol];
                          const pillUsd = formatUsd(tokenUsdValue(raw, t, data.prices?.[t.symbol]));
                          return (
                            <span
                              key={`eth-${t.symbol}`}
                              className="mainnet-readout"
                              tabIndex={pillUsd ? 0 : undefined}
                              data-symbol={t.symbol}
                              data-usd={pillUsd ?? undefined}
                              title={`${t.name}${pillUsd ? ` (${pillUsd})` : ""} (Ethereum mainnet)`}
                            >
                              <Logo token={t} size={12} chain="ethereum" />
                              <span className="readout-sym">{t.symbol}</span>
                              <span className="readout-amt">
                                <Amount value={raw} token={t} />
                              </span>
                              {pillUsd && <span className="pill-usd"> {pillUsd}</span>}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* In-flight bridges directly below this wallet */}
                  {hasInFlight && (
                    <div className="inflight-sublist wallet-inflight">
                      {walletWithdrawals.map((w) => (
                        <div className="inflight-subitem" key={w.hash}>
                          <div className="inflight-subinfo">
                            <CornerDownRight size={13} className="branch-icon" />
                            <span
                              className={`pill ${w.stage}`}
                              title={
                                w.stage === "settling"
                                  ? "Abstract native withdrawals settle to Ethereum in ~24h (Committed → ZK Proved → Executed on Ethereum), then you claim with the receiving wallet."
                                  : undefined
                              }
                            >
                              {w.stage === "ready" ? (
                                <>
                                  <Check size={11} /> Ready to finalize
                                </>
                              ) : (
                                <>
                                  <Clock size={11} /> {settlingText(w, nowMs)}
                                </>
                              )}
                            </span>
                            <strong>
                              {w.amount} {w.symbol}
                            </strong>
                            <span className="sub-route">
                              →{" "}
                              {getNickname(w.receiver) ? (
                                <>
                                  <span className="sub-nick">{getNickname(w.receiver)}</span>{" "}
                                  <code>({shortAddr(w.receiver)})</code>
                                </>
                              ) : (
                                <code>{shortAddr(w.receiver)}</code>
                              )}
                            </span>
                            <a
                              className="sub-tx"
                              href={`https://abscan.org/tx/${w.hash}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {w.hash.slice(0, 8)}…{w.hash.slice(-4)}
                              <ArrowUpRight size={11} />
                            </a>
                          </div>
                          {onOpenBridge && (
                            <button
                              type="button"
                              className={w.stage === "ready" ? "primary sub-cta" : "secondary sub-cta"}
                              onClick={() =>
                                onOpenBridge({
                                  wallet: w.receiver,
                                  action: "Finalize",
                                  hash: w.hash,
                                })
                              }
                            >
                              {w.stage === "ready" ? (
                                <>
                                  Finalize <ArrowRight size={12} />
                                </>
                              ) : (
                                "Status"
                              )}
                            </button>
                          )}
                        </div>
                      ))}

                      {walletStargate.map((m) => (
                        <div className="inflight-subitem" key={m.guid}>
                          <div className="inflight-subinfo">
                            <CornerDownRight size={13} className="branch-icon" />
                            <span
                              className="pill settling"
                              title={m.statusMessage ?? "Check delivery on LayerZero Scan"}
                            >
                              <Clock size={11} /> Stargate ·{" "}
                              {m.status === "INFLIGHT" ? "In transit (~1–5m)" : m.status}
                            </span>
                            {m.amount && m.symbol && (
                              <strong>
                                {m.amount} {m.symbol}
                              </strong>
                            )}
                            {m.receiver && (
                              <span className="sub-route">
                                →{" "}
                                {getNickname(m.receiver) ? (
                                  <>
                                    <span className="sub-nick">{getNickname(m.receiver)}</span>{" "}
                                    <code>({shortAddr(m.receiver)})</code>
                                  </>
                                ) : (
                                  <code>{shortAddr(m.receiver)}</code>
                                )}
                              </span>
                            )}
                            <span className="sub-route">{m.status === "INFLIGHT" ? "· auto-delivers" : "· check delivery status"}</span>
                          </div>
                          <a
                            className="secondary sub-cta"
                            href={m.scanUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            LayerZero Scan <ExternalLink size={11} />
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      <p className="note">USDC (USDC.e) and USDT bridge via Stargate V2; ETH bridges via Abstract native bridge (~24h settlement).</p>
    </section>
  );
}
