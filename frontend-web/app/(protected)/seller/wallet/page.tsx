"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Briefcase, CheckCircle2, Clock, Plus, ShieldCheck, User, XCircle } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { DashboardUtilityBar } from "@/components/footers";
import { BalanceCard } from "@/components/seller/BalanceCard";
import {
  authApi,
  payoutAccountsApi,
  paymentsApi,
  type BusinessType,
  type BusinessVerificationDTO,
  type PayoutAccountDTO,
  type PayoutAccountType,
  type PayoutDTO,
} from "@/lib/api";
import { cn } from "@/lib/utils";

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

// CAC business types, in the words on a CAC certificate.
const BUSINESS_TYPES: { value: BusinessType; label: string; prefix: string }[] = [
  { value: "bn", label: "Business name (BN)", prefix: "BN" },
  { value: "co", label: "Limited company (RC)", prefix: "RC" },
  { value: "it", label: "Incorporated trustees (IT)", prefix: "IT" },
];
const businessPrefix = (type: BusinessType) => BUSINESS_TYPES.find((t) => t.value === type)?.prefix ?? "";

// What each payout-account name check means for the seller.
const MATCH_LABELS: Record<string, { label: string; tone: string; icon: React.ReactNode }> = {
  matched: { label: "Name matches your ID", tone: "text-trust-strong", icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
  approved: { label: "Approved by Scrowpoint", tone: "text-trust-strong", icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
  review: { label: "Name doesn't match — waiting for review", tone: "text-state-warning-strong", icon: <Clock className="h-3.5 w-3.5" /> },
  rejected: { label: "Rejected — use an account in your name", tone: "text-state-error-strong", icon: <XCircle className="h-3.5 w-3.5" /> },
};
const naira = (n: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(n);

// What each payout status means for the seller.
const PAYOUT_LABELS: Record<PayoutDTO["status"], { label: string; tone: string }> = {
  completed: { label: "Paid", tone: "text-trust-strong bg-trust/15 border-trust/30" },
  processing: { label: "Sending", tone: "text-ink/75 bg-surface-muted border-ink-faint" },
  pending: { label: "Sending soon", tone: "text-ink/75 bg-surface-muted border-ink-faint" },
  held: { label: "Waiting on you", tone: "text-state-warning-strong bg-state-warning/15 border-state-warning/40" },
  failed: { label: "Didn't go through", tone: "text-state-error-strong bg-state-error/10 border-state-error/30" },
};
const shortOrder = (id?: string) => (id ? `#${id.slice(0, 8).toUpperCase()}` : "");
const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }) : "";

export default function SellerWalletPage({
  onBackToDashboard,
}: SellerWalletPageProps) {
  const [accounts, setAccounts] = useState<PayoutAccountDTO[]>([]);
  const [payouts, setPayouts] = useState<PayoutDTO[] | null>(null);
  const [owed, setOwed] = useState(0);
  const [pending, setPending] = useState(0);
  const [paidOut, setPaidOut] = useState(0);
  const [kycApproved, setKycApproved] = useState<boolean | null>(null);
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
  const [accountType, setAccountType] = useState<PayoutAccountType>("personal");

  // The seller's CAC-verified business, for business accounts.
  const [business, setBusiness] = useState<BusinessVerificationDTO | null>(null);
  const [bizType, setBizType] = useState<BusinessType>("bn");
  const [bizNumber, setBizNumber] = useState("");
  const [bizName, setBizName] = useState("");
  const [bizError, setBizError] = useState<string | null>(null);
  const [bizChecking, setBizChecking] = useState(false);

  const load = useCallback(async () => {
    const [me, methods, earnings, history, biz] = await Promise.all([
      authApi.getMe(),
      payoutAccountsApi.list(),
      paymentsApi.getEarningsSummary(),
      paymentsApi.listPayouts(),
      payoutAccountsApi.business(),
    ]);
    if (biz.ok && biz.data) setBusiness(biz.data.business ?? null);
    if (me.ok && me.data) {
      setKycApproved(me.data.kycStatus === "approved");
      const hold = me.data.payoutHoldUntil ? new Date(me.data.payoutHoldUntil) : null;
      setPayoutHoldUntil(hold && hold.getTime() > Date.now() ? hold : null);
    }
    if (methods.ok && Array.isArray(methods.data)) {
      setAccounts(methods.data.filter((m) => m.type === "bank"));
    }
    if (earnings.ok && earnings.data) {
      setOwed(earnings.data.availableBalance ?? 0);
      setPending(earnings.data.pendingBalance ?? 0);
      setPaidOut(earnings.data.totalPaidOut ?? 0);
    }
    setPayouts(history.ok && Array.isArray(history.data) ? history.data : []);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  // Preview the bank's account name and whether it matches the verified name.
  // The server checks again when the account is saved.
  const handleResolveNuban = async (accountNum: string, code: string, type: PayoutAccountType = accountType) => {
    setPreview(null);
    setNubanError(null);
    if (accountNum.length !== 10) return;
    setIsResolvingNuban(true);
    const res = await payoutAccountsApi.resolve({ accountNumber: accountNum, bankCode: code, accountType: type });
    setIsResolvingNuban(false);
    if (res.ok && res.data?.accountName) {
      setPreview({
        accountName: res.data.accountName,
        matches: type === "business" ? res.data.businessNameMatch : res.data.kycNameMatch,
      });
    } else {
      setNubanError(res.error || "We couldn't find that account. Check the number and bank.");
    }
  };

  const handleSaveNewBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setNubanError(null);
    const res = await payoutAccountsApi.add({ accountNumber: nubanInput, bankCode, accountType });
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

  // Check the seller's business with CAC (or send it for review).
  const handleVerifyBusiness = async () => {
    setBizError(null);
    setBizChecking(true);
    const res = await payoutAccountsApi.verifyBusiness({
      businessType: bizType,
      registrationNumber: bizNumber,
      businessName: bizName,
    });
    setBizChecking(false);
    if (!res.ok || !res.data?.business) {
      setBizError(res.error || "We couldn't check this business. Please try again.");
      return;
    }
    setBusiness(res.data.business);
  };

  const chooseAccountType = (type: PayoutAccountType) => {
    setAccountType(type);
    setNubanError(null);
    setPreview(null);
    if (nubanInput.length === 10 && (type === "personal" || business?.status === "verified")) {
      void handleResolveNuban(nubanInput, bankCode, type);
    }
  };

  // A business account needs a verified business before the bank details.
  const businessReady = accountType === "personal" || business?.status === "verified";

  const needsAction = (payouts ?? []).filter((p) => p.status === "held" || p.status === "failed");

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
                When an order is released, we send its money straight to your
                default bank account. You don&apos;t need to withdraw.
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
                Your account was recently recovered, so payouts and payout account changes are paused until{" "}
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
                  Verify your identity so we can pay you. Payouts only go to bank accounts in your
                  verified legal name, and sales wait until you&apos;re verified.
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

          {needsAction.length > 0 && (
            <div className="border border-state-warning/40 bg-state-warning/15 p-4 flex items-start gap-3 rounded-card">
              <AlertTriangle className="h-5 w-5 text-state-warning-strong shrink-0" />
              <div className="text-sm text-ink/80 space-y-1">
                <p className="font-semibold text-ink">
                  {needsAction.length === 1
                    ? "One payout needs your attention."
                    : `${needsAction.length} payouts need your attention.`}
                </p>
                <p>{needsAction[0].failureReason || "Check your payout bank account below."}</p>
              </div>
            </div>
          )}

          <BalanceCard owedNaira={owed} lockedInEscrowNaira={pending} paidOutNaira={paidOut} />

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
                      setAccountType("personal");
                      setBizError(null);
                      setIsAddBankModalOpen(true);
                    }}
                    className="h-9 px-4 inline-flex items-center gap-1.5 rounded-full border border-ink/20 hover:border-ink disabled:opacity-40 text-xs font-mono uppercase tracking-wider font-bold"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add account
                  </button>
                </div>
                <p className="text-xs text-ink/65">
                  Accounts must be in your verified legal name, or in the name of your business once
                  it&apos;s verified with CAC. Others are held for a manual check. Payouts go to your
                  default account.
                </p>
                {business && (
                  <div className="flex items-start gap-2 text-xs text-ink/75 border border-ink-faint bg-surface-muted rounded-card p-3">
                    <Briefcase className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <div>
                      <span className="font-semibold text-ink">{business.businessName}</span>{" "}
                      <span className="font-mono text-ink/60">
                        {businessPrefix(business.businessType)} {business.registrationNumber}
                      </span>
                      <div
                        className={cn(
                          "font-semibold",
                          business.status === "verified" && "text-trust-strong",
                          business.status === "review" && "text-state-warning-strong",
                          business.status === "rejected" && "text-state-error-strong"
                        )}
                      >
                        {business.status === "verified"
                          ? "Business verified"
                          : business.status === "review"
                            ? "Business waiting for review"
                            : "Business not confirmed. Check the details and try again."}
                      </div>
                    </div>
                  </div>
                )}
                {accounts.length === 0 ? (
                  <p className="text-sm text-ink/60 py-4">No payout accounts yet.</p>
                ) : (
                  <ul className="divide-y divide-ink-faint">
                    {accounts.map((a) => {
                      const status = a.nameMatchStatus ?? "";
                      const match =
                        a.accountType === "business" && status === "matched"
                          ? { ...MATCH_LABELS.matched, label: "Name matches your business" }
                          : a.accountType === "business" && status === "review"
                            ? { ...MATCH_LABELS.review, label: "Name doesn't match your business — waiting for review" }
                            : (MATCH_LABELS[status] ?? MATCH_LABELS.review);
                      return (
                        <li key={a.id} className="py-3 space-y-1">
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-mono text-sm font-bold text-ink">{a.maskedDetails}</span>
                            <span className="flex items-center gap-2">
                              {a.accountType === "business" && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-ink/15 px-2 py-0.5 font-mono text-caption uppercase tracking-wider text-ink/70">
                                  <Briefcase className="h-3 w-3" /> Business
                                </span>
                              )}
                              {a.isDefault && (
                                <span className="font-mono text-caption uppercase tracking-wider text-ink/60">Default</span>
                              )}
                            </span>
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

            {/* Right 6 cols: payouts, one per released order */}
            <div className="lg:col-span-6 space-y-6">
              <div className="border border-ink-faint bg-surface rounded-card overflow-hidden">
                <div className="p-5 border-b border-ink-faint">
                  <h2 className="font-primary text-base font-bold text-ink">Payouts</h2>
                  <p className="text-xs text-ink/65">One for each released order, newest first.</p>
                </div>
                {payouts === null ? (
                  <p className="p-5 text-sm text-ink/60">Loading…</p>
                ) : payouts.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 p-5 text-center">
                    <StateFigure kind="no-payouts" className="max-w-xs" />
                    <p className="max-w-xs text-sm text-ink/60">
                      No payouts yet. When a buyer accepts an item, its money is sent here automatically.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-ink-faint">
                    {payouts.map((p) => {
                      const label = PAYOUT_LABELS[p.status] ?? PAYOUT_LABELS.processing;
                      return (
                        <li key={p.id} className="p-4 space-y-1.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="font-primary text-sm font-bold text-ink">
                                {p.orderId ? (
                                  <Link href={`/escrow/${p.orderId}`} className="hover:text-accent-orange">
                                    Order {shortOrder(p.orderId)}
                                  </Link>
                                ) : p.kind === "return_cost" ? (
                                  "Return delivery refund"
                                ) : (
                                  "Payout"
                                )}
                              </div>
                              <div className="font-mono text-caption text-ink/60 mt-0.5">
                                {[p.account, when(p.paidAt ?? p.createdAt), p.status === "held" ? "" : p.reference]
                                  .filter(Boolean)
                                  .join(" • ")}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono text-sm font-bold text-ink">{naira(p.amount)}</div>
                              <span
                                className={`mt-1 inline-block border px-2 py-0.5 rounded-full font-mono text-caption uppercase tracking-wider font-bold ${label.tone}`}
                              >
                                {label.label}
                              </span>
                            </div>
                          </div>
                          {p.deductions && p.deductions.length > 0 && (
                            <p className="text-xs text-ink/75">
                              {naira(p.deductions.reduce((sum, d) => sum + d.amount, 0))} of{" "}
                              {naira(p.gross ?? p.amount)} kept for a buyer&apos;s return delivery cost.
                            </p>
                          )}
                          {(p.status === "held" || p.status === "failed") && p.failureReason && (
                            <p className="text-xs text-ink/75">{p.failureReason}</p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Add Bank & NUBAN Name Enquiry Modal */}
      {isAddBankModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 bg-ink/75 backdrop-blur-xs animate-in fade-in"
        >
          <form
            onSubmit={handleSaveNewBank}
            className="my-auto w-full max-w-md border border-ink bg-surface p-6 sm:p-8 space-y-5 rounded-card"
          >
            <div>
              <span className="label block mb-1">
                Paystack NIBSS Name Enquiry
              </span>
              <h3 className="font-primary text-xl font-bold tracking-[-0.03em] text-ink uppercase">
                Link NUBAN Settlement Bank<span className="text-accent-orange">.</span>
              </h3>
              <p className="font-secondary text-xs text-ink/70 mt-1">
                {accountType === "business"
                  ? "We check the account name with your bank. It should match your business's name as registered with CAC."
                  : "We check the account name with your bank. It should match the legal name on your verified ID."}
              </p>
            </div>

            <div role="radiogroup" aria-label="Account type" className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: "personal", label: "Personal", hint: "In your own name", icon: <User className="h-4 w-4" /> },
                  { value: "business", label: "Business", hint: "In your business's name", icon: <Briefcase className="h-4 w-4" /> },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={accountType === opt.value}
                  aria-label={`${opt.label} account: ${opt.hint.toLowerCase()}`}
                  onClick={() => chooseAccountType(opt.value)}
                  className={cn(
                    "flex items-start gap-2 rounded-ui border p-3 text-left transition-colors",
                    accountType === opt.value ? "border-ink bg-surface-muted" : "border-ink/15 hover:border-ink/40"
                  )}
                >
                  <span className="mt-0.5 text-ink">{opt.icon}</span>
                  <span>
                    <span className="block font-mono text-meta uppercase tracking-wider font-bold text-ink">{opt.label}</span>
                    <span className="block text-caption text-ink/60">{opt.hint}</span>
                  </span>
                </button>
              ))}
            </div>

            {accountType === "business" && business?.status === "verified" && (
              <div className="flex items-start gap-2 p-3 border border-trust-strong/25 bg-trust-strong/10 rounded-card text-xs">
                <CheckCircle2 className="h-4 w-4 text-trust-strong shrink-0" />
                <div>
                  <span className="block font-bold text-ink">{business.businessName}</span>
                  <span className="font-mono text-ink/65">
                    {businessPrefix(business.businessType)} {business.registrationNumber} · verified with CAC
                  </span>
                </div>
              </div>
            )}

            {accountType === "business" && business?.status === "review" && (
              <div className="flex items-start gap-2 p-3 border border-state-warning/40 bg-state-warning/15 rounded-card text-xs text-ink/80">
                <Clock className="h-4 w-4 text-state-warning-strong shrink-0" />
                <p>
                  We&apos;re checking <strong>{business.businessName}</strong> ({businessPrefix(business.businessType)}{" "}
                  {business.registrationNumber}) with CAC. You can add its bank account once it&apos;s confirmed,
                  usually within one working day.
                </p>
              </div>
            )}

            {accountType === "business" && (!business || business.status === "rejected") && (
              <div className="space-y-4 border border-ink-faint rounded-card p-4">
                <div>
                  <span className="block font-mono text-meta uppercase tracking-wider font-bold text-ink">
                    Verify your business
                  </span>
                  <p className="text-xs text-ink/70 mt-1">
                    One time. We look the business up with the Corporate Affairs Commission (CAC); you need to be
                    listed as its owner, a director or a trustee.
                  </p>
                  {business?.status === "rejected" && (
                    <p className="text-xs text-state-error-strong mt-1">
                      We couldn&apos;t confirm {business.businessName}. Check the details and try again.
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="biz-type" className="font-mono text-meta uppercase tracking-wider font-bold text-ink">
                    Business type
                  </label>
                  <select
                    id="biz-type"
                    value={bizType}
                    onChange={(e) => setBizType(e.target.value as BusinessType)}
                    className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3 text-xs font-mono text-ink focus:border-ink focus:outline-none"
                  >
                    {BUSINESS_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="biz-number" className="font-mono text-meta uppercase tracking-wider font-bold text-ink">
                    CAC registration number
                  </label>
                  <input
                    id="biz-number"
                    type="text"
                    value={bizNumber}
                    maxLength={16}
                    onChange={(e) => setBizNumber(e.target.value.toUpperCase())}
                    placeholder={`e.g. ${businessPrefix(bizType)} 1234567`}
                    className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 font-mono text-sm text-ink focus:border-ink focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="biz-name" className="font-mono text-meta uppercase tracking-wider font-bold text-ink">
                    Registered business name
                  </label>
                  <input
                    id="biz-name"
                    type="text"
                    value={bizName}
                    maxLength={160}
                    onChange={(e) => setBizName(e.target.value)}
                    placeholder="As on your CAC certificate"
                    className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-sm text-ink focus:border-ink focus:outline-none"
                  />
                </div>
                {bizError && <p className="text-xs font-mono text-state-error-strong">{bizError}</p>}
                <button
                  type="button"
                  onClick={handleVerifyBusiness}
                  disabled={bizChecking || bizNumber.trim().length < 2 || bizName.trim().length < 3}
                  className="w-full h-11 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-40 text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors"
                >
                  {bizChecking ? "Checking with CAC…" : "Check with CAC"}
                </button>
              </div>
            )}

            {businessReady && (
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
                        {accountType === "business"
                          ? preview.matches
                            ? "Matches your verified business"
                            : "Doesn't match your verified business"
                          : preview.matches
                            ? "Matches your verified name"
                            : "Doesn't match your verified name"}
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
            )}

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
                disabled={!businessReady || !preview || isResolvingNuban || isSaving}
                className="btn-primary flex-1 h-11 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-40 text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors"
              >
                {isSaving ? "Saving..." : "Save Account"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Strategy 3: Compact Utility Bar for Dashboards */}
      <DashboardUtilityBar />
    </div>
  );
}
