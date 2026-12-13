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
import {
  canRetryStream,
  MAX_STREAM_FAILURES,
  notificationStreamUrl,
  pollIntervalMs,
  POLL_EVERY_MS,
} from "@/lib/notificationStream";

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
/** Background refresh while the tab is visible (and no stream is open). */
export { POLL_EVERY_MS };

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
  // True while the live stream is open (ready received, no error since).
  const [streamOpen, setStreamOpen] = useState(false);
  // Bumped when a pushed notification raises the unread count, for the live region.
  const [announced, setAnnounced] = useState(0);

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
    setAnnounced(0);
  }

  const account = useRef({ userId, sells });
  // Bumped when the account changes, so a late answer for the old one is dropped.
  const generation = useRef(0);
  const inFlight = useRef<number | null>(null);
  const queued = useRef(false);
  const lastFetchedAt = useRef(0);
  // Set by a pushed event; the next fetch that starts takes it.
  const pushPending = useRef(false);
  const lastUnread = useRef<number | null>(null);
  const stream = useRef<EventSource | null>(null);
  const streamFailures = useRef(0);
  const streamGaveUpAt = useRef<number | null>(null);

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
        const pushed = pushPending.current;
        pushPending.current = false;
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
        const notes_ = (notes.ok && notes.data) || [];
        setNotifications(notes_);
        const unread = notes_.filter((n) => !n.isRead).length;
        // Only a pushed event announces, and never the first load.
        if (pushed && notes.ok && lastUnread.current !== null && unread > lastUnread.current) {
          setAnnounced((n) => n + 1);
        }
        if (notes.ok) lastUnread.current = unread;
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

  const closeStream = useCallback(() => {
    stream.current?.close();
    stream.current = null;
    setStreamOpen(false);
  }, []);

  /** Opens the one stream for this tab (closing any earlier one first). */
  const openStream = useCallback(() => {
    if (typeof EventSource === "undefined" || !account.current.userId) return;
    closeStream();
    streamGaveUpAt.current = null;
    streamFailures.current = 0;
    const es = new EventSource(notificationStreamUrl(), { withCredentials: true });
    stream.current = es;
    // After an error, or a restart after giving up, something may have changed
    // while disconnected, so the next "ready" refetches once.
    let catchUp = false;
    es.addEventListener("ready", () => {
      if (stream.current !== es) return;
      streamFailures.current = 0;
      setStreamOpen(true);
      if (catchUp) {
        catchUp = false;
        void fetchNow();
      }
    });
    es.addEventListener("notification", () => {
      if (stream.current !== es) return;
      pushPending.current = true;
      void fetchNow();
    });
    es.onerror = () => {
      if (stream.current !== es) return;
      setStreamOpen(false);
      catchUp = true;
      streamFailures.current += 1;
      // The browser retries by itself while readyState is CONNECTING. It can't
      // show the status code (401 signed out, 429 too many streams), so after
      // repeated errors with no "ready" (or when it has stopped retrying) give
      // up and leave the work to the poll until a later retry.
      if (es.readyState === EventSource.CLOSED || streamFailures.current >= MAX_STREAM_FAILURES) {
        es.close();
        stream.current = null;
        streamGaveUpAt.current = Date.now();
      }
    };
  }, [closeStream, fetchNow]);

  /** Tries the stream again after a give-up, once enough time has passed. */
  const retryStreamIfDue = useCallback(() => {
    if (!account.current.userId || stream.current) return;
    if (canRetryStream(streamGaveUpAt.current, Date.now())) {
      openStream();
      void fetchNow();
    }
  }, [openStream, fetchNow]);

  // First fetch, and a fresh start whenever the account (or its ability to
  // sell) changes.
  useEffect(() => {
    account.current = { userId, sells };
    generation.current += 1;
    queued.current = false;
    lastFetchedAt.current = 0;
    lastUnread.current = null;
    pushPending.current = false;
    if (userId) void fetchNow();
  }, [userId, sells, fetchNow]);

  // One live stream per signed-in account: closed on sign-out, on an account
  // change and on unmount (StrictMode's extra run closes before it reopens).
  useEffect(() => {
    if (!userId) return;
    openStream();
    return () => {
      closeStream();
      streamGaveUpAt.current = null;
    };
  }, [userId, openStream, closeStream]);

  useEffect(() => {
    const onFocus = () => {
      retryStreamIfDue();
      refreshIfStale();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    // Every minute normally; every 5 minutes while the stream is open.
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      retryStreamIfDue();
      refresh();
    }, pollIntervalMs(streamOpen));
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(ACTIVITY_CHANGED, refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(ACTIVITY_CHANGED, refresh);
    };
  }, [refresh, refreshIfStale, retryStreamIfDue, streamOpen]);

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
      <div role="status" aria-live="polite" className="sr-only">
        <span key={announced}>{announced > 0 ? "New notification" : ""}</span>
      </div>
    </AccountActivityContext.Provider>
  );
}
