"use client";

import { useEffect, useState } from "react";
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

export function BridgeModal({ request, onClose, onSuccess }: Props) {
  const [signing, setSigning] = useState(false);
  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!signing && e.key === "Escape") onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [request, onClose, signing]);

  if (!request) return null;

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
            key={`${request.wallet ?? ""}:${request.agw ?? ""}:${request.action ?? ""}:${request.symbol ?? ""}:${request.hash ?? ""}`}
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
