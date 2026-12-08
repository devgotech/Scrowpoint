"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/providers/AuthContext";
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
const ACTIVITY_CHANGED = "sp:activity-changed";

/** Tells every useAccountActivity to fetch again (e.g. after marking read). */
export function announceActivityChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ACTIVITY_CHANGED));
}

/**
 * The signed-in user's escrow trades (as buyer and seller) and notifications.
 * Signed out, everything is empty, so badges never show for guests. Refreshes
 * on navigation, when the window regains focus, and on announceActivityChanged().
 */
export function useAccountActivity(): AccountActivity {
  const { isAuthenticated, user } = useAuth();
  const pathname = usePathname();
  const [trades, setTrades] = useState<EscrowTrade[]>([]);
  const [notifications, setNotifications] = useState<ActivityNotificationDTO[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [tradesFailed, setTradesFailed] = useState(false);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const userId = isAuthenticated ? user?.id ?? null : null;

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

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      const [buying, selling, notes] = await Promise.all([
        activityApi.trades("buyer"),
        activityApi.trades("seller"),
        activityApi.notifications(),
      ]);
      if (cancelled) return;
      const seen = new Set<string>();
      const merged: EscrowTrade[] = [];
      for (const [res, side] of [
        [buying, "buying"],
        [selling, "selling"],
      ] as const) {
        for (const t of (res.ok && res.data?.items) || []) {
          if (seen.has(t.id)) continue;
          seen.add(t.id);
          merged.push({ ...t, side });
        }
      }
      merged.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      setTrades(merged);
      setTradesFailed(!buying.ok || !selling.ok);
      setNotifications((notes.ok && notes.data) || []);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, pathname, tick]);

  // Also every minute while the page is open, so a new message or update
  // shows on the bell without moving around.
  useEffect(() => {
    window.addEventListener("focus", refresh);
    window.addEventListener(ACTIVITY_CHANGED, refresh);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 60_000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(ACTIVITY_CHANGED, refresh);
      window.clearInterval(timer);
    };
  }, [refresh]);

  if (!userId) {
    return { loaded: false, tradesFailed: false, trades: [], openTrades: [], notifications: [], unreadCount: 0, refresh };
  }
  const openTrades = trades.filter((t) => OPEN_ESCROW_STATES.includes(t.escrowState));
  return {
    loaded,
    tradesFailed,
    trades,
    openTrades,
    notifications,
    unreadCount: notifications.filter((n) => !n.isRead).length,
    refresh,
  };
}
