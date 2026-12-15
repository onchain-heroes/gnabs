"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  ArrowLeftRight,
  CircleAlert,
  Clipboard,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Trophy,
  Wallet,
  X,
} from "lucide-react";
import type { Address } from "viem";
import { BridgeModal, type BridgeModalRequest } from "./bridge/bridge-modal";
import { ConnectWallet } from "./connect-wallet";
import { Leaderboard } from "./leaderboard/leaderboard";
import { CopyButton, Results } from "./results";
import type { BalancesResponse } from "@/lib/balances";
import { parseAddresses } from "@/lib/parse";
import { MAX_WALLETS } from "@/lib/tokens";

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; data: BalancesResponse };

function initialRows(query: string) {
  const rows = query.split(",").filter(Boolean);
  return rows.length ? rows : [""];
}

export function Checker() {
  const router = useRouter();
  const pathname = usePathname();
  const fromUrl = useSearchParams().get("a") ?? "";
  const [rows, setRows] = useState(() => initialRows(fromUrl));
  const [editing, setEditing] = useState(!fromUrl);
  const [warning, setWarning] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [bridgeModal, setBridgeModal] = useState<BridgeModalRequest | null>(null);
  const [bridgeRefreshKey, setBridgeRefreshKey] = useState(0);
  const request = useRef<AbortController | null>(null);
  const confirmed = useRef({ abstract: 0n, ethereum: 0n });
  const currentSelection = useRef(fromUrl);
  const inputs = useRef<HTMLDivElement>(null);

  const load = useCallback(async (addresses: string[], opts?: { fresh?: boolean }) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ kind: "loading" });
    try {
      const fresh = opts?.fresh || confirmed.current.abstract > 0n || confirmed.current.ethereum > 0n;
      const qs = addresses.map((a) => `address=${a}`).join("&") + (fresh ? "&fresh=1" : "");
      for (let attempt = 0; attempt < 3; attempt++) {
        controller.signal.throwIfAborted();
        const res = await fetch(`/api/balances?${qs}`, {
          signal: controller.signal,
          cache: fresh || attempt ? "no-store" : "default",
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
        if (controller.signal.aborted || request.current !== controller) return;
        if (BigInt(body.blockNumber) >= confirmed.current.abstract &&
            (body.ethereumBlock === undefined || BigInt(body.ethereumBlock) >= confirmed.current.ethereum)) {
          setState({ kind: "done", data: body as BalancesResponse });
          return;
        }
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1250));
      }
      throw new Error("Balance data is behind the confirmed transaction. Refresh shortly.");
    } catch (e) {
      if (!controller.signal.aborted) {
        setState({ kind: "error", message: e instanceof Error ? e.message : String(e) });
      }
    }
  }, []);

  const validate = useCallback((list: string[]) => {
    const { addresses, invalid, tooMany } = parseAddresses(list.join("\n"));
    if (invalid.length) setWarning("Fix the highlighted wallet addresses.");
    else if (tooMany) setWarning(`Check up to ${MAX_WALLETS} wallets at a time.`);
    else if (!addresses.length) setWarning("Enter a wallet address or connect a wallet.");
    else {
      setWarning("");
      return addresses;
    }
    setEditing(true);
  }, []);

  useEffect(() => {
    currentSelection.current = fromUrl;
    confirmed.current = { abstract: 0n, ethereum: 0n };
    const initial = initialRows(fromUrl);
    setRows(initial);
    setEditing(!fromUrl);
    setWarning("");
    setState({ kind: "idle" });
    if (fromUrl) {
      const addresses = validate(initial);
      if (addresses) {
        setRows(addresses);
        void load(addresses);
      }
    }
    return () => { currentSelection.current = ""; request.current?.abort(); };
  }, [fromUrl, load, validate]);

  function run(list: string[]) {
    const addresses = validate(list);
    if (!addresses) return;
    const next = addresses.join(",");
    setEditing(false);
    setRows(addresses);
    if (next === fromUrl) void load(addresses);
    else {
      request.current?.abort();
      setState({ kind: "loading" });
      router.replace(`${pathname}?a=${next}`, { scroll: false });
    }
  }

  function setRow(i: number, value: string) {
    const parts = value.split(/[\s,;]+/).filter(Boolean);
    const next = [...rows.slice(0, i), ...(parts.length > 1 ? parts : [value]), ...rows.slice(i + 1)];
    setRows(next);
    if (warning && next.some(Boolean)) validate(next);
    else setWarning("");
  }

  async function paste(i: number) {
    try {
      setRow(i, await navigator.clipboard.readText());
    } catch {
      setWarning("Clipboard unavailable. Paste directly into the address field.");
    }
  }

  function addConnected(added: Address[]) {
    const list = [...rows.filter((v) => v.trim()), ...added];
    setRows(list);
    run(list);
  }

  function openBridge(request: BridgeModalRequest) {
    setBridgeModal(current => current ?? request);
  }

  const loading = state.kind === "loading";
  const data = state.kind === "done" ? state.data : null;
  const checked = useMemo(() => parseAddresses(fromUrl).addresses, [fromUrl]);
  const count = loading && !editing ? rows.length : (data?.wallets.length ?? checked.length);

  return (
    <>
      <header data-bridge-background="">
        <div className="wrap bar">
          <div className="brand-group">
            <Link className="brand" href="/" aria-label="gnabs home">
              <img src="/icon.svg" alt="" width={22} height={22} />
              gnabs
            </Link>
            <span className="brand-divider" aria-hidden="true" />
            <img
              className="och-header-logo"
              src="/onchain-heroes.png"
              alt="Onchain Heroes"
              width={78}
              height={24}
            />
          </div>
          <span className="network">
            <i /> Abstract Mainnet
          </span>
          <Link href="/leaderboard" className="bridge-link">
            <Trophy size={14} />
            Leaderboard
          </Link>
          <button
            type="button"
            className="bridge-link"
            onClick={() => openBridge({ wallet: checked[0], action: "Bridge" })}
          >
            <ArrowLeftRight size={14} />
            Bridge
          </button>
          <ConnectWallet onAddresses={addConnected} />
        </div>
      </header>
      <main data-bridge-background="">
        <div className="hero">
          <div className="wrap">
            <h1>
              Balance checker<span>.</span>
            </h1>
            <p>See what you still have on Abstract.</p>
          </div>
        </div>
        <div className="wrap content">
          {editing ? (
            <form
              className="panel"
              onSubmit={(e) => {
                e.preventDefault();
                run(rows);
              }}
            >
              <div className="heading">
                <h2>
                  <Wallet /> Wallet addresses
                </h2>
                <span className="limit">
                  {rows.length} / {MAX_WALLETS}
                </span>
              </div>
              <div className="rows" ref={inputs}>
                {rows.map((value, i) => (
                  <div className="row" key={i}>
                    <span className="index">{String(i + 1).padStart(2, "0")}</span>
                    <input
                      value={value}
                      onChange={(e) => setRow(i, e.target.value)}
                      onPaste={(e) => {
                        const text = e.clipboardData.getData("text");
                        if (/\S[\s,;]+\S/.test(text)) {
                          e.preventDefault();
                          setRow(i, text);
                        }
                      }}
                      placeholder="Paste one or more addresses"
                      spellCheck={false}
                      autoComplete="off"
                      autoCapitalize="off"
                      aria-label={`Wallet ${i + 1}`}
                      aria-invalid={!!warning && parseAddresses(value).invalid.length > 0}
                    />
                    {!value && (
                      <button
                        type="button"
                        className="paste"
                        onClick={() => paste(i)}
                        aria-label={`Paste wallet ${i + 1}`}
                      >
                        <Clipboard size={13} />
                        <span>Paste</span>
                      </button>
                    )}
                    {(rows.length > 1 || value !== "") && (
                      <button
                        type="button"
                        className="icon remove"
                        aria-label={`Remove wallet ${i + 1}`}
                        onClick={() => {
                          const next = rows.length === 1 ? [""] : rows.filter((_, j) => j !== i);
                          setRows(next);
                          if (warning && next.some(Boolean)) validate(next);
                          else setWarning("");
                        }}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {warning && (
                <p className="error" role="alert">
                  <CircleAlert size={16} />
                  {warning}
                </p>
              )}
              <div className="actions">
                {rows.length < MAX_WALLETS && (
                  <button
                    type="button"
                    className="add"
                    onClick={() => {
                      setRows([...rows, ""]);
                      requestAnimationFrame(() =>
                        inputs.current?.querySelector<HTMLInputElement>(".row:last-child input")?.focus(),
                      );
                    }}
                  >
                    <Plus size={15} /> Add wallet
                  </button>
                )}
                {state.kind !== "idle" && (
                  <button
                    type="button"
                    className="cancel"
                    onClick={() => {
                      setRows(checked);
                      setWarning("");
                      setEditing(false);
                    }}
                  >
                    Cancel
                  </button>
                )}
                <button type="submit" className="primary" disabled={loading}>
                  {loading ? (
                    <>
                      Checking… <LoaderCircle className="spin" />
                    </>
                  ) : (
                    <>
                      Check balances <ArrowRight />
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="panel toolbar">
              <h2>
                <Wallet /> {count} {count === 1 ? "wallet" : "wallets"}
              </h2>
              <button className="secondary edit" onClick={() => setEditing(true)}>
                <Pencil size={13} /> Edit<span> wallets</span>
              </button>
              <button
                className="secondary refresh"
                aria-label="Refresh balances"
                title="Refresh balances"
                disabled={loading}
                onClick={() => {
                  setBridgeRefreshKey((k) => k + 1);
                  void load(checked, { fresh: true });
                }}
              >
                <RefreshCw size={14} className={loading ? "spin" : ""} />
              </button>
              <CopyButton />
            </div>
          )}
          {state.kind === "error" && (
            <div className="error alert" role="alert">
              <CircleAlert size={15} />
              {state.message}
              <button onClick={() => load(checked)}>Try again</button>
            </div>
          )}
          <Results
            data={data}
            loading={loading}
            count={count}
            refreshKey={bridgeRefreshKey}
            onOpenBridge={openBridge}
          />
          {state.kind === "idle" && <Leaderboard preview />}
        </div>
      </main>
      <BridgeModal
        request={bridgeModal}
        onClose={() => setBridgeModal(null)}
        onSuccess={({ blockNumber, ethereum }) => {
          if (!currentSelection.current || currentSelection.current !== fromUrl) return;
          const chain = ethereum ? "ethereum" : "abstract";
          if (blockNumber > confirmed.current[chain]) confirmed.current[chain] = blockNumber;
          setBridgeRefreshKey((k) => k + 1);
          if (checked.length) void load(checked, { fresh: true });
        }}
      />
    </>
  );
}
