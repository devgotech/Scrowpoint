"use client";

import { useCallback, useEffect, useState } from "react";
import {
  authApi,
  payoutAccountsApi,
  paymentsApi,
  type BusinessVerificationDTO,
  type PayoutAccountDTO,
  type PayoutDTO,
  type SellerEarningsSummaryDTO,
} from "@/lib/api";
import type { Loadable } from "./walletUtils";

/**
 * Everything the wallet page loads. Each section (balance, bank accounts,
 * payouts) loads and fails on its own, so a failed request shows an error
 * with "Try again" there, never ₦0 or an empty list.
 */
export function useWallet() {
  const [earnings, setEarnings] = useState<Loadable<SellerEarningsSummaryDTO>>({ state: "loading" });
  const [accounts, setAccounts] = useState<Loadable<PayoutAccountDTO[]>>({ state: "loading" });
  const [payouts, setPayouts] = useState<Loadable<PayoutDTO[]>>({ state: "loading" });
  // null until known (or if the profile didn't load): no identity warning then.
  const [kycApproved, setKycApproved] = useState<boolean | null>(null);
  // Set for 72 hours after a lost-authenticator account recovery.
  const [payoutHoldUntil, setPayoutHoldUntil] = useState<Date | null>(null);
  // The seller's CAC-verified business, for business accounts.
  const [business, setBusiness] = useState<BusinessVerificationDTO | null>(null);

  const loadEarnings = useCallback(async () => {
    const res = await paymentsApi.getEarningsSummary();
    setEarnings(res.ok && res.data ? { state: "ready", data: res.data } : { state: "error" });
  }, []);

  const loadAccounts = useCallback(async () => {
    const res = await payoutAccountsApi.list();
    setAccounts(
      res.ok && Array.isArray(res.data)
        ? { state: "ready", data: res.data.filter((m) => m.type === "bank") }
        : // A user with no saved methods can get null back; that is an empty list, not a failure.
          res.ok && res.data === null
          ? { state: "ready", data: [] }
          : { state: "error" }
    );
  }, []);

  const loadPayouts = useCallback(async () => {
    const res = await paymentsApi.listPayouts();
    setPayouts(
      res.ok && Array.isArray(res.data)
        ? { state: "ready", data: res.data }
        : res.ok && res.data === null
          ? { state: "ready", data: [] }
          : { state: "error" }
    );
  }, []);

  const loadProfile = useCallback(async () => {
    const [me, biz] = await Promise.all([authApi.getMe(), payoutAccountsApi.business()]);
    if (me.ok && me.data) {
      setKycApproved(me.data.kycStatus === "approved");
      const hold = me.data.payoutHoldUntil ? new Date(me.data.payoutHoldUntil) : null;
      setPayoutHoldUntil(hold && hold.getTime() > Date.now() ? hold : null);
    }
    if (biz.ok && biz.data) setBusiness(biz.data.business ?? null);
  }, []);

  const load = useCallback(async () => {
    await Promise.all([loadProfile(), loadEarnings(), loadAccounts(), loadPayouts()]);
  }, [loadProfile, loadEarnings, loadAccounts, loadPayouts]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  const needsAction =
    payouts.state === "ready" ? payouts.data.filter((p) => p.status === "held" || p.status === "failed") : [];

  return {
    earnings,
    accounts,
    payouts,
    kycApproved,
    payoutHoldUntil,
    business,
    setBusiness,
    needsAction,
    loadEarnings,
    loadAccounts,
    loadPayouts,
    load,
  };
}

export type WalletState = ReturnType<typeof useWallet>;
