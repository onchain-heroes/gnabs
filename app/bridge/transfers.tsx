"use client";

import { useEffect, useState } from "react";
import { type Address, type EIP1193Provider, type Hash, formatUnits, isHash } from "viem";
import { useConnect, type Connector } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  ExternalLink,
  LoaderCircle,
  Wallet,
} from "lucide-react";
import { AGW_ID, ConnectorIcon, label, sortConnectors } from "../connect-wallet";
import { TOKENS } from "@/lib/tokens";
import {
  balanceOf,
  confirm,
  finalize,
  identify,
  prepare,
  proveDestination,
  recipient,
  submit,
  withdrawalStatus,
  type Action,
  type Source,
} from "./transactions";

const actions = ["Bridge", "Finalize", "Unwrap", "Send"] as const;
const historyKey = "gnabs:abstract-withdrawals";
type Review = Awaited<ReturnType<typeof prepare>>;
type Status = Awaited<ReturnType<typeof withdrawalStatus>>;
type Transaction = { hash: Hash; ethereum: boolean; done: boolean };

function WalletOptions({
  onSelect,
  browserOnly = false,
}: {
  onSelect: (connector: Connector) => Promise<void>;
  browserOnly?: boolean;
}) {
  const { connectors } = useConnect();
  return (
    <div className="options">
      {sortConnectors(connectors)
        .filter((c) => !browserOnly || c.id !== AGW_ID)
        .map((c) => (
          <button className="secondary" key={c.uid} onClick={() => onSelect(c)}>
            <ConnectorIcon icon={c.icon} size={15} /> {label(c)}
          </button>
        ))}
    </div>
  );
}

async function providerFor(connector: Connector) {
  const provider = (await connector.getProvider()) as EIP1193Provider | undefined;
  if (!provider?.request) throw new Error("No browser wallet found. Install an Ethereum wallet to continue.");
  return provider;
}

function quoteError(e: unknown) {
  const message = e instanceof Error ? e.message : "Request failed.";
  if (/rejected|cancelled|denied/i.test(message)) return "Request cancelled in your wallet.";
  return message.split("\n")[0].slice(0, 220);
}

export function Transfers() {
  const [action, setAction] = useState<Action | "Finalize">("Bridge");
  const [source, setSource] = useState<Source>();
  const [verified, setVerified] = useState<Address>();
  const [symbol, setSymbol] = useState("ETH");
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [tx, setTx] = useState<Transaction>();
  const [hash, setHash] = useState("");
  const [history, setHistory] = useState<Hash[]>([]);
  const [status, setStatus] = useState<Status>();
  const token = TOKENS.find((t) => t.symbol === symbol)!;
  const balance = useQuery({
    queryKey: ["balance", source?.address, symbol],
    queryFn: () => balanceOf(source!.address, token),
    enabled: !!source && action !== "Finalize",
    retry: 1,
  });

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(historyKey) ?? "[]");
      if (Array.isArray(saved)) setHistory(saved.filter((h) => typeof h === "string" && isHash(h)));
    } catch {
      /* Manual hash entry also works without browser storage. */
    }
  }, []);

  function switchAction(next: typeof action) {
    setAction(next);
    setSymbol(next === "Unwrap" ? "WETH" : "ETH");
    setAmount("");
    setTo("");
    setReview(undefined);
    setTx(undefined);
    setError("");
    setStatus(undefined);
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

  async function track(id: Hash, ethereum: boolean) {
    setTx({ hash: id, ethereum, done: false });
    setReview(undefined);
    setAmount("");
    if (action === "Bridge") {
      setHash(id);
      const next = [id, ...history.filter((h) => h !== id)];
      setHistory(next);
      try {
        localStorage.setItem(historyKey, JSON.stringify(next));
      } catch {
        /* Keep the hash visible for manual recovery. */
      }
    }
    setBusy("Waiting for confirmation…");
    await confirm(id, ethereum);
    setTx({ hash: id, ethereum, done: true });
    if (!ethereum) void balance.refetch();
    else setStatus(undefined);
  }

  function inspect() {
    setStatus(undefined);
    void run("Checking Ethereum settlement…", async () => setStatus(await withdrawalStatus(hash.trim())));
  }

  function resetSource() {
    setSource(undefined);
    setVerified(undefined);
    switchAction(action);
  }

  return (
    <div className="wrap content transfer-layout">
      <div className="panel transfer">
        <fieldset disabled={!!busy}>
          <nav aria-label="Transfer action">
            {actions.map((a) => (
              <button key={a} aria-pressed={a === action} onClick={() => switchAction(a)}>
                {a}
              </button>
            ))}
          </nav>
          {action === "Finalize" ? (
            <>
              <h2>Finalize on Ethereum</h2>
              <label>
                Abstract withdrawal transaction hash
                <input
                  value={hash}
                  placeholder="0x…"
                  spellCheck={false}
                  onChange={(e) => {
                    setHash(e.target.value);
                    setStatus(undefined);
                    setTx(undefined);
                  }}
                />
              </label>
              {history.length > 0 && (
                <label>
                  Withdrawals saved on this device
                  <select
                    value={history.find((h) => h === hash) ?? ""}
                    onChange={(e) => {
                      setHash(e.target.value);
                      setStatus(undefined);
                      setTx(undefined);
                    }}
                  >
                    <option value="">Select a transaction</option>
                    {history.map((h) => (
                      <option key={h} value={h}>
                        {h.slice(0, 12)}…{h.slice(-10)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button className="secondary" onClick={inspect}>
                Check status
              </button>
              {status && (
                <div className="summary">
                  <strong>
                    {status.complete
                      ? "Already finalized"
                      : status.ready
                        ? "Ready to finalize"
                        : "Waiting for Ethereum settlement"}
                  </strong>
                  <p>
                    {status.amount} {status.symbol} to <code>{status.receiver}</code>
                  </p>
                  {status.ready && !status.complete && !tx && (
                    <>
                      <p>Choose the receiving wallet to finalize on Ethereum. You will pay Ethereum gas.</p>
                      <WalletOptions
                        browserOnly
                        onSelect={(c) =>
                          run("Confirm finalization in your wallet…", async () => {
                            const id = await finalize(await providerFor(c), status.hash);
                            await track(id, true);
                          })
                        }
                      />
                    </>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="heading">
                <h2>
                  <Wallet />
                  {source?.agw ? "Abstract Global Wallet (AGW)" : "Abstract wallet"}
                </h2>
                {source && (
                  <button className="add" onClick={resetSource}>
                    Change
                  </button>
                )}
              </div>
              {!source ? (
                <>
                  <p>
                    Connect the wallet holding your funds on Abstract. You’ll review each transaction before
                    signing.
                  </p>
                  <WalletOptions
                    onSelect={(c) =>
                      run("Connecting to " + label(c) + "…", async () =>
                        setSource(await identify(await providerFor(c), c.id === AGW_ID)),
                      )
                    }
                  />
                </>
              ) : (
                <>
                  <code className="source">{source.address}</code>
                  {review ? (
                    <div className="summary">
                      <strong>Review {review.action.toLowerCase()}</strong>
                      <p>
                        {review.input} {review.token.symbol}{" "}
                        {review.action === "Unwrap"
                          ? "to ETH on Abstract"
                          : review.action === "Send"
                            ? "on Abstract"
                            : "to Ethereum mainnet"}
                      </p>
                      <p>
                        Recipient <code>{review.to}</code>
                      </p>
                      {review.l1Token && (
                        <p>
                          Ethereum token <code>{review.l1Token}</code>
                        </p>
                      )}
                      <div className="actions">
                        <button className="secondary" onClick={() => setReview(undefined)}>
                          Back
                        </button>
                        <button
                          className="primary"
                          onClick={() =>
                            run("Confirm in your wallet…", async () =>
                              track(await submit(source, review), false),
                            )
                          }
                        >
                          Confirm {action.toLowerCase()} <ArrowRight />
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
                              {TOKENS.filter((t) => action !== "Bridge" || t.symbol !== "WETH").map((t) => (
                                <option key={t.symbol}>{t.symbol}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <p>
                          Available ·{" "}
                          {balance.data === undefined
                            ? balance.isError
                              ? "Lookup failed"
                              : "Checking…"
                            : formatUnits(balance.data, token.decimals) + " " + symbol}
                        </p>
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
                          <>
                            <h3>Ethereum receiving wallet</h3>
                            {source.agw && (
                              <p className="important">
                                Use a different wallet from your AGW. Choose an Ethereum account you control.
                              </p>
                            )}
                            {verified ? (
                              <>
                                <code className="source">
                                  <Check size={16} /> {verified}
                                </code>
                                <button className="add" onClick={() => setVerified(undefined)}>
                                  Change receiver
                                </button>
                              </>
                            ) : (
                              <>
                                <p>
                                  Choose a browser wallet and sign a message to verify your receiving address.
                                  Only externally owned accounts (EOAs) without delegated code are supported.
                                </p>
                                <WalletOptions
                                  browserOnly
                                  onSelect={(c) =>
                                    run("Verify the receiving wallet…", async () =>
                                      setVerified(await proveDestination(source, await providerFor(c))),
                                    )
                                  }
                                />
                              </>
                            )}
                          </>
                        )}
                        <button
                          className="primary"
                          disabled={
                            !amount || (action === "Bridge" && !verified) || (action === "Send" && !to)
                          }
                          onClick={() =>
                            run("Checking the transfer…", async () => {
                              const receiver =
                                action === "Bridge"
                                  ? verified!
                                  : action === "Send"
                                    ? recipient(to.trim())
                                    : source.address;
                              setReview(await prepare(source, action, token, amount, receiver));
                            })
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
              {action === "Bridge" ? (
                <>
                  <p>Save this hash. Return to finalize once Ethereum settlement is complete.</p>
                  <button className="secondary" onClick={() => switchAction("Finalize")}>
                    Check finalization <ArrowRight size={16} />
                  </button>
                </>
              ) : (
                <button className="secondary" onClick={() => switchAction("Bridge")}>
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
      <aside className="panel transfer">
        <h2>
          {action === "Send"
            ? "Stay on Abstract"
            : action === "Unwrap"
              ? "Unwrap WETH"
              : "How withdrawals work"}
        </h2>
        {action === "Send" ? (
          <p>A send moves funds between Abstract addresses. Use Bridge to move funds to Ethereum.</p>
        ) : action === "Unwrap" ? (
          <p>
            Exchange WETH for ETH in the same Abstract wallet. Once confirmed, choose Bridge to withdraw ETH.
          </p>
        ) : (
          <>
            <h3>1 · Withdraw on Abstract</h3>
            <p>
              Unwrap WETH first. Token withdrawals require a matching native bridge route. Leave ETH for gas.
            </p>
            <h3>2 · Finalize on Ethereum</h3>
            <p>
              Save the withdrawal hash. After settlement, come back with ETH on Ethereum to cover the second
              transaction.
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
