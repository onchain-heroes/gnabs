"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Megaphone } from "lucide-react";

// Abstract mainnet shutdown: December 15, 2026 at 17:00 UTC (12:00 PM EST)
const SHUTDOWN_AT = Date.UTC(2026, 11, 15, 17, 0, 0);

function formatRemaining(ms: number) {
  if (ms <= 0) return "Ended";
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return days > 0
    ? `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`
    : `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
}

export function ShutdownNotice() {
  const [remaining, setRemaining] = useState<number | null>(null);

  useEffect(() => {
    const update = () => setRemaining(Math.max(0, SHUTDOWN_AT - Date.now()));
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <a
      className="notice"
      data-bridge-background=""
      href="https://x.com/AbstractChain/status/2132610390798590071"
      target="_blank"
      rel="noreferrer"
      title="Abstract mainnet shuts down Dec 15, 2026 at 17:00 UTC"
    >
      <Megaphone size={13} />
      <span>Abstract is shutting down</span>
      {remaining !== null && (
        <span className="countdown" aria-live="off">
          {formatRemaining(remaining)}
        </span>
      )}
      <ExternalLink size={12} />
    </a>
  );
}
