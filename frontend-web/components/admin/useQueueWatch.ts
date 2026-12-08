"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi, type AdminQueueStateDTO, type QueueStateDTO } from "@/lib/api";

/**
 * Watches the staff queues so the admin dashboard updates without a reload,
 * while costing the server as little as possible:
 *
 * - It asks only "did anything change?" (GET /api/admin/queue-state). When
 *   nothing did, the server answers an empty 304. Lists are reloaded only for
 *   a queue that really changed, and only when the admin asks (see `accept`).
 * - It checks every 15 s, slowing to 30 s and then 60 s while nothing
 *   changes, and backing off further after errors. A little random delay
 *   keeps several open dashboards from checking at the same moment.
 * - It stops while the tab is hidden and checks at once when the admin comes
 *   back to it.
 * - It stops for good when the session no longer allows it (401/403).
 */

const FAST_MS = 15_000;
const MEDIUM_MS = 30_000;
const SLOW_MS = 60_000;
const MAX_ERROR_MS = 120_000;
const JITTER_MS = 2_000;
/** A focus or tab switch rechecks at once, unless a check just ran. */
const MIN_GAP_MS = 5_000;

export interface QueueChange {
  /** Items in the queue when the admin last loaded it. */
  before: number;
  /** Items in it now. */
  now: number;
}

export type QueueChanges = Record<string, QueueChange>;

function diff(
  baseline: AdminQueueStateDTO["queues"],
  latest: AdminQueueStateDTO["queues"]
): QueueChanges {
  const out: QueueChanges = {};
  for (const [name, state] of Object.entries(latest)) {
    const seen: QueueStateDTO | undefined = baseline[name];
    if (!state || !seen || seen.stamp === state.stamp) continue;
    out[name] = { before: seen.count, now: state.count };
  }
  return out;
}

export interface QueueWatchOptions {
  /**
   * Queues that update without asking (a count, not a list): when one
   * changes it is marked seen at once and `onQuietChange` gets its name.
   */
  quiet?: string[];
  onQuietChange?: (names: string[]) => void;
}

export function useQueueWatch(enabled: boolean, options: QueueWatchOptions = {}) {
  const [changes, setChanges] = useState<QueueChanges>({});
  const [paused, setPaused] = useState(false);

  // What the lists on screen reflect, and the newest state from the server.
  const baseline = useRef<AdminQueueStateDTO["queues"] | null>(null);
  const latest = useRef<AdminQueueStateDTO | null>(null);
  const quiet = useRef(options);
  useEffect(() => {
    quiet.current = options;
  });

  const publish = useCallback(() => {
    if (!baseline.current || !latest.current) return;
    setChanges(diff(baseline.current, latest.current.queues));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let timer: number | null = null;
    let stopped = false;
    let running = false;
    let quietChecks = 0;
    let errors = 0;
    let lastCheck = 0;

    const check = async () => {
      if (stopped || running) return;
      running = true;
      lastCheck = Date.now();
      const res = await adminApi.queueState(latest.current?.version);
      running = false;
      if (stopped) return;

      if (res.status === 401 || res.status === 403) {
        stopped = true;
        setPaused(true);
        return;
      }
      if (res.status === 304) {
        errors = 0;
        quietChecks += 1;
        return;
      }
      if (!res.ok || !res.data) {
        errors += 1;
        return;
      }
      errors = 0;
      quietChecks = 0;
      latest.current = res.data;
      // The first answer describes the lists the page just loaded.
      if (!baseline.current) baseline.current = { ...res.data.queues };

      const { quiet: quietNames = [], onQuietChange } = quiet.current;
      const quietChanged = Object.keys(diff(baseline.current, res.data.queues)).filter((n) =>
        quietNames.includes(n)
      );
      for (const name of quietChanged) {
        const state = res.data.queues[name];
        if (state) baseline.current[name] = state;
      }
      if (quietChanged.length > 0) onQuietChange?.(quietChanged);
      publish();
    };

    const nextDelay = () => {
      let delay: number;
      if (errors > 0) {
        delay = Math.min(MAX_ERROR_MS, MEDIUM_MS * 2 ** (errors - 1));
      } else if (quietChecks < 4) {
        delay = FAST_MS;
      } else if (quietChecks < 8) {
        delay = MEDIUM_MS;
      } else {
        delay = SLOW_MS;
      }
      return delay + Math.random() * JITTER_MS;
    };

    // One timer at a time: each run checks (if the tab is visible), then
    // sets the next one.
    const run = async () => {
      if (document.visibilityState === "visible") await check();
      if (stopped) return;
      timer = window.setTimeout(run, nextDelay());
    };
    const restart = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(run, 0);
    };

    const wake = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastCheck < MIN_GAP_MS) return;
      quietChecks = 0;
      restart();
    };

    restart();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, [enabled, publish]);

  /**
   * Marks queues as shown (all changed ones when `names` is omitted) and
   * returns their names, so the page reloads just those lists.
   */
  const accept = useCallback(
    (names?: string[]) => {
      if (!baseline.current || !latest.current) return [];
      const pending = Object.keys(diff(baseline.current, latest.current.queues));
      const taking = names ? pending.filter((n) => names.includes(n)) : pending;
      for (const name of taking) {
        const state = latest.current.queues[name];
        if (state) baseline.current[name] = state;
      }
      publish();
      return taking;
    },
    [publish]
  );

  /**
   * After the admin changes a queue themselves (approves a check, say), take
   * its new state as seen, so their own action doesn't show as "new".
   * Other queues keep their pending changes.
   */
  const resync = useCallback(
    async (names: string[]) => {
      const res = await adminApi.queueState();
      if (!res.ok || !res.data) return;
      latest.current = res.data;
      if (!baseline.current) baseline.current = { ...res.data.queues };
      for (const name of names) {
        const state = res.data.queues[name];
        if (state) baseline.current[name] = state;
      }
      publish();
    },
    [publish]
  );

  return { changes, paused, accept, resync };
}
