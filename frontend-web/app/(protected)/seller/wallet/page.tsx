"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { useWallet } from "@/components/wallet/useWallet";
import { WalletHeader } from "@/components/wallet/WalletHeader";
import { WarningStrip } from "@/components/wallet/WarningStrip";
import { WalletBalance } from "@/components/wallet/WalletBalance";
import { PayoutsList } from "@/components/wallet/PayoutsList";
import { BankAccounts } from "@/components/wallet/BankAccounts";
import { AddBankDialog } from "@/components/wallet/AddBankDialog";
import { StatementDialog } from "@/components/wallet/StatementDialog";

/**
 * Wallet: where the next payout goes, the seller's money in three amounts,
 * their payouts and their bank accounts. Payouts are automatic, so there is
 * nothing to withdraw. Each section loads and fails on its own; the state
 * lives in useWallet and each part is its own component (components/wallet).
 * The eye button on "Your money" hides every amount on the page (<Amount>);
 * "Get a statement" downloads or emails the payouts for a period.
 */

export interface SellerWalletPageProps {
  onBackToDashboard?: () => void;
  onNavigateHome?: () => void;
}

export default function SellerWalletPage({ onBackToDashboard }: SellerWalletPageProps) {
  const wallet = useWallet();
  const [addOpen, setAddOpen] = useState(false);
  // A new key each time the dialog opens, so it starts from the first step.
  const [addKey, setAddKey] = useState(0);
  const [statementOpen, setStatementOpen] = useState(false);
  const [statementKey, setStatementKey] = useState(0);

  const canAddAccount = wallet.kycApproved === true && !wallet.payoutHoldUntil && wallet.accounts.state === "ready";
  const openAdd = () => {
    setAddKey((k) => k + 1);
    setAddOpen(true);
  };
  // "Add bank account" in an email, a notification or the escrow room links
  // here with ?add=bank: open the form once we know an account can be added.
  useEffect(() => {
    if (!canAddAccount) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("add") !== "bank") return;
    const timer = window.setTimeout(() => {
      url.searchParams.delete("add");
      window.history.replaceState(window.history.state, "", url);
      setAddOpen(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [canAddAccount]);
  const openStatement = () => {
    setStatementKey((k) => k + 1);
    setStatementOpen(true);
  };

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />

      <main className="w-full flex-1 pb-10 lg:pb-20">
        <div className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-8 sm:pt-10">
          <div>
            <Link
              href="/seller/dashboard"
              onClick={onBackToDashboard}
              className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-ui px-2 text-sm text-ink-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Selling
            </Link>
            <WalletHeader
              earnings={wallet.earnings}
              accounts={wallet.accounts}
              canAddAccount={canAddAccount}
              onAddAccount={openAdd}
            />
          </div>

          <WarningStrip
            payoutHoldUntil={wallet.payoutHoldUntil}
            kycApproved={wallet.kycApproved}
            needsAction={wallet.needsAction}
            onAddAccount={canAddAccount ? openAdd : undefined}
          />

          <WalletBalance earnings={wallet.earnings} onRetry={wallet.loadEarnings} />

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
            {/* Phones: bank accounts first, then payouts. Desktop: payouts left, accounts right. */}
            <div className="lg:col-start-2 lg:row-start-1">
              <BankAccounts
                accounts={wallet.accounts}
                onRetry={wallet.loadAccounts}
                onChanged={wallet.loadAccounts}
                onAdd={openAdd}
                kycApproved={wallet.kycApproved}
                payoutHoldUntil={wallet.payoutHoldUntil}
                business={wallet.business}
              />
            </div>
            <div className="lg:col-start-1 lg:row-start-1">
              <PayoutsList
                payouts={wallet.payouts}
                onGetStatement={openStatement}
                courierCharges={wallet.earnings.state === "ready" ? wallet.earnings.data.pendingCourierCharges : undefined}
              />
            </div>
          </div>
        </div>
      </main>

      <AddBankDialog
        key={addKey}
        open={addOpen}
        onOpenChange={setAddOpen}
        business={wallet.business}
        onBusinessChange={wallet.setBusiness}
        onSaved={wallet.loadAccounts}
      />

      <StatementDialog
        key={`statement-${statementKey}`}
        open={statementOpen}
        onOpenChange={setStatementOpen}
        accountEmail={wallet.accountEmail}
      />

      <DashboardUtilityBar />
    </div>
  );
}
