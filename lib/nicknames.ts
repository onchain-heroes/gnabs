"use client";

import { useCallback, useEffect, useState } from "react";

export const NICKNAMES_STORAGE_KEY = "gnabs:wallet-nicknames";
export const MAX_NICKNAME_LENGTH = 32;
const EVENT_NAME = "gnabs:nicknames";

export type NicknameMap = Record<string, string>;

export function normalizeNickname(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, MAX_NICKNAME_LENGTH);
}

export function loadNicknames(): NicknameMap {
  if (typeof window === "undefined") return {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(NICKNAMES_STORAGE_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: NicknameMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") {
        const clean = normalizeNickname(v);
        if (clean) out[k.toLowerCase()] = clean;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveNickname(address: string, raw: string): NicknameMap {
  const key = address.toLowerCase();
  const clean = normalizeNickname(raw);
  const next = { ...loadNicknames() };
  if (clean) next[key] = clean;
  else delete next[key];
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(NICKNAMES_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event(EVENT_NAME));
    } catch {
      /* Ignore storage quota / private mode failures */
    }
  }
  return next;
}

export function useWalletNicknames() {
  const [nicknames, setNicknames] = useState<NicknameMap>({});

  useEffect(() => {
    setNicknames(loadNicknames());
    const sync = () => setNicknames(loadNicknames());
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const getNickname = useCallback(
    (address?: string) => (address ? nicknames[address.toLowerCase()] : undefined),
    [nicknames],
  );

  const setNickname = useCallback((address: string, raw: string) => {
    setNicknames(saveNickname(address, raw));
  }, []);

  return { nicknames, getNickname, setNickname };
}
