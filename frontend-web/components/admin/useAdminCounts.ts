"use client";

import { useCallback, useEffect, useState } from "react";
import { adminApi, adminIdentityApi, adminSupportApi } from "@/lib/api";

/** How many items wait in each staff queue. A count that failed to load is left out. */
export interface AdminCounts {
  disputes?: number;
  identity?: number;
  payouts?: number;
  support?: number;
  reports?: number;
  couriers?: number;
}

const REFRESH_MS = 60_000;

/**
 * Counts for the staff nav badges (admins only): open disputes, everything
 * on the identity desk (ID checks, account recoveries, business verifications
 * and payout accounts waiting for a person), open reports (all from the summary), payouts
 * and refunds that need attention, support tickets waiting on us, and open
 * courier problems. Reloads every minute while the tab is visible, and when
 * the window gets focus.
 */
export function useAdminCounts(enabled: boolean): AdminCounts {
  const [counts, setCounts] = useState<AdminCounts>({});

  const load = useCallback(async () => {
    const [summary, money, support, kyc, couriers, recoveries, businesses, payoutAccounts] = await Promise.all([
      adminApi.getSummary(),
      adminApi.listMoney(),
      adminSupportApi.list("open"),
      // The review queue itself: the summary's pendingKycCount also counts
      // checks still in progress with Smile ID, which need nobody yet.
      adminApi.listPendingKYC(),
      // Left out (not 0) while courier delivery is switched off or not set up.
      adminApi.listCouriers().catch(() => null),
      // The rest of the identity desk, so a business or payout account waiting
      // for review shows on the Identity badge too, not only ID checks.
      adminIdentityApi.recoveryRequests().catch(() => null),
      adminIdentityApi.businessReviews().catch(() => null),
      adminIdentityApi.payoutReviews().catch(() => null),
    ]);
    const identityQueues = [kyc, recoveries, businesses, payoutAccounts].filter(
      (res) => res?.ok && Array.isArray(res.data)
    );
    const identity = identityQueues.length
      ? identityQueues.reduce((sum, res) => sum + ((res?.data as unknown[]).length ?? 0), 0)
      : undefined;
    setCounts({
      disputes: summary.ok && summary.data ? summary.data.openDisputesCount : undefined,
      identity,
      reports: summary.ok && summary.data ? summary.data.activeReportsCount : undefined,
      payouts: money.ok && money.data ? money.data.counts.needsAttention : undefined,
      support: support.ok && support.data ? (support.data.tickets?.length ?? 0) : undefined,
      couriers: couriers?.ok && couriers.data?.enabled ? (couriers.data.items?.length ?? 0) : undefined,
    });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let timer: number | null = null;
    let last = 0;
    // Focus and "visible" often fire together; load once.
    const reload = () => {
      if (Date.now() - last < 5_000) return;
      last = Date.now();
      void load();
    };
    const refresh = () => {
      if (document.visibilityState === "visible") reload();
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
        reload();
        start();
      } else {
        stop();
      }
    };

    const first = window.setTimeout(reload, 0);
    if (document.visibilityState === "visible") start();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(first);
      stop();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, load]);

  return enabled ? counts : {};
}
