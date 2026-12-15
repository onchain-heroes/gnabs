"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Address } from "viem";
import { ConnectWallet } from "./connect-wallet";
import type { BalancesResponse } from "@/lib/balances";
import { formatAmount } from "@/lib/format";
import { parseAddresses } from "@/lib/parse";
import { MAX_WALLETS, TOKENS } from "@/lib/tokens";

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; data: BalancesResponse };

const EXPLORER = "https://abscan.org/address/";

function short(a: string) {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export function Checker() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const fromUrl = params.get("a") ?? "";

  const [rows, setRows] = useState<string[]>(() => {
    const initial = fromUrl.split(",").filter(Boolean);
    return initial.length > 0 ? initial : [""];
  });
  const [showInvalid, setShowInvalid] = useState(false);
  const [state, setState] = useState<State>({ kind: "idle" });

  const load = useCallback(async (addresses: string[]) => {
    setState({ kind: "loading" });
    try {
      const qs = addresses.map((a) => `address=${a}`).join("&");
      const res = await fetch(`/api/balances?${qs}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
      setState({ kind: "done", data: body as BalancesResponse });
    } catch (e) {
      setState({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  // Load whenever the shareable ?a= list changes.
  useEffect(() => {
    const { addresses } = parseAddresses(fromUrl);
    if (addresses.length > 0) void load(addresses);
  }, [fromUrl, load]);

  function run(list: string[]) {
    const { addresses, invalid, tooMany } = parseAddresses(list.join("\n"));
    if (invalid.length > 0) {
      setShowInvalid(true);
      setState({ kind: "error", message: "Fix the highlighted address before checking." });
      return;
    }
    setShowInvalid(false);
    if (tooMany) {
      setState({ kind: "error", message: `At most ${MAX_WALLETS} wallets at a time.` });
      return;
    }
    if (addresses.length === 0) {
      setState({ kind: "error", message: "Enter at least one wallet address." });
      return;
    }
    const next = addresses.join(",");
    if (next === fromUrl) void load(addresses);
    else router.replace(`${pathname}?a=${next}`, { scroll: false });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    run(rows);
  }

  /** Replace row i; pasting several addresses into one input spreads them over new rows. */
  function setRow(i: number, value: string) {
    const parts = value.split(/[\s,;]+/).filter(Boolean);
    setRows((r) => {
      if (parts.length <= 1) return r.map((v, j) => (j === i ? value : v));
      return [...r.slice(0, i), ...parts, ...r.slice(i + 1)];
    });
  }

  function addRow() {
    setRows((r) => [...r, ""]);
  }

  function removeRow(i: number) {
    setRows((r) => (r.length === 1 ? [""] : r.filter((_, j) => j !== i)));
  }

  // A connected wallet fills the first empty input (or a new one) and is checked right away.
  function addConnected(added: Address[]) {
    const filled = rows.filter((v) => v.trim() !== "");
    const merged = parseAddresses([...filled, ...added].join("\n"));
    const next = [...merged.addresses, ...merged.invalid];
    setRows(next);
    run(next);
  }

  const rowInvalid = (v: string) => showInvalid && v.trim() !== "" && parseAddresses(v).invalid.length > 0;

  const data = state.kind === "done" ? state.data : null;
  const multi = (data?.wallets.length ?? 0) > 1;

  return (
    <>
      <form onSubmit={submit}>
        <div className="rows">
          {rows.map((value, i) => (
            <div className="row" key={i}>
              <input
                value={value}
                onChange={(e) => setRow(i, e.target.value)}
                placeholder="0x… wallet address"
                spellCheck={false}
                autoComplete="off"
                aria-label={`Wallet ${i + 1}`}
                aria-invalid={rowInvalid(value)}
                className={rowInvalid(value) ? "invalid" : undefined}
                autoFocus={i === 0 && !fromUrl}
              />
              {(rows.length > 1 || value !== "") && (
                <button
                  type="button"
                  className="icon"
                  onClick={() => removeRow(i)}
                  aria-label={`Remove wallet ${i + 1}`}
                  title="Remove"
                >
                  ×
                </button>
              )}
            </div>
          ))}
          {rows.length < MAX_WALLETS && (
            <button type="button" className="link" onClick={addRow}>
              + Add wallet
            </button>
          )}
        </div>
        <div className="actions">
          <button type="submit" disabled={state.kind === "loading"}>
            {state.kind === "loading" ? "Checking…" : "Check balances"}
          </button>
          <ConnectWallet onAddresses={addConnected} />
        </div>
      </form>

      {state.kind === "error" && <p className="error">{state.message}</p>}

      {data && (
        <section>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Wallet</th>
                  {TOKENS.map((t) => (
                    <th key={t.symbol} className="num" title={t.name}>
                      {t.symbol}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.wallets.map((w) => (
                  <tr key={w.address}>
                    <td>
                      <a href={EXPLORER + w.address} target="_blank" rel="noreferrer" title={w.address}>
                        <code>{short(w.address)}</code>
                      </a>
                    </td>
                    {TOKENS.map((t) => (
                      <td key={t.symbol} className="num">
                        {w.balances[t.symbol] === undefined ? (
                          <span className="error" title="Lookup failed">
                            error
                          </span>
                        ) : (
                          formatAmount(w.balances[t.symbol], t.decimals)
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {multi && (
                <tfoot>
                  <tr>
                    <td>Total ({data.wallets.length} wallets)</td>
                    {TOKENS.map((t) => (
                      <td key={t.symbol} className="num">
                        {formatAmount(data.totals[t.symbol], t.decimals)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <p className="muted small">
            Abstract mainnet, block {Number(data.blockNumber).toLocaleString("en-US")}. USDC is
            Stargate-bridged USDC.e. Share this page&apos;s URL to show the same wallets.
          </p>
        </section>
      )}
    </>
  );
}
