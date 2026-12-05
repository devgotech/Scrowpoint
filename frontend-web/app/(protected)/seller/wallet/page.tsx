"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, Plus, ShieldCheck, XCircle } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { BalanceCard } from "@/components/seller/BalanceCard";
import { TransactionHistoryLedger } from "@/components/seller/TransactionHistoryLedger";
import {
  apiFetch,
  authApi,
  payoutAccountsApi,
  paymentsApi,
  type PayoutAccountDTO,
} from "@/lib/api";

/**
 * Screen: Wallet & Payouts (Phase 3 §2)
 * Route: app/(protected)/seller/wallet/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Deep Carbon Ink (#111113)
 * - Sharp 0px architectural cards (border-ink-faint) paired with 999px pill primary CTAs
 */

export interface SellerWalletPageProps {
  onBackToDashboard?: () => void;
  onNavigateHome?: () => void;
}

const NIGERIAN_BANKS = [
  { code: "058", name: "Guaranty Trust Bank (GTBank)" },
  { code: "057", name: "Zenith Bank Plc" },
  { code: "044", name: "Access Bank Plc" },
  { code: "033", name: "United Bank for Africa (UBA)" },
  { code: "011", name: "First Bank of Nigeria" },
  { code: "214", name: "First City Monument Bank (FCMB)" },
  { code: "090267", name: "Kuda Microfinance Bank" },
  { code: "999992", name: "OPay Digital Services" },
  { code: "50515", name: "Moniepoint MFB" },
];

// What each payout-account name check means for the seller.
const MATCH_LABELS: Record<string, { label: string; tone: string; icon: React.ReactNode }> = {
  matched: { label: "Name matches your ID", tone: "text-trust-strong", icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
  approved: { label: "Approved by Scrowpoint", tone: "text-trust-strong", icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
  review: { label: "Name doesn't match — waiting for review", tone: "text-state-warning-strong", icon: <Clock className="h-3.5 w-3.5" /> },
  rejected: { label: "Rejected — use an account in your name", tone: "text-state-error-strong", icon: <XCircle className="h-3.5 w-3.5" /> },
};
const usable = (a: PayoutAccountDTO) => a.nameMatchStatus === "matched" || a.nameMatchStatus === "approved";
const naira = (n: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(n);

export default function SellerWalletPage({
  onBackToDashboard,
}: SellerWalletPageProps) {
  const [accounts, setAccounts] = useState<PayoutAccountDTO[]>([]);
  const [available, setAvailable] = useState(0);
  const [pending, setPending] = useState(0);
  const [kycApproved, setKycApproved] = useState<boolean | null>(null);
  const [twoFactorOn, setTwoFactorOn] = useState(false);
  // Set for 72 hours after a lost-authenticator account recovery.
  const [payoutHoldUntil, setPayoutHoldUntil] = useState<Date | null>(null);

  // Add account
  const [isAddBankModalOpen, setIsAddBankModalOpen] = useState(false);
  const [bankCode, setBankCode] = useState("058");
  const [nubanInput, setNubanInput] = useState("");
  const [isResolvingNuban, setIsResolvingNuban] = useState(false);
  const [preview, setPreview] = useState<{ accountName: string; matches: boolean } | null>(null);
  const [nubanError, setNubanError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Withdraw
  const [isWithdrawModalOpen, setIsWithdrawModalOpen] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawAccountId, setWithdrawAccountId] = useState("");
  const [withdrawCode, setWithdrawCode] = useState("");
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [withdrawResult, setWithdrawResult] = useState<{ amount: number; reference: string } | null>(null);
  const [isWithdrawing, setIsWithdrawing] = useState(false);

  const load = useCallback(async () => {
    const [me, methods, earnings] = await Promise.all([
      authApi.getMe(),
      payoutAccountsApi.list(),
      paymentsApi.getEarningsSummary(),
    ]);
    if (me.ok && me.data) {
      setKycApproved(me.data.kycStatus === "approved");
      setTwoFactorOn(Boolean(me.data.twoFactorEnabled));
      const hold = me.data.payoutHoldUntil ? new Date(me.data.payoutHoldUntil) : null;
      setPayoutHoldUntil(hold && hold.getTime() > Date.now() ? hold : null);
    }
    if (methods.ok && Array.isArray(methods.data)) {
      setAccounts(methods.data.filter((m) => m.type === "bank"));
    }
    if (earnings.ok && earnings.data) {
      setAvailable(earnings.data.availableBalance ?? 0);
      setPending(earnings.data.pendingBalance ?? 0);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  // Preview the bank's account name and whether it matches the verified name.
  // The server checks again when the account is saved.
  const handleResolveNuban = async (accountNum: string, code: string) => {
    setPreview(null);
    setNubanError(null);
    if (accountNum.length !== 10) return;
    setIsResolvingNuban(true);
    const res = await apiFetch<{ accountName: string; kycNameMatch: boolean }>(
      "/api/payments/paystack/resolve-account",
      { method: "POST", body: JSON.stringify({ accountNumber: accountNum, bankCode: code }) }
    );
    setIsResolvingNuban(false);
    if (res.ok && res.data?.accountName) {
      setPreview({ accountName: res.data.accountName, matches: res.data.kycNameMatch });
    } else {
      setNubanError(res.error || "We couldn't find that account. Check the number and bank.");
    }
  };

  const handleSaveNewBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setNubanError(null);
    const res = await payoutAccountsApi.add({ accountNumber: nubanInput, bankCode });
    setIsSaving(false);
    if (!res.ok || !res.data) {
      setNubanError(res.error || "Couldn't save this account.");
      return;
    }
    setIsAddBankModalOpen(false);
    setNubanInput("");
    setPreview(null);
    await load();
  };

  const openWithdraw = () => {
    setWithdrawResult(null);
    setWithdrawError(null);
    setWithdrawCode("");
    setWithdrawAmount(available > 0 ? String(Math.floor(available)) : "");
    setWithdrawAccountId((accounts.find((a) => a.isDefault && usable(a)) ?? accounts.find(usable))?.id ?? "");
    setIsWithdrawModalOpen(true);
  };

  const handleExecuteWithdraw = async () => {
    setIsWithdrawing(true);
    setWithdrawError(null);
    const amount = Number(withdrawAmount);
    const res = await payoutAccountsApi.requestPayout({
      amount,
      paymentMethodId: withdrawAccountId,
      ...(twoFactorOn ? { twoFactorCode: withdrawCode } : {}),
    });
    setIsWithdrawing(false);
    if (!res.ok || !res.data) {
      setWithdrawError(res.error || "The payout didn't go through.");
      return;
    }
    setWithdrawResult({ amount: res.data.amount, reference: res.data.reference });
    await load();
  };

  const usableAccounts = accounts.filter(usable);
  const amountNumber = Number(withdrawAmount);
  const canWithdraw =
    withdrawAccountId !== "" &&
    amountNumber > 0 &&
    amountNumber <= available &&
    (!twoFactorOn || withdrawCode.length >= 6);

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-8">
          {/* Top Bar */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-ink-faint">
            <div>
              <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em] mb-2">
                <Link
                  href="/seller/dashboard"
                  onClick={onBackToDashboard}
                  className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Merchant Desk</span>
                </Link>
                <span aria-hidden="true" className="text-ink/25">
                  /
                </span>
                <span className="font-bold text-ink">
                  Wallet &amp; Payouts
                </span>
              </div>
              <h1 className="font-primary text-3xl sm:text-4xl font-bold tracking-[-0.04em] text-ink uppercase">
                ESCROW SETTLEMENT WALLET<span className="text-accent-orange">.</span>
              </h1>
              <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
                Manage verified NUBAN bank accounts, initiate instant NIBSS NIP
                payouts, and inspect immutable settlement records.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-trust-strong/10 px-3.5 py-1.5 font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
                <ShieldCheck className="h-3.5 w-3.5 text-trust" />
                <span>NIBSS NIP Automated Rails</span>
              </span>
            </div>
          </div>

          {payoutHoldUntil && (
            <div className="border border-state-warning/40 bg-state-warning/15 p-4 flex items-start gap-3 rounded-card">
              <AlertTriangle className="h-5 w-5 text-state-warning-strong shrink-0" />
              <p className="text-sm text-ink/80">
                Your account was recently recovered, so withdrawals and payout account changes are paused until{" "}
                <strong>{payoutHoldUntil.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" })}</strong>.
                This protects your money if someone else got into your account. Turn two-step sign-in back on under
                Settings &gt; Security.
              </p>
            </div>
          )}

          {/* Balance Card */}
          {kycApproved === false && (
            <div className="border border-state-warning/40 bg-state-warning/15 p-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between rounded-card">
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-state-warning-strong shrink-0" />
                <p className="text-sm text-ink/80">
                  Verify your identity before adding a payout account or withdrawing. Payouts only go to
                  bank accounts in your verified legal name.
                </p>
              </div>
              <Link
                href="/verify-identity"
                className="shrink-0 h-9 px-4 inline-flex items-center rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold"
              >
                Verify now
              </Link>
            </div>
          )}

          <BalanceCard
            availableNaira={available}
            lockedInEscrowNaira={pending}
            onWithdrawClick={openWithdraw}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left 6 cols: Bank Accounts */}
            <div className="lg:col-span-6 space-y-6">
              <div className="border border-ink-faint bg-surface p-6 space-y-4 rounded-card">
                <div className="flex items-center justify-between">
                  <h2 className="font-primary text-base font-bold text-ink">Payout bank accounts</h2>
                  <button
                    type="button"
                    disabled={!kycApproved}
                    onClick={() => {
                      setNubanError(null);
                      setPreview(null);
                      setNubanInput("");
                      setIsAddBankModalOpen(true);
                    }}
                    className="h-9 px-4 inline-flex items-center gap-1.5 rounded-full border border-ink/20 hover:border-ink disabled:opacity-40 text-xs font-mono uppercase tracking-wider font-bold"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add account
                  </button>
                </div>
                <p className="text-xs text-ink/65">
                  Accounts must be in your verified legal name. Others are held for a manual check.
                </p>
                {accounts.length === 0 ? (
                  <p className="text-sm text-ink/60 py-4">No payout accounts yet.</p>
                ) : (
                  <ul className="divide-y divide-ink-faint">
                    {accounts.map((a) => {
                      const match = MATCH_LABELS[a.nameMatchStatus ?? ""] ?? MATCH_LABELS.review;
                      return (
                        <li key={a.id} className="py-3 space-y-1">
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-mono text-sm font-bold text-ink">{a.maskedDetails}</span>
                            {a.isDefault && (
                              <span className="font-mono text-caption uppercase tracking-wider text-ink/60">Default</span>
                            )}
                          </div>
                          <div className="text-xs text-ink/75">{a.accountName}</div>
                          <div className={`flex items-center gap-1 text-xs font-semibold ${match.tone}`}>
                            {match.icon}
                            <span>{match.label}</span>
                            {a.resolvedBy === "test" && <span className="text-ink/45 font-normal">(test mode)</span>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>

            {/* Right 6 cols: Transaction History */}
            <div className="lg:col-span-6 space-y-6">
              <TransactionHistoryLedger />
            </div>
          </div>
        </div>
      </main>

      {/* Add Bank & NUBAN Name Enquiry Modal */}
      {isAddBankModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/75 backdrop-blur-xs animate-in fade-in"
        >
          <form
            onSubmit={handleSaveNewBank}
            className="w-full max-w-md border border-ink bg-surface p-6 sm:p-8 space-y-5 rounded-card"
          >
            <div>
              <span className="label block mb-1">
                Paystack NIBSS Name Enquiry
              </span>
              <h3 className="font-primary text-xl font-bold tracking-[-0.03em] text-ink uppercase">
                Link NUBAN Settlement Bank<span className="text-accent-orange">.</span>
              </h3>
              <p className="font-secondary text-xs text-ink/70 mt-1">
                We check the account name with your bank. It should match the
                legal name on your verified ID.
              </p>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="font-mono text-meta uppercase tracking-wider font-bold text-ink">
                  Select Commercial Bank
                </label>
                <select
                  value={bankCode}
                  onChange={(e) => {
                    setBankCode(e.target.value);
                    if (nubanInput.length === 10) {
                      handleResolveNuban(nubanInput, e.target.value);
                    }
                  }}
                  className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3 text-xs font-mono text-ink focus:border-ink focus:outline-none"
                >
                  {NIGERIAN_BANKS.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="font-mono text-meta uppercase tracking-wider font-bold text-ink">
                  10-Digit NUBAN Account Number
                </label>
                <input
                  type="text"
                  maxLength={10}
                  value={nubanInput}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "").slice(0, 10);
                    setNubanInput(digits);
                    if (digits.length === 10) {
                      handleResolveNuban(digits, bankCode);
                    } else {
                      setPreview(null);
                    }
                  }}
                  placeholder="e.g. 0123456789"
                  className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 font-mono text-sm text-ink focus:border-ink focus:outline-none"
                />
              </div>

              {isResolvingNuban && (
                <div className="p-3 bg-surface-muted border border-ink-faint text-xs font-mono text-ink/75 rounded-card">
                  Resolving NUBAN account holder via Paystack NIP...
                </div>
              )}

              {preview && !isResolvingNuban && (
                <div
                  className={`p-3.5 border flex items-start justify-between gap-3 text-xs font-mono rounded-card ${
                    preview.matches
                      ? "bg-trust-strong/10 border-trust-strong/25"
                      : "bg-state-warning/15 border-state-warning/40"
                  }`}
                >
                  <div>
                    <span
                      className={`block text-caption uppercase tracking-wider font-bold ${
                        preview.matches ? "text-trust-strong" : "text-state-warning-strong"
                      }`}
                    >
                      {preview.matches ? "Matches your verified name" : "Doesn't match your verified name"}
                    </span>
                    <span className="font-bold text-ink mt-0.5 block">{preview.accountName}</span>
                    {!preview.matches && (
                      <span className="block mt-1 font-secondary text-ink/70">
                        You can still save it, but payouts to it wait for a manual check.
                      </span>
                    )}
                  </div>
                  {preview.matches ? (
                    <CheckCircle2 className="h-4 w-4 text-trust-strong shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-state-warning-strong shrink-0" />
                  )}
                </div>
              )}
              {nubanError && (
                <p className="text-xs font-mono text-state-error-strong">{nubanError}</p>
              )}
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setIsAddBankModalOpen(false);
                  setNubanError(null);
                }}
                className="flex-1 h-11 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors rounded-ui"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!preview || isResolvingNuban || isSaving}
                className="btn-primary flex-1 h-11 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-40 text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors"
              >
                {isSaving ? "Saving..." : "Save Account"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Withdraw Modal */}
      {isWithdrawModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/75 backdrop-blur-xs animate-in fade-in"
        >
          <div className="w-full max-w-md border border-ink bg-surface p-6 sm:p-8 space-y-5 rounded-card">
            {withdrawResult ? (
              <div className="text-center py-4 space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-trust-strong/10 border border-trust-strong/25 text-trust-strong">
                  <CheckCircle2 className="h-6 w-6 text-trust-strong" />
                </div>
                <h3 className="font-primary text-xl font-bold tracking-[-0.03em] text-ink">
                  {naira(withdrawResult.amount)} payout requested
                </h3>
                <p className="font-secondary text-xs text-ink/70">
                  Reference <span className="font-mono font-bold text-ink">{withdrawResult.reference}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setIsWithdrawModalOpen(false)}
                  className="h-10 px-6 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold"
                >
                  Done
                </button>
              </div>
            ) : (
              <>
                <div>
                  <span className="label block mb-1">Withdraw to your bank</span>
                  <h3 className="font-primary text-xl font-bold tracking-[-0.03em] text-ink">
                    Available: {naira(available)}
                  </h3>
                </div>
                {usableAccounts.length === 0 ? (
                  <p className="text-sm text-ink/75">
                    {kycApproved === false
                      ? "Verify your identity first."
                      : "Add a payout account in your verified name first. Accounts waiting for review can't receive payouts yet."}
                  </p>
                ) : (
                  <div className="space-y-3">
                    <label className="block space-y-1">
                      <span className="font-mono text-meta uppercase tracking-wider font-bold text-ink">Amount (₦)</span>
                      <input
                        inputMode="numeric"
                        value={withdrawAmount}
                        onChange={(e) => setWithdrawAmount(e.target.value.replace(/[^\d]/g, ""))}
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 font-mono text-sm text-ink focus:border-ink focus:outline-none"
                      />
                      {amountNumber > available && (
                        <span className="text-xs text-state-error-strong">That&apos;s more than your available balance.</span>
                      )}
                    </label>
                    <label className="block space-y-1">
                      <span className="font-mono text-meta uppercase tracking-wider font-bold text-ink">To account</span>
                      <select
                        value={withdrawAccountId}
                        onChange={(e) => setWithdrawAccountId(e.target.value)}
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3 text-xs font-mono text-ink focus:border-ink focus:outline-none"
                      >
                        {usableAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.maskedDetails} — {a.accountName}
                          </option>
                        ))}
                      </select>
                    </label>
                    {twoFactorOn && (
                      <label className="block space-y-1">
                        <span className="font-mono text-meta uppercase tracking-wider font-bold text-ink">Authenticator code</span>
                        <input
                          value={withdrawCode}
                          onChange={(e) => setWithdrawCode(e.target.value.toUpperCase().slice(0, 9))}
                          autoComplete="one-time-code"
                          placeholder="000000"
                          className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 font-mono text-sm tracking-[0.25em] text-ink focus:border-ink focus:outline-none"
                        />
                      </label>
                    )}
                  </div>
                )}
                {withdrawError && (
                  <p role="alert" className="text-sm text-state-error-strong">
                    {withdrawError}
                  </p>
                )}
                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsWithdrawModalOpen(false)}
                    className="flex-1 h-11 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors rounded-ui"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!canWithdraw || isWithdrawing}
                    onClick={() => void handleExecuteWithdraw()}
                    className="btn-primary flex-1 h-11 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-40 text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors"
                  >
                    {isWithdrawing ? "Sending..." : "Withdraw"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Strategy 3: Compact Utility Bar for Dashboards */}
      <DashboardUtilityBar />
    </div>
  );
}
