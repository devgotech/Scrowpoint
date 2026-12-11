"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  adminApi,
  type AdminMetricsDTO,
  type AdminMetricsRange,
  type AdminSummaryDTO,
  type AuditEntryDTO,
  type EmailStatsDTO,
} from "@/lib/api";

const REFRESH_MS = 60_000;
const RANGE_KEY = "sp.admin.range";
const RANGES: AdminMetricsRange[] = ["today", "30d", "90d"];

/** One section of the overview: its data, whether a load is running, and whether the last one failed. */
export interface Section<T> {
  /** The newest data for what's being asked for; null until it arrives. */
  data: T | null;
  /** Older data for a different range, kept on screen (dimmed) while the new range loads. */
  stale: T | null;
  loading: boolean;
  /** The load failed and there's nothing right to show. */
  failed: boolean;
  /** When `data` arrived. */
  loadedAt: number | null;
  reload: () => Promise<void>;
}

type Result<T> = { ok: boolean; data: T | null };

/**
 * Loads one section and keeps what it last showed. `key` names what is being
 * asked for (the range); data for another key is handed back as `stale`.
 */
function useSection<T>(key: string, load: () => Promise<Result<T>>): Section<T> {
  const [state, setState] = useState<{ key: string; data: T | null; loadedAt: number | null; loading: boolean; failed: boolean }>({
    key,
    data: null,
    loadedAt: null,
    loading: true,
    failed: false,
  });
  // Only the newest request may write its answer.
  const request = useRef(0);

  const reload = useCallback(async () => {
    const id = ++request.current;
    setState((s) => ({ ...s, loading: true }));
    const res = await load();
    if (id !== request.current) return;
    setState((s) =>
      res.ok && res.data
        ? { key, data: res.data, loadedAt: Date.now(), loading: false, failed: false }
        : { ...s, loading: false, failed: true }
    );
  }, [key, load]);

  const current = state.key === key;
  return {
    data: current ? state.data : null,
    stale: current ? null : state.data,
    loading: state.loading,
    // A failed background refresh keeps the figures already on screen.
    failed: state.failed && !(current && state.data),
    loadedAt: current ? state.loadedAt : null,
    reload,
  };
}

function storedRange(): AdminMetricsRange {
  try {
    const saved = window.localStorage.getItem(RANGE_KEY) as AdminMetricsRange | null;
    if (saved && RANGES.includes(saved)) return saved;
  } catch {
    // Storage can be blocked; the default is fine.
  }
  return "30d";
}

const loadSummary = () => adminApi.getSummary();
const loadEmails = () => adminApi.getEmailStats(7);
const loadAudit = async (): Promise<Result<AuditEntryDTO[]>> => {
  const res = await adminApi.listAudit({ limit: 8 });
  return { ok: res.ok, data: res.ok && res.data ? res.data.entries : null };
};

/**
 * Everything the overview shows. Each section loads and fails on its own.
 * All of it reloads every minute while the tab is visible and when the
 * window gets focus (the same rhythm as the menu's counts); the metrics also
 * reload when the range changes. The range is remembered on this device.
 */
export function useAdminOverview(enabled: boolean) {
  const [range, setRangeState] = useState<AdminMetricsRange>("30d");
  // False until the remembered range has been read, so the first request
  // asks for the right one.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setRangeState(storedRange());
      setReady(true);
    }, 0);
    return () => window.clearTimeout(t);
  }, []);

  const setRange = useCallback((next: AdminMetricsRange) => {
    setRangeState(next);
    try {
      window.localStorage.setItem(RANGE_KEY, next);
    } catch {
      // Not remembered; nothing else changes.
    }
  }, []);

  const loadMetrics = useCallback(() => adminApi.getMetrics(range), [range]);
  const metrics = useSection<AdminMetricsDTO>(range, loadMetrics);
  const summary = useSection<AdminSummaryDTO>("summary", loadSummary);
  const emails = useSection<EmailStatsDTO>("emails", loadEmails);
  const audit = useSection<AuditEntryDTO[]>("audit", loadAudit);

  const reloadMetrics = metrics.reload;
  const reloadSummary = summary.reload;
  const reloadEmails = emails.reload;
  const reloadAudit = audit.reload;

  // The range changed (or was just read): load its metrics.
  useEffect(() => {
    if (!enabled || !ready) return;
    const t = window.setTimeout(() => void reloadMetrics(), 0);
    return () => window.clearTimeout(t);
  }, [enabled, ready, reloadMetrics]);

  // Latest metrics loader, for the timer below (which must not restart on a range change).
  const metricsLoader = useRef(reloadMetrics);
  useEffect(() => {
    metricsLoader.current = reloadMetrics;
  }, [reloadMetrics]);

  useEffect(() => {
    if (!enabled) return;
    let timer: number | null = null;
    let last = 0;
    const loadRest = () => {
      void reloadSummary();
      void reloadEmails();
      void reloadAudit();
    };
    // Focus and "visible" often fire together; load once.
    const refresh = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 5_000) return;
      last = Date.now();
      void metricsLoader.current();
      loadRest();
    };
    const start = () => {
      if (timer === null) timer = window.setInterval(refresh, REFRESH_MS);
    };
    const stop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refresh();
        start();
      } else {
        stop();
      }
    };

    // The metrics' first load belongs to the range effect above.
    const first = window.setTimeout(() => {
      last = Date.now();
      loadRest();
    }, 0);
    if (document.visibilityState === "visible") start();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(first);
      stop();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, reloadSummary, reloadEmails, reloadAudit]);

  return { range, setRange, metrics, summary, emails, audit };
}

/** The current time, updated every `everyMs`, for "2 min ago" labels. Null until mounted. */
export function useNow(everyMs = 30_000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, everyMs);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [everyMs]);
  return now;
}
