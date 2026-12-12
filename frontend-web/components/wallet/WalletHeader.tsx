"use client";

import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { PayoutAccountDTO, SellerEarningsSummaryDTO } from "@/lib/api";
import { Amount } from "./Amount";
import { useBanks } from "./useBanks";
import { accountLabel, payoutAccount, type Loadable } from "./walletUtils";

/**
 * The top of the wallet: the page title and one sentence saying where the
 * next payout goes. If the balance didn't load, the line is left out (the
 * balance card shows the error) rather than guessing ₦0.
 */
export function WalletHeader({
  earnings,
  accounts,
  canAddAccount,
  onAddAccount,
}: {
  earnings: Loadable<SellerEarningsSummaryDTO>;
  accounts: Loadable<PayoutAccountDTO[]>;
  canAddAccount: boolean;
  onAddAccount: () => void;
}) {
  return (
    <div>
      <h1 className="font-primary text-3xl font-semibold leading-[1.1] tracking-[-0.035em] sm:text-4xl">Wallet</h1>
      <div className="mt-3" aria-live="polite">
        <NextPayoutLine earnings={earnings} accounts={accounts} canAddAccount={canAddAccount} onAddAccount={onAddAccount} />
      </div>
    </div>
  );
}

function NextPayoutLine({
  earnings,
  accounts,
  canAddAccount,
  onAddAccount,
}: {
  earnings: Loadable<SellerEarningsSummaryDTO>;
  accounts: Loadable<PayoutAccountDTO[]>;
  canAddAccount: boolean;
  onAddAccount: () => void;
}) {
  const { banks } = useBanks();
  if (earnings.state === "loading" || accounts.state === "loading") {
    return (
      <div role="status" aria-busy="true" className="space-y-2">
        <span className="sr-only">Loading your next payout…</span>
        <Skeleton className="h-6 w-72 max-w-full" />
        <Skeleton className="h-4 w-56 max-w-full" />
      </div>
    );
  }
  if (earnings.state === "error") return null;

  const amount = earnings.data.availableBalance ?? 0;
  const list = accounts.state === "ready" ? accounts.data : null;
  const target = list ? payoutAccount(list) : null;
  // The accounts list failed: name no bank rather than claim there is none.
  const where = target ? accountLabel(target, banks) : "your bank account";

  if (list && !target) {
    const waiting = list.some((a) => a.nameMatchStatus === "review");
    return (
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
        <div>
          <p className="text-lg font-semibold text-ink">
            {waiting ? "Your bank account is waiting for a name check." : "Add a bank account so we can pay you."}
          </p>
          <p className="mt-0.5 text-sm text-ink-medium">
            {amount > 0 ? (
              <>
                <Amount value={amount} /> is waiting to be paid.{" "}
                {waiting ? "We'll send it once the account is confirmed." : "We'll send it as soon as you add one."}
              </>
            ) : waiting ? (
              "We'll pay you there once it's confirmed, usually within one working day."
            ) : (
              "Money from each order is sent there when the buyer accepts the item."
            )}
          </p>
        </div>
        {!waiting && (
          <Button leadingIcon={<Plus />} onClick={onAddAccount} disabled={!canAddAccount} className="self-start sm:self-auto">
            Add bank account
          </Button>
        )}
      </div>
    );
  }

  if (amount <= 0) {
    return (
      <div>
        <p className="text-lg font-semibold text-ink">Nothing waiting to be paid.</p>
        <p className="mt-0.5 text-sm text-ink-medium">Money from released orders goes to {where}.</p>
      </div>
    );
  }

  return (
    <div>
      <p className="text-lg font-semibold text-ink">
        Next payout: <Amount value={amount} /> to {where}
      </p>
      <p className="mt-0.5 text-sm text-ink-medium">Sent when the buyer accepts. You don&apos;t need to withdraw.</p>
    </div>
  );
}
