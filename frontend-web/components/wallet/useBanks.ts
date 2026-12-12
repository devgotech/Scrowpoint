"use client";

import { useEffect, useState } from "react";
import { payoutAccountsApi, type BankDTO } from "@/lib/api";
import { NIGERIAN_BANKS } from "./walletUtils";

/** A bank in the picker. `short` is only known for the built-in banks. */
export type Bank = { code: string; name: string; short?: string };

// One list per page load: the first caller fetches it, everyone else shares it.
let cached: Bank[] | null = null;
let pending: Promise<Bank[] | null> | null = null;
// After a failed load, wait this long before asking again (the endpoint may not exist yet).
const RETRY_AFTER_MS = 60_000;
let failedAt = 0;

/** Keeps entries with a code and a name, once per code. Null if nothing usable is left. */
function clean(raw: unknown): Bank[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const banks: Bank[] = [];
  for (const entry of raw as Partial<BankDTO>[]) {
    const code = typeof entry?.code === "string" ? entry.code.trim() : "";
    const name = typeof entry?.name === "string" ? entry.name.trim() : "";
    if (!code || !name || seen.has(code)) continue;
    seen.add(code);
    const builtIn = NIGERIAN_BANKS.find((b) => b.code === code);
    banks.push({ code, name, short: builtIn?.short });
  }
  if (!banks.length) return null;
  // Keep every built-in bank the server list lacks (by code), so a bank picked
  // before the list arrived, or saved earlier, never drops out of it.
  for (const b of NIGERIAN_BANKS) if (!seen.has(b.code)) banks.push(b);
  return banks;
}

function load(): Promise<Bank[] | null> {
  if (Date.now() - failedAt < RETRY_AFTER_MS) return Promise.resolve(null);
  pending ??= payoutAccountsApi
    .banks()
    .then((res) => (res.ok ? clean(res.data?.banks) : null))
    .catch(() => null)
    .then((banks) => {
      if (banks) cached = banks;
      else {
        failedAt = Date.now();
        pending = null;
      }
      return banks;
    });
  return pending;
}

/** The full list if it has loaded this session, otherwise null. */
export function cachedBanks(): Bank[] | null {
  return cached;
}

/**
 * Every bank a seller can be paid into. Starts with the built-in 13 so the
 * form never waits, and swaps in the full list from GET /api/banks when it
 * arrives. If that call fails or comes back empty, the built-in 13 stay and
 * it asks again after a minute.
 */
export function useBanks(): { banks: Bank[]; full: boolean } {
  const [banks, setBanks] = useState<Bank[] | null>(cached);

  useEffect(() => {
    if (cached) return;
    let live = true;
    void load().then((list) => {
      if (live && list) setBanks(list);
    });
    return () => {
      live = false;
    };
  }, []);

  return banks ? { banks, full: true } : { banks: NIGERIAN_BANKS, full: false };
}
