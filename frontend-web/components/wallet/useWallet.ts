"use client";

import { useCallback, useEffect, useState } from "react";
import {
  authApi,
  payoutAccountsApi,
  paymentsApi,
  type BusinessVerificationDTO,
  type PayoutAccountDTO,
  type SellerEarningsSummaryDTO,
} from "@/lib/api";
import { usePayoutHistory } from "./usePayoutHistory";
import type { Loadable } from "./walletUtils";

/**
 * Everything the wallet page loads. Each section (balance, bank accounts,
 * payouts) loads and fails on its own, so a failed request shows an error
 * with "Try again" there, never ₦0 or an empty list.
 */
export function useWallet() {
  const [earnings, setEarnings] = useState<Loadable<SellerEarningsSummaryDTO>>({ state: "loading" });
  const [accounts, setAccounts] = useState<Loadable<PayoutAccountDTO[]>>({ state: "loading" });
  // Payout history, a page at a time (loads itself).
  const payouts = usePayoutHistory();
  // null until known (or if the profile didn't load): no identity warning then.
  const [kycApproved, setKycApproved] = useState<boolean | null>(null);
  // Set for 72 hours after a lost-authenticator account recovery.
  const [payoutHoldUntil, setPayoutHoldUntil] = useState<Date | null>(null);
  // The seller's CAC-verified business, for business accounts.
  const [business, setBusiness] = useState<BusinessVerificationDTO | null>(null);
  // The account's email, offered as where to email a statement.
  const [accountEmail, setAccountEmail] = useState<string | null>(null);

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

  const loadProfile = useCallback(async () => {
    const [me, biz] = await Promise.all([authApi.getMe(), payoutAccountsApi.business()]);
    if (me.ok && me.data) {
      setKycApproved(me.data.kycStatus === "approved");
      setAccountEmail(me.data.email || null);
      const hold = me.data.payoutHoldUntil ? new Date(me.data.payoutHoldUntil) : null;
      setPayoutHoldUntil(hold && hold.getTime() > Date.now() ? hold : null);
    }
    if (biz.ok && biz.data) setBusiness(biz.data.business ?? null);
  }, []);

  const loadPayouts = payouts.reload;

  const load = useCallback(async () => {
    await Promise.all([loadProfile(), loadEarnings(), loadAccounts(), loadPayouts()]);
  }, [loadProfile, loadEarnings, loadAccounts, loadPayouts]);

  // The payout history loads itself (and again when its filters change).
  useEffect(() => {
    const t = window.setTimeout(() => void Promise.all([loadProfile(), loadEarnings(), loadAccounts()]), 0);
    return () => window.clearTimeout(t);
  }, [loadProfile, loadEarnings, loadAccounts]);

  // Every held or failed payout, from the history's first page, whatever its filters.
  const needsAction = payouts.needsAction;

  return {
    earnings,
    accounts,
    payouts,
    kycApproved,
    payoutHoldUntil,
    business,
    setBusiness,
    accountEmail,
    needsAction,
    loadEarnings,
    loadAccounts,
    loadPayouts,
    load,
  };
}

export type WalletState = ReturnType<typeof useWallet>;
