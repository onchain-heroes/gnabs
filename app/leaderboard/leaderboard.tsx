"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUpRight,
  Box,
  CircleAlert,
  RefreshCw,
  Search,
  Trophy,
} from "lucide-react";
import type { LeaderboardEntry, LeaderboardResponse, LeaderboardSymbol } from "@/lib/leaderboard";
import { CopyButton } from "../results";
import "./leaderboard.css";

const TOKEN_META: ReadonlyArray<{ symbol: LeaderboardSymbol; label: string; icon: string }> = [
  { symbol: "ETH", label: "ETH", icon: "/tokens/eth.svg" },
  { symbol: "WETH", label: "WETH", icon: "/tokens/weth.png" },
  { symbol: "USDC", label: "USDC.e", icon: "/tokens/usdc.png" },
  { symbol: "USDT", label: "USDT", icon: "/tokens/usdt.svg" },
  { symbol: "PENGU", label: "PENGU", icon: "/tokens/pengu.png" },
];

async function fetchLeaderboard(force = false): Promise<LeaderboardResponse> {
  const res = await fetch(force ? "/api/leaderboard?refresh=1" : "/api/leaderboard");
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as LeaderboardResponse;
}

function fmtCompact(n: number, sym: LeaderboardSymbol) {
  if (n < 0.0001) return "—";
  if (sym === "ETH" || sym === "WETH") {
    if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 1 });
    if (n >= 10) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
    return n.toLocaleString("en-US", { maximumFractionDigits: 3 });
  }
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (n >= 100) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

function fmtUsd(n: number) {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmtEth(n: number) {
  if (n >= 1000) return `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })} ETH`;
  if (n >= 10) return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} ETH`;
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 3 })} ETH`;
}

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function Avatar({ src, label }: { src: string | null; label: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return <span className="lb-avatar-fallback">{label.slice(0, 2).toUpperCase()}</span>;
  }
  return <img className="lb-avatar" src={src} alt="" width={24} height={24} onError={() => setBroken(true)} />;
}

function HolderCell({ entry }: { entry: LeaderboardEntry }) {
  const { address, kind, profile } = entry;
  const displayName = profile?.username ?? profile?.ens ?? profile?.farcaster ?? null;
  const xHandle = profile?.xHandle ?? null;
  const xHref = xHandle
    ? `https://x.com/${xHandle}`
    : displayName
      ? `https://x.com/search?q=${encodeURIComponent(displayName)}`
      : null;

  return (
    <div className="lb-holder">
      <Avatar src={profile?.avatar ?? null} label={displayName ?? address.slice(2)} />
      <div className="lb-id">
        <div className="lb-name-row">
          <a
            className="lb-name"
            href={`https://portal.abs.xyz/profile/${address}`}
            target="_blank"
            rel="noreferrer"
            title={displayName ? `${displayName} (${address})` : address}
          >
            {displayName ?? shortAddr(address)}
          </a>
          <span className={`lb-tag ${kind.toLowerCase()}`}>{kind}</span>
          {profile?.tier ? <span className="lb-tag">T{profile.tier}</span> : null}
        </div>
        <div className="lb-sub">
          {displayName && <code>{shortAddr(address)}</code>}
          <span className="lb-links">
            {xHref && (
              <a
                className="lb-pill x"
                href={xHref}
                target="_blank"
                rel="noreferrer"
                title={xHandle ? `@${xHandle} on X` : `Search "${displayName}" on X`}
              >
                {xHandle ? `@${xHandle}` : "X"}
                <ArrowUpRight size={10} />
              </a>
            )}
            <a
              className="lb-pill"
              href={`https://portal.abs.xyz/profile/${address}`}
              target="_blank"
              rel="noreferrer"
              title="Abstract Portal profile"
            >
              Portal
            </a>
            <a
              className="lb-pill"
              href={`https://opensea.io/${address}`}
              target="_blank"
              rel="noreferrer"
              title="OpenSea profile"
            >
              OpenSea
            </a>
            <a
              className="lb-pill"
              href={`https://abscan.org/address/${address}`}
              target="_blank"
              rel="noreferrer"
              title="View on Abscan"
            >
              Scan
            </a>
            <CopyButton address={address} />
          </span>
        </div>
      </div>
    </div>
  );
}

export function Leaderboard({ preview = false }: { preview?: boolean }) {
  const queryClient = useQueryClient();
  const [includeContracts, setIncludeContracts] = useState(false);
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");

  // Single shared query across `/` preview, `/leaderboard`, and both filter tabs (0 calls on tab switch or nav!)
  const { data, isPending, error } = useQuery({
    queryKey: ["leaderboard"],
    queryFn: () => fetchLeaderboard(false),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  async function handleRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError("");
    try {
      const fresh = await fetchLeaderboard(true);
      queryClient.setQueryData(["leaderboard"], fresh);
    } catch (e) {
      setRefreshError(e instanceof Error ? e.message : String(e));
    } finally {
      setRefreshing(false);
    }
  }

  const activeGroup = useMemo(() => {
    if (!data) return null;
    if (data.groups) return includeContracts ? data.groups.all : data.groups.users;
    return { totals: data.totals, entries: data.entries };
  }, [data, includeContracts]);

  const filtered = useMemo(() => {
    const entries = activeGroup?.entries ?? [];
    const q = query.trim().toLowerCase();
    const list = q
      ? entries.filter((e) => {
          const p = e.profile;
          return (
            e.address.toLowerCase().includes(q) ||
            (p?.username?.toLowerCase().includes(q) ?? false) ||
            (p?.xHandle?.toLowerCase().includes(q) ?? false) ||
            (p?.ens?.toLowerCase().includes(q) ?? false)
          );
        })
      : entries;
    return preview ? list.slice(0, 10) : list;
  }, [activeGroup, query, preview]);

  const loading = isPending && !data;
  const errMsg = refreshError || (error instanceof Error ? error.message : "");
  const totals = activeGroup?.totals;

  return (
    <section aria-label="Top Abstract holders leaderboard">
      {preview && (
        <div className="lb-section-head">
          <h2>
            <Trophy /> Top remaining holders
          </h2>
          <Link className="bridge-link" href="/leaderboard">
            View top 100 <ArrowRight size={13} />
          </Link>
        </div>
      )}

      {!preview && (
        <div className="lb-summary">
          <div className="lb-stat accent">
            <span>Top 100 remaining</span>
            <strong>{totals ? fmtEth(totals.ethValue) : "—"}</strong>
            <small>{totals ? fmtUsd(totals.usdValue) : "Loading…"}</small>
          </div>
          <div className="lb-stat">
            <span>ETH + WETH</span>
            <strong>{totals ? fmtEth(totals.tokens.ETH + totals.tokens.WETH) : "—"}</strong>
            <small>
              {data ? `ETH $${data.prices.ETH.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : "—"}
            </small>
          </div>
          <div className="lb-stat">
            <span>USDC.e + USDT</span>
            <strong>{totals ? fmtUsd(totals.tokens.USDC + totals.tokens.USDT) : "—"}</strong>
            <small>Stables remaining</small>
          </div>
          <div className="lb-stat">
            <span>PENGU</span>
            <strong>{totals ? fmtCompact(totals.tokens.PENGU, "PENGU") : "—"}</strong>
            <small>{totals && data ? fmtUsd(totals.tokens.PENGU * data.prices.PENGU) : "—"}</small>
          </div>
        </div>
      )}

      {!preview && (
        <div className="panel lb-controls">
          <div className="lb-tabs" role="group" aria-label="Holder filter">
            <button
              type="button"
              aria-pressed={!includeContracts}
              onClick={() => setIncludeContracts(false)}
            >
              Users (AGW + EOA)
            </button>
            <button
              type="button"
              aria-pressed={includeContracts}
              onClick={() => setIncludeContracts(true)}
            >
              All (+ Contracts)
            </button>
          </div>
          <label className="lb-search">
            <Search size={13} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter username, @handle, or 0x…"
              aria-label="Filter holders"
            />
          </label>
          <div className="lb-meta">
            {data && (
              <span className="block">
                <Box size={12} /> Block {Number(data.blockNumber).toLocaleString("en-US")}
              </span>
            )}
            <button
              type="button"
              className="secondary"
              disabled={loading || refreshing}
              onClick={handleRefresh}
              title="Refresh live onchain balances (cached 20s min)"
            >
              <RefreshCw size={13} className={loading || refreshing ? "spin" : ""} /> Refresh
            </button>
          </div>
        </div>
      )}

      {errMsg && (
        <div className="error alert" role="alert">
          <CircleAlert size={15} />
          {errMsg}
          <button type="button" onClick={handleRefresh}>
            Try again
          </button>
        </div>
      )}

      <div className="panel lb-panel">
        <table className="lb-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Holder</th>
              <th>Total (ETH)</th>
              {TOKEN_META.map((t) => (
                <th key={t.symbol}>
                  <span>
                    <img src={t.icon} alt="" width={13} height={13} />
                    {t.label}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading &&
              Array.from({ length: preview ? 5 : 10 }, (_, i) => (
                <tr key={i}>
                  <td>
                    <span className="skeleton" style={{ width: 18 }} />
                  </td>
                  <td>
                    <span className="skeleton" style={{ width: 150 }} />
                  </td>
                  <td className="lb-total">
                    <span className="skeleton" style={{ width: 64, marginLeft: "auto" }} />
                  </td>
                  {TOKEN_META.map((t) => (
                    <td key={t.symbol} className="lb-col-tok">
                      <span className="skeleton" style={{ width: 48, marginLeft: "auto" }} />
                    </td>
                  ))}
                </tr>
              ))}

            {!loading &&
              filtered.map((entry) => (
                <tr key={entry.address}>
                  <td className={`lb-rank${entry.rank <= 3 ? " top" : ""}`}>{entry.rank}</td>
                  <td>
                    <HolderCell entry={entry} />
                  </td>
                  <td className="lb-total">
                    <strong>{fmtEth(entry.ethValue)}</strong>
                    <small>{fmtUsd(entry.usdValue)}</small>
                  </td>
                  {TOKEN_META.map((t) => {
                    const v = entry.balances[t.symbol];
                    return (
                      <td key={t.symbol} className={`lb-col-tok${v < 0.0001 ? " zero" : ""}`}>
                        {fmtCompact(v, t.symbol)}
                      </td>
                    );
                  })}
                  <td className="lb-tokens">
                    {TOKEN_META.filter((t) => entry.balances[t.symbol] >= 0.0001).map((t) => (
                      <span key={t.symbol} className="lb-tok-chip">
                        <img src={t.icon} alt="" width={13} height={13} />
                        {fmtCompact(entry.balances[t.symbol], t.symbol)} {t.label}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>

        {!loading && filtered.length === 0 && (
          <div className="lb-empty">
            {query ? "No matching holders found." : "No remaining balances found."}
          </div>
        )}

        {preview && activeGroup && activeGroup.entries.length > 0 && (
          <div className="lb-footer-bar">
            <span>
              Top 100 hold <strong>{fmtEth(activeGroup.totals.ethValue)}</strong> (
              {fmtUsd(activeGroup.totals.usdValue)}) across ETH, WETH, USDC.e, USDT &amp; PENGU
            </span>
            <Link className="bridge-link" href="/leaderboard">
              All {activeGroup.entries.length} <ArrowRight size={13} />
            </Link>
          </div>
        )}
      </div>

      {!preview && (
        <p className="note">
          Live balances read in a single Multicall3 batch from Abstract mainnet RPC (cached 60s); ranked by total
          ETH value using live DefiLlama prices. Profiles pre-indexed from Abstract Portal &amp; Web3.bio.
        </p>
      )}
    </section>
  );
}
