"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Wallet } from "lucide-react";
import type { Address } from "viem";
import { useConnect, useDisconnect, type Connector } from "wagmi";

export const AGW_ID = "xyz.abs.privy";

/** Order: Abstract Global Wallet first, then announced browser wallets, then generic fallback. */
export function sortConnectors(list: readonly Connector[]): Connector[] {
  const announced = list.filter((c) => c.id !== AGW_ID && c.id !== "injected");
  const fallback = list.filter((c) => c.id === "injected");
  return [
    ...list.filter((c) => c.id === AGW_ID),
    ...announced,
    // Only show "Browser wallet" when no wallet announced itself.
    ...(announced.length === 0 ? fallback : []),
  ];
}

export function label(c: Connector) {
  if (c.id === AGW_ID) return "Abstract Global Wallet";
  if (c.id === "injected") return "Browser wallet";
  return c.name;
}

export function ConnectorIcon({ icon, size = 16 }: { icon?: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) setBroken(true);
  }, [icon]);
  if (!icon || broken) return <Wallet size={size} />;
  return <img ref={ref} src={icon} alt="" width={size} height={size} onError={() => setBroken(true)} />;
}

export function ConnectWallet({ onAddresses }: { onAddresses: (a: Address[]) => void }) {
  const { connectors, connectAsync } = useConnect();
  const { disconnectAsync } = useDisconnect();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  async function connect(c: Connector) {
    setError(null);
    setPending(c.uid);
    try {
      let accounts: readonly Address[];
      try {
        ({ accounts } = await connectAsync({ connector: c }));
      } catch (e) {
        // Wallet was still connected (e.g. a second click): read its accounts directly.
        if ((e as { name?: string }).name !== "ConnectorAlreadyConnectedError") throw e;
        accounts = await c.getAccounts();
      }
      onAddresses([...accounts]);
      setOpen(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/reject|denied|cancel/i.test(msg) ? "Connection cancelled." : msg.split("\n")[0]);
    } finally {
      // Read the address, then let go, so another wallet can be connected next.
      await disconnectAsync().catch(() => {});
      setPending(null);
    }
  }

  const list = sortConnectors(connectors);

  return (
    <div className="connect" ref={ref}>
      <button type="button" className="secondary" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Wallet size={14} /> Connect wallet <ChevronDown size={13} />
      </button>
      {open && (
        <div className="menu" role="menu">
          <p className="muted small">Adds the wallet&apos;s address to the list. Nothing is signed.</p>
          {list.map((c) => (
            <button
              key={c.uid}
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={pending !== null}
              onClick={() => connect(c)}
            >
              <ConnectorIcon icon={c.icon} size={16} />
              <span>{pending === c.uid ? "Connecting…" : label(c)}</span>
            </button>
          ))}
          {list.length === 1 && (
            <p className="muted small">No browser wallet found. Install Rabby or MetaMask to use one.</p>
          )}
          {error && (
            <p role="alert" className="error small">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
