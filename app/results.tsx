import { useEffect, useState } from "react";
import { ArrowUpRight, Box, Check, CircleAlert, Copy, Link2, List, PieChart } from "lucide-react";
import type { BalancesResponse } from "@/lib/balances";
import { formatAmount } from "@/lib/format";
import { TOKENS, type Token } from "@/lib/tokens";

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
      <Icon size={address ? 15 : 17} />
      {!address && <span>Share</span>}
      <span role="status" className="feedback">
        {status === "copied" ? "Copied!" : status === "failed" ? "Copy failed" : ""}
      </span>
    </button>
  );
}

function Logo({ token }: { token: Token }) {
  const file = token.symbol === "ETH" ? "eth.svg" : token.symbol.toLowerCase() + ".png";
  return <img className="token" src={`/tokens/${file}`} alt="" width={32} height={32} />;
}

function Amount({ value, token }: { value?: string; token: Token }) {
  if (value === undefined) return <span className="error">Unavailable</span>;
  const amount = formatAmount(value, token.decimals);
  return <span className={amount.length > 13 ? "long" : undefined}>{amount}</span>;
}

type Props = { data: BalancesResponse | null; loading: boolean; count: number };

export function Results({ data, loading, count }: Props) {
  const incomplete = TOKENS.filter((t) => data?.wallets.some((w) => w.balances[t.symbol] === undefined));
  const total = (t: Token) => (incomplete.includes(t) ? undefined : data?.totals[t.symbol]);
  return (
    <section aria-label="Balances" aria-busy={loading}>
      <div className="heading">
        <h2>
          <PieChart /> Token balances
        </h2>
        {data && (
          <span className="block">
            <Box size={14} /> Block {Number(data.blockNumber).toLocaleString("en-US")}
          </span>
        )}
      </div>
      {incomplete.length > 0 && (
        <p className="error alert" role="alert">
          <CircleAlert size={16} /> Some balances could not be read. Refresh to retry.
        </p>
      )}
      <div className="cards">
        {TOKENS.map((t) => (
          <div className="card panel" key={t.symbol} data-symbol={t.symbol} title={t.name}>
            <h3>
              <Logo token={t} />
              {t.symbol}
            </h3>
            <div className="amount">
              {loading ? (
                <span className="skeleton" />
              ) : data ? (
                <Amount value={total(t)} token={t} />
              ) : (
                <span className="empty" aria-label="No balance checked">
                  —
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
      {(loading || data) && (
        <>
          <h2>
            <List /> Wallet breakdown
          </h2>
          <div className="panel breakdown">
            <table>
              <thead>
                <tr>
                  <th>Wallet</th>
                  {TOKENS.map((t) => (
                    <th key={t.symbol}>
                      <span>
                        <Logo token={t} />
                        {t.symbol}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loading &&
                  Array.from({ length: Math.min(count, 6) }, (_, i) => (
                    <tr key={i}>
                      <td>
                        <span className="skeleton" />
                      </td>
                      {TOKENS.map((t) => (
                        <td key={t.symbol}>
                          <span className="skeleton" />
                        </td>
                      ))}
                    </tr>
                  ))}
                {data?.wallets.map(({ address, balances }) => (
                  <tr key={address}>
                    <td>
                      <div className="address">
                        <a
                          href={`https://abscan.org/address/${address}`}
                          target="_blank"
                          rel="noreferrer"
                          title={address}
                        >
                          <code>
                            {address.slice(0, 6)}…{address.slice(-4)}
                          </code>
                          <ArrowUpRight size={16} />
                        </a>
                        <CopyButton address={address} />
                      </div>
                    </td>
                    {TOKENS.map((t) => (
                      <td key={t.symbol}>
                        <span className="mobile-label">
                          <Logo token={t} />
                          {t.symbol}
                        </span>
                        <Amount value={balances[t.symbol]} token={t} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {data && count > 1 && (
                <tfoot>
                  <tr>
                    <th>Total ({count} wallets)</th>
                    {TOKENS.map((t) => (
                      <td key={t.symbol}>
                        <span className="mobile-label">
                          <Logo token={t} />
                          {t.symbol}
                        </span>
                        <Amount value={total(t)} token={t} />
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
      <p className="note">USDC is Stargate-bridged USDC.e.</p>
    </section>
  );
}
