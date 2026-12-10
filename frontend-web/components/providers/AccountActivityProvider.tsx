"use client";

import { createContext, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { normalizeRole, useAuth, type UserRole } from "@/components/providers/AuthContext";
import {
  activityApi,
  OPEN_ESCROW_STATES,
  type ActivityNotificationDTO,
  type EscrowTradeDTO,
} from "@/lib/api";

export interface EscrowTrade extends EscrowTradeDTO {
  side: "buying" | "selling";
}

export interface AccountActivity {
  /** False until the first fetch finishes (or when signed out). */
  loaded: boolean;
  /** True when the last fetch couldn't load the trades (as buyer or seller). */
  tradesFailed: boolean;
  trades: EscrowTrade[];
  openTrades: EscrowTrade[];
  notifications: ActivityNotificationDTO[];
  unreadCount: number;
  refresh: () => void;
}

/** Fired after notifications are marked read, so every badge updates at once. */
export const ACTIVITY_CHANGED = "sp:activity-changed";

/** Tells the account activity to fetch again (e.g. after marking read). */
export function announceActivityChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ACTIVITY_CHANGED));
}

/** Navigation and focus only refetch when the data is older than this. */
export const STALE_AFTER_MS = 30_000;
/** Background refresh while the tab is visible. */
export const POLL_EVERY_MS = 60_000;

/** True when the data is old enough that navigation or focus should refetch it. */
export function isStale(lastFetchedAt: number, now: number): boolean {
  return now - lastFetchedAt >= STALE_AFTER_MS;
}

/**
 * Roles that can be the seller on an order. The backend doesn't check the role
 * when publishing a listing (only KYC and suspension), so a buyer-role account
 * can sell. Staff accounts have no selling screens, so they skip the request.
 */
export function canBeSeller(role: UserRole): boolean {
  return role === "buyer" || role === "seller";
}

const EMPTY: Omit<AccountActivity, "refresh"> = {
  loaded: false,
  tradesFailed: false,
  trades: [],
  openTrades: [],
  notifications: [],
  unreadCount: 0,
};

const NOOP = () => {};

/** What the hook returns outside the provider: the signed-out empty value. */
export const SIGNED_OUT_ACTIVITY: AccountActivity = { ...EMPTY, refresh: NOOP };

export const AccountActivityContext = createContext<AccountActivity | null>(null);

/**
 * Runs onNavigate when the page changes. It is its own component so that
 * usePathname() sits inside a Suspense boundary instead of at the top of the
 * tree, where it would stop pages from being prerendered.
 */
function RefetchOnNavigation({ onNavigate }: { onNavigate: () => void }) {
  const pathname = usePathname();
  // Child effects run before the provider's own, so the first run (on mount)
  // would start a fetch just before the account effect starts its own. Skip it:
  // only a pathname change after mount counts as navigation.
  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    onNavigate();
  }, [pathname, onNavigate]);
  return null;
}

/**
 * One shared copy of the signed-in user's escrow trades and notifications.
 * Signed out, everything is empty. Only one fetch runs at a time; a request
 * made meanwhile runs once after it. Navigation and focus refetch only when the
 * data is stale; announceActivityChanged() and refresh() always refetch.
 */
export function AccountActivityProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  const userId = isAuthenticated ? user?.id ?? null : null;
  const sells = user ? canBeSeller(normalizeRole(user.role)) : false;

  const [trades, setTrades] = useState<EscrowTrade[]>([]);
  const [notifications, setNotifications] = useState<ActivityNotificationDTO[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [tradesFailed, setTradesFailed] = useState(false);

  // When the account changes (sign out, or another account signs in on this
  // browser), drop the last account's trades at once instead of showing them
  // until the new fetch finishes.
  const [shownFor, setShownFor] = useState(userId);
  if (shownFor !== userId) {
    setShownFor(userId);
    setTrades([]);
    setNotifications([]);
    setLoaded(false);
    setTradesFailed(false);
  }

  const account = useRef({ userId, sells });
  // Bumped when the account changes, so a late answer for the old one is dropped.
  const generation = useRef(0);
  const inFlight = useRef<number | null>(null);
  const queued = useRef(false);
  const lastFetchedAt = useRef(0);

  const fetchNow = useCallback(async () => {
    const gen = generation.current;
    if (!account.current.userId) return;
    if (inFlight.current === gen) {
      // One fetch at a time: run once more after this one finishes.
      queued.current = true;
      return;
    }
    inFlight.current = gen;
    try {
      do {
        queued.current = false;
        const { sells: canSell } = account.current;
        const [buying, selling, notes] = await Promise.all([
          activityApi.trades("buyer"),
          // Accounts that can't sell have no seller orders: an empty success.
          canSell ? activityApi.trades("seller") : Promise.resolve(null),
          activityApi.notifications(),
        ]);
        if (gen !== generation.current) return;
        const seen = new Set<string>();
        const merged: EscrowTrade[] = [];
        for (const [res, side] of [
          [buying, "buying"],
          [selling, "selling"],
        ] as const) {
          for (const t of (res?.ok && res.data?.items) || []) {
            if (seen.has(t.id)) continue;
            seen.add(t.id);
            merged.push({ ...t, side });
          }
        }
        merged.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
        setTrades(merged);
        setTradesFailed(!buying.ok || (selling !== null && !selling.ok));
        setNotifications((notes.ok && notes.data) || []);
        setLoaded(true);
        lastFetchedAt.current = Date.now();
      } while (queued.current && gen === generation.current);
    } finally {
      if (inFlight.current === gen) inFlight.current = null;
    }
  }, []);

  /** Navigation, focus and visibility: only when the data is stale. */
  const refreshIfStale = useCallback(() => {
    if (!account.current.userId) return;
    if (inFlight.current === generation.current) return;
    if (isStale(lastFetchedAt.current, Date.now())) void fetchNow();
  }, [fetchNow]);

  const refresh = useCallback(() => {
    void fetchNow();
  }, [fetchNow]);

  // First fetch, and a fresh start whenever the account (or its ability to
  // sell) changes.
  useEffect(() => {
    account.current = { userId, sells };
    generation.current += 1;
    queued.current = false;
    lastFetchedAt.current = 0;
    if (userId) void fetchNow();
  }, [userId, sells, fetchNow]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshIfStale();
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, POLL_EVERY_MS);
    window.addEventListener("focus", refreshIfStale);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(ACTIVITY_CHANGED, refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshIfStale);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(ACTIVITY_CHANGED, refresh);
    };
  }, [refresh, refreshIfStale]);

  const value = useMemo<AccountActivity>(() => {
    if (!userId) return { ...EMPTY, refresh };
    return {
      loaded,
      tradesFailed,
      trades,
      openTrades: trades.filter((t) => OPEN_ESCROW_STATES.includes(t.escrowState)),
      notifications,
      unreadCount: notifications.filter((n) => !n.isRead).length,
      refresh,
    };
  }, [userId, loaded, tradesFailed, trades, notifications, refresh]);

  return (
    <AccountActivityContext.Provider value={value}>
      <Suspense fallback={null}>
        <RefetchOnNavigation onNavigate={refreshIfStale} />
      </Suspense>
      {children}
    </AccountActivityContext.Provider>
  );
}
