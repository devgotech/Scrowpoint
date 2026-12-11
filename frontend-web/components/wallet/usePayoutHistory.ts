"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { paymentsApi, type PayoutDTO, type PayoutMonthDTO, type PayoutStatusFilter } from "@/lib/api";
import type { Loadable } from "./walletUtils";

const PAGE_SIZE = 20;
const SEARCH_DELAY_MS = 300;

export interface PayoutHistory {
  /** Loaded so far, newest first (pinned payouts included; the list skips them). */
  items: PayoutDTO[];
  /** Month totals by "2026-12", over every payout matching the filters. */
  months: Record<string, PayoutMonthDTO>;
  nextCursor?: string;
}

/**
 * The seller's payout history, a page at a time, with a status filter and a
 * search. Held and failed payouts ("needs you") come with the first page,
 * whatever the filters, and stay pinned. Changing a filter starts again from
 * the first page; only the newest request's answer is kept.
 */
export function usePayoutHistory() {
  const [history, setHistory] = useState<Loadable<PayoutHistory>>({ state: "loading" });
  const [needsAction, setNeedsAction] = useState<PayoutDTO[]>([]);
  const [status, setStatusState] = useState<PayoutStatusFilter>("all");
  const [search, setSearchState] = useState("");
  // The search actually asked for: `search` after the typing pause.
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [more, setMore] = useState<"idle" | "loading" | "error">("idle");
  // Set once the seller is known to have any payout, so the filters stay put.
  const [hasAny, setHasAny] = useState(false);
  const request = useRef(0);

  const loadFirst = useCallback(async (nextStatus: PayoutStatusFilter, nextQuery: string) => {
    const id = ++request.current;
    setRefreshing(true);
    setMore("idle");
    const res = await paymentsApi.listPayoutsPage({ limit: PAGE_SIZE, status: nextStatus, q: nextQuery });
    if (id !== request.current) return;
    setRefreshing(false);
    if (!res.ok || !res.data) {
      setHistory({ state: "error" });
      return;
    }
    const page = res.data;
    const pinned = page.needsAction ?? [];
    setNeedsAction(pinned);
    const items = page.payouts ?? [];
    if (items.length > 0 || pinned.length > 0) setHasAny(true);
    else if (nextStatus === "all" && !nextQuery.trim()) setHasAny(false);
    setHistory({
      state: "ready",
      data: { items, months: monthsByKey(page.months), nextCursor: page.nextCursor || undefined },
    });
  }, []);

  /** Reloads from the first page with the current filters. */
  const reload = useCallback(() => loadFirst(status, query), [loadFirst, status, query]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadFirst(status, query), 0);
    return () => window.clearTimeout(t);
  }, [loadFirst, status, query]);

  // Search after a short pause in typing.
  useEffect(() => {
    if (search === query) return;
    const t = window.setTimeout(() => setQuery(search), SEARCH_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [search, query]);

  const setStatus = useCallback((next: PayoutStatusFilter) => setStatusState(next), []);
  const setSearch = useCallback((next: string) => setSearchState(next), []);

  /**
   * Appends the next page. Pinned payouts are skipped in the list, so if a
   * whole page is pinned ones it keeps going (a few pages at most) rather
   * than showing nothing new.
   */
  const loadMore = useCallback(async () => {
    if (history.state !== "ready" || !history.data.nextCursor) return;
    const id = request.current;
    const pinned = new Set(needsAction.map((p) => p.id));
    let cursor: string | undefined = history.data.nextCursor;
    const added: PayoutDTO[] = [];
    let months: Record<string, PayoutMonthDTO> = {};
    setMore("loading");
    for (let i = 0; i < 5 && cursor; i++) {
      const res = await paymentsApi.listPayoutsPage({ limit: PAGE_SIZE, cursor, status, q: query });
      if (id !== request.current) return;
      if (!res.ok || !res.data) {
        setMore("error");
        return;
      }
      added.push(...(res.data.payouts ?? []));
      months = { ...months, ...monthsByKey(res.data.months) };
      cursor = res.data.nextCursor || undefined;
      if (added.some((p) => !pinned.has(p.id))) break;
    }
    setHistory((prev) =>
      prev.state === "ready"
        ? {
            state: "ready",
            data: { items: [...prev.data.items, ...added], months: { ...prev.data.months, ...months }, nextCursor: cursor },
          }
        : prev
    );
    setMore("idle");
  }, [history, needsAction, status, query]);

  return {
    history,
    needsAction,
    status,
    setStatus,
    search,
    setSearch,
    query,
    refreshing,
    more,
    hasAny,
    reload,
    loadMore,
  };
}

export type PayoutHistoryState = ReturnType<typeof usePayoutHistory>;

function monthsByKey(months: PayoutMonthDTO[] | undefined): Record<string, PayoutMonthDTO> {
  const out: Record<string, PayoutMonthDTO> = {};
  for (const m of months ?? []) out[m.month] = m;
  return out;
}
