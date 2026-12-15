"use client";

import { useEffect, useState } from "react";
import { Users } from "lucide-react";
import type { VisitorStats } from "@/lib/visitors";

const SESSION_KEY = "gnabs:visited:v1";

export function VisitorCounter() {
  const [stats, setStats] = useState<VisitorStats | null>(null);

  useEffect(() => {
    let cancelled = false;
    let alreadyCounted = false;
    try {
      alreadyCounted = sessionStorage.getItem(SESSION_KEY) === "1";
    } catch {
      // sessionStorage unavailable
    }

    (async () => {
      try {
        const res = await fetch("/api/visitors", {
          method: alreadyCounted ? "GET" : "POST",
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as VisitorStats;
        if (!alreadyCounted) {
          try {
            sessionStorage.setItem(SESSION_KEY, "1");
          } catch {
            // ignore storage errors
          }
        }
        if (!cancelled && typeof data.visitors === "number") {
          setStats(data);
        }
      } catch {
        // fail silently so footer stays clean
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  if (!stats || stats.visitors <= 0) return null;

  const visitorsText = stats.visitors.toLocaleString("en-US");
  const visitsText = stats.visits.toLocaleString("en-US");

  return (
    <span
      className="visitor-counter"
      title={`${visitorsText} unique ${stats.visitors === 1 ? "visitor" : "visitors"} · ${visitsText} total ${stats.visits === 1 ? "visit" : "visits"}`}
    >
      <Users size={12} aria-hidden="true" />
      <strong>{visitorsText}</strong>
      <span>{stats.visitors === 1 ? "visitor" : "visitors"}</span>
    </span>
  );
}
