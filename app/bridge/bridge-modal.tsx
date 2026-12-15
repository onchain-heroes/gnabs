"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeftRight, X } from "lucide-react";
import type { Address, Hash } from "viem";
import { Transfers, type TabAction, type TransfersProps } from "./transfers";
import "./bridge.css";

export type BridgeModalRequest = {
  wallet?: Address;
  agw?: boolean;
  username?: string;
  action?: TabAction;
  symbol?: string;
  hash?: Hash;
};

type Props = {
  request: BridgeModalRequest | null;
  onClose: () => void;
  onSuccess?: TransfersProps["onSuccess"];
};

export function BridgeModal({ request, ...props }: Props) {
  if (!request) return null;
  return (
    <ActiveBridgeModal
      key={`${request.wallet ?? ""}:${request.agw ?? ""}:${request.action ?? ""}:${request.symbol ?? ""}:${request.hash ?? ""}`}
      request={request}
      {...props}
    />
  );
}

function ActiveBridgeModal({ request, onClose, onSuccess }: Props & { request: BridgeModalRequest }) {
  const [signing, setSigning] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    // Keep wallet-provider portals available while disabling the surrounding page.
    const background = document.querySelectorAll("[data-bridge-background]:not([inert])");
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    background.forEach(node => node.setAttribute("inert", ""));
    return () => {
      background.forEach(node => node.removeAttribute("inert"));
      document.body.style.overflow = prevOverflow;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  useLayoutEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!signing && e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, signing]);

  return (
    <div
      className="bridge-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (!signing && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="panel bridge-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Bridge to Ethereum"
      >
        <div className="bridge-modal-header">
          <div>
            <h2>
              <ArrowLeftRight size={15} /> Move funds to Ethereum
            </h2>
            <p className="bridge-modal-sub">
              Unwrap WETH, bridge ETH / USDC / USDT, or finalize in-flight withdrawals.
            </p>
          </div>
          <button
            type="button"
            ref={closeButton}
            className="icon bridge-modal-close"
            disabled={signing}
            onClick={onClose}
            aria-label="Close bridge modal"
          >
            <X size={16} />
          </button>
        </div>
        <div className="bridge-modal-scroll">
          <Transfers
            modal
            initialWallet={request.wallet}
            initialAgw={request.agw}
            initialUsername={request.username}
            initialAction={request.action}
            initialSymbol={request.symbol}
            initialHash={request.hash}
            onSigningChange={setSigning}
            onSuccess={onSuccess}
          />
        </div>
      </div>
    </div>
  );
}
