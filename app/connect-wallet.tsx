"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Wallet } from "lucide-react";
import type { Address } from "viem";
import { useConnect, useDisconnect, type Connector } from "wagmi";

export const AGW_ID = "xyz.abs.privy";
const METAMASK_FALLBACK_ID = "metaMask";

function isRonin(c: Connector) {
  return /ronin/i.test(c.id) || /ronin/i.test(c.name);
}

function isMetaMask(c: Connector) {
  return c.id === METAMASK_FALLBACK_ID || /metamask/i.test(c.id) || /metamask/i.test(c.name);
}

/** Order: Abstract Global Wallet first, then announced browser wallets (with MetaMask guaranteed, Ronin hidden), then generic fallback. */
export function sortConnectors(list: readonly Connector[]): Connector[] {
  const clean = list.filter((c) => !isRonin(c));
  const announced = clean.filter(
    (c) => c.id !== AGW_ID && c.id !== "injected" && c.id !== METAMASK_FALLBACK_ID,
  );
  const hasAnnouncedMetaMask = announced.some(isMetaMask);
  const metaMaskFallback = hasAnnouncedMetaMask
    ? []
    : clean.filter((c) => c.id === METAMASK_FALLBACK_ID);
  const fallback = clean.filter((c) => c.id === "injected");
  return [
    ...clean.filter((c) => c.id === AGW_ID),
    ...announced,
    ...metaMaskFallback,
    // Only show "Browser wallet" when no wallet announced itself.
    ...(announced.length === 0 ? fallback : []),
  ];
}

export function label(c: Connector) {
  if (c.id === AGW_ID) return "Abstract Global Wallet";
  if (c.id === METAMASK_FALLBACK_ID) return "MetaMask";
  if (c.id === "injected") return "Browser wallet";
  return c.name;
}

function MetaMaskIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path fill="#E17726" d="M29.2 3L17.9 11.4l2.1-5z" />
      <path fill="#E27625" d="M2.8 3l11.2 8.5-2-5.1zm22.4 17.8l-3 4.6 6.4 1.8 1.8-6.3zM1.6 20.9l1.8 6.3 6.4-1.8-3-4.6z" />
      <path fill="#E27625" d="M9.5 14.3l-1.8 2.7 6.3.3-.2-6.8zm13 0l-4.4-3.9-.1 6.9 6.3-.3zM9.8 25.4l3.8-1.9-3.3-2.6zm8.6-1.9l3.8 1.9-.5-4.5z" />
      <path fill="#D5BFB2" d="M22.2 25.4l-3.8-1.9.3 2.5v1zm-12.4 0l3.5 1.6v-1l.3-2.5z" />
      <path fill="#233447" d="M13.4 20.4l-3.2-.9 2.2-1zm5.2 0l1-1.9 2.2 1z" />
      <path fill="#CC6228" d="M9.8 25.4l.6-4.6-3.6.1zm11.8-4.6l.6 4.6 3-4.5zm2.7-3.8l-6.3.3.6 3.1 1-1.9 2.2 1zm-14.1 2.5l2.2-1 1 1.9.6-3.1-6.3-.3z" />
      <path fill="#E27525" d="M7.7 17l2.6 5.1-.1-2.5zm14.1 2.6l-.1 2.5 2.6-5.1zm-7.8-2.3l-.6 3.1.7 3.7.2-4.9zm4 0l-.3 1.9.2 4.9.7-3.7z" />
      <path fill="#F5841F" d="M18.6 20.4l-.7 3.7.5.4 3.3-2.6.1-2.5zm-8.4-.9l.1 2.5 3.3 2.6.5-.4-.7-3.7z" />
      <path fill="#C0AC9D" d="M18.7 27v-1l-.3-.3h-4.8l-.3.3v1l-3.5-1.6 1.2 1 2.5 1.7h4.9l2.5-1.7 1.2-1z" />
      <path fill="#161616" d="M18.4 23.5l-.5-.4h-3.8l-.5.4-.3 2.5.3-.3h4.8l.3.3z" />
      <path fill="#763E1A" d="M29.7 12l.9-4.6L29.2 3 18.4 11l4.1 3.5 5.9 1.7 1.3-1.5-.6-.4.9-.8-.7-.5.9-.7zM1.4 7.4L2.3 12l-.6.4.9.7-.7.5.9.8-.6.4 1.3 1.5 5.9-1.7 4.1-3.5L2.8 3z" />
      <path fill="#F5841F" d="M28.4 16.2l-5.9-1.7 1.8 2.5-2.6 5.1 3.5-.1h5.2zm-18.9-1.7l-5.9 1.7-2 5.8h5.2l3.5.1-2.6-5.1zm8.5 2.8l.4-6.4 1.7-4.5h-7.8l1.7 4.5.4 6.4.1 2v4.8h3.3v-4.8z" />
    </svg>
  );
}

export function ConnectorIcon({
  icon,
  id,
  name,
  size = 16,
}: {
  icon?: string;
  id?: string;
  name?: string;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) setBroken(true);
  }, [icon]);
  if ((!icon || broken) && (id === METAMASK_FALLBACK_ID || /metamask/i.test(id ?? "") || /metamask/i.test(name ?? ""))) {
    return <MetaMaskIcon size={size} />;
  }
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
      onAddresses(c.id === AGW_ID ? accounts.slice(0, 1) : [...accounts]);
      setOpen(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/reject|denied|cancel/i.test(msg) ? "Connection cancelled." : msg.split("\n")[0]);
    } finally {
      // Read the address, then let go, so another wallet can be connected next.
      await disconnectAsync({ connector: c }).catch(() => {});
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
              <ConnectorIcon icon={c.icon} id={c.id} name={c.name} size={16} />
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
