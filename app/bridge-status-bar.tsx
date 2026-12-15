"use client";

import { useQuery } from "@tanstack/react-query";
import type { BridgeRouteStatus, BridgeStatusResponse } from "@/lib/bridge-status";

const STATUS_LABEL: Record<BridgeRouteStatus["status"], string> = {
  live: "Live",
  paused: "Paused",
  unavailable: "Unavailable",
};

export function BridgeStatusBar() {
  const { data } = useQuery<BridgeStatusResponse>({
    queryKey: ["bridge-status"],
    queryFn: async () => {
      const res = await fetch("/api/bridge-status");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as BridgeStatusResponse;
    },
    staleTime: 60_000,
    refetchInterval: 120_000,
    retry: 1,
  });

  if (!data?.routes?.length) return null;

  return (
    <div className="bridge-status-bar" role="status" aria-label="Bridge route status" data-bridge-background="">
      <div className="wrap bridge-status-inner">
        <span className="bridge-status-title">Bridges</span>
        <div className="bridge-status-list">
          {data.routes.map((route) => (
            <span
              key={route.id}
              className={`bridge-status-chip ${route.status}`}
              title={route.detail}
            >
              <i className="bridge-status-dot" aria-hidden="true" />
              <span className="bridge-status-name">{route.label}</span>
              <span className="bridge-status-state">
                {route.status === "live" ? `${STATUS_LABEL[route.status]} · ${route.eta}` : STATUS_LABEL[route.status]}
              </span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
