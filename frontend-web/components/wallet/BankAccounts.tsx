"use client";

import { useState, type ReactNode } from "react";
import { AlertCircle, Briefcase, CheckCircle2, Clock, Plus, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { payoutAccountsApi, type BusinessVerificationDTO, type PayoutAccountDTO } from "@/lib/api";
import { lagosDateTimeBare } from "@/lib/lagosTime";
import { cn } from "@/lib/utils";
import { ConfirmAccountDialog } from "./ConfirmAccountDialog";
import { SectionError } from "./SectionError";
import { useBanks } from "./useBanks";
import {
  accountLabel,
  businessPrefix,
  isConfirmed,
  matchLabel,
  nextDefaultAfterRemoving,
  when,
  type Loadable,
  type MatchTone,
} from "./walletUtils";

const TONE: Record<MatchTone, { className: string; icon: ReactNode }> = {
  good: { className: "text-trust-strong", icon: <CheckCircle2 className="size-4" aria-hidden="true" /> },
  wait: { className: "text-state-warning-strong", icon: <Clock className="size-4" aria-hidden="true" /> },
  bad: { className: "text-state-error-strong", icon: <XCircle className="size-4" aria-hidden="true" /> },
};

/** Whether payouts to a (not yet trusted) account must still wait at `now`. */
function holdActive(a: PayoutAccountDTO, now: number): boolean {
  if (a.trustedAt || !a.payoutHoldUntil) return false;
  const until = new Date(a.payoutHoldUntil).getTime();
  return !Number.isNaN(until) && until > now;
}

/**
 * The seller's payout bank accounts: which one is the default, whether each
 * name matched, and Make default / Remove. Only an account whose name is
 * confirmed can be the default. Nothing can change during the payout pause
 * after an account recovery. A new or newly default account waits 24 hours
 * before its first payout, unless the seller confirms it with an emailed code.
 */
export function BankAccounts({
  accounts,
  onRetry,
  onChanged,
  onAdd,
  kycApproved,
  payoutHoldUntil,
  business,
}: {
  accounts: Loadable<PayoutAccountDTO[]>;
  onRetry: () => Promise<void>;
  /** Reloads the list after a change. */
  onChanged: () => Promise<void>;
  onAdd: () => void;
  kycApproved: boolean | null;
  payoutHoldUntil: Date | null;
  business: BusinessVerificationDTO | null;
}) {
  const { banks } = useBanks();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<{ account: PayoutAccountDTO; description: string } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirming, setConfirming] = useState<{ account: PayoutAccountDTO; key: number } | null>(null);
  // When the page loaded: holds last 24 hours, so minutes don't matter.
  const [now] = useState(() => Date.now());

  const locked = Boolean(payoutHoldUntil);
  const list = accounts.state === "ready" ? accounts.data : [];

  const setError = (id: string, message: string | null) =>
    setErrors((current) => {
      const next = { ...current };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });

  async function makeDefault(a: PayoutAccountDTO) {
    setError(a.id, null);
    setBusyId(a.id);
    const res = await payoutAccountsApi.setDefault(a.id);
    if (res.ok) {
      await onChanged();
    } else {
      setError(a.id, res.error || "We couldn't make this your default. Try again.");
    }
    setBusyId(null);
  }

  async function remove(a: PayoutAccountDTO) {
    setError(a.id, null);
    const res = await payoutAccountsApi.remove(a.id);
    if (!res.ok) {
      // Shown inside the dialog, which stays open.
      throw new Error(res.error || "We couldn't remove this account. Try again.");
    }
    await onChanged();
  }

  // Worked out when the dialog opens, so it doesn't change while it closes after the list reloads.
  const askRemove = (a: PayoutAccountDTO) => {
    let description = "Payouts won't be sent to it any more. You can add it again later.";
    if (a.isDefault) {
      const next = nextDefaultAfterRemoving(list, a);
      const others = list.filter((x) => x.id !== a.id);
      description = next
        ? `Payouts will go to ${accountLabel(next)} instead.${
            next.trustedAt ? "" : " It's a new account, so for your safety payouts to it wait 24 hours unless you confirm it."
          }`
        : others.length > 0
          ? "None of your other accounts has a confirmed name yet, so payouts will wait until one is confirmed or you add another account."
          : "It's your only account, so payouts will wait until you add another one.";
    }
    setRemoving({ account: a, description });
    setConfirmOpen(true);
  };

  return (
    <section aria-labelledby="accounts-heading" className="rounded-card border border-ink/15 bg-surface shadow-soft-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/10 p-5">
        <div className="min-w-0">
          <h2 id="accounts-heading" className="font-primary text-lg font-semibold tracking-[-0.02em]">
            Bank accounts
          </h2>
          <p className="mt-0.5 text-sm text-ink-medium">Payouts go to your default account.</p>
        </div>
        <Button
          variant="secondary"
          leadingIcon={<Plus />}
          onClick={onAdd}
          disabled={!kycApproved || locked || accounts.state !== "ready"}
        >
          Add account
        </Button>
      </div>

      <div className="space-y-4 p-5">
        <p className="text-sm text-ink-medium">
          Accounts must be in your verified legal name, or in your business&apos;s name once it&apos;s verified with
          CAC. Others are held for a manual check.
        </p>
        {kycApproved === false && (
          <p className="text-sm text-ink-medium">You can add an account once your identity is verified.</p>
        )}
        {locked && (
          <p className="flex items-start gap-2 text-sm text-state-warning-strong">
            <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              You can&apos;t add, remove or change the default account until {when(payoutHoldUntil?.toISOString())}.
            </span>
          </p>
        )}

        {business && (
          <div className="flex items-start gap-3 rounded-ui border border-ink/10 bg-paper p-4 text-sm">
            <Briefcase className="mt-0.5 size-4 shrink-0 text-ink/70" aria-hidden="true" />
            <div>
              <p>
                <span className="font-semibold text-ink">{business.businessName}</span>{" "}
                <span className="text-ink-medium">
                  {businessPrefix(business.businessType)} {business.registrationNumber}
                </span>
              </p>
              <p
                className={cn(
                  "font-medium",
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
              </p>
            </div>
          </div>
        )}

        {accounts.state === "loading" ? (
          <div role="status" aria-busy="true" className="space-y-3">
            <span className="sr-only">Loading your bank accounts…</span>
            {[0, 1].map((i) => (
              <div key={i} className="space-y-2 rounded-ui border border-ink/10 p-4">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-48" />
              </div>
            ))}
          </div>
        ) : accounts.state === "error" ? (
          <SectionError
            title="We couldn't load your bank accounts."
            description="They're still saved. This is only the page."
            onRetry={onRetry}
          />
        ) : list.length === 0 ? (
          <p className="rounded-ui border border-dashed border-ink/20 p-4 text-sm text-ink-medium">
            No bank accounts yet. Add one so we can pay you.
          </p>
        ) : (
          <ul className="space-y-3">
            {list.map((a) => {
              const match = matchLabel(a);
              const tone = TONE[match.tone];
              const error = errors[a.id];
              const busy = busyId === a.id;
              const held = holdActive(a, now);
              return (
                <li key={a.id} className={cn("rounded-ui border p-4", a.isDefault ? "border-ink/40" : "border-ink/10")}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-ink">{accountLabel(a, banks)}</span>
                    {a.isDefault && (
                      <span className="rounded-full bg-ink px-2.5 py-0.5 text-xs font-semibold text-surface">Default</span>
                    )}
                    {a.accountType === "business" && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-ink/20 px-2.5 py-0.5 text-xs font-medium text-ink-medium">
                        <Briefcase className="size-3" aria-hidden="true" /> Business
                      </span>
                    )}
                  </div>
                  {a.accountName && <p className="mt-1 text-sm text-ink">{a.accountName}</p>}
                  <p className={cn("mt-1 flex items-center gap-1.5 text-sm font-medium", tone.className)}>
                    {tone.icon}
                    <span>{match.label}</span>
                    {a.resolvedBy === "test" && <span className="font-normal text-ink-medium">(test mode)</span>}
                  </p>

                  {held && (
                    <p className="mt-1 flex items-start gap-1.5 text-sm text-state-warning-strong">
                      <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <span>
                        New account: for your safety, payouts to this account start at{" "}
                        {lagosDateTimeBare(a.payoutHoldUntil)} (Lagos time).
                      </span>
                    </p>
                  )}

                  {!locked && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {held && (
                        <Button
                          variant="secondary"
                          leadingIcon={<ShieldCheck />}
                          onClick={() => setConfirming({ account: a, key: Date.now() })}
                          disabled={busyId !== null}
                          aria-label={`Confirm ${accountLabel(a, banks)} with a code from your email`}
                        >
                          Confirm with a code from your email
                        </Button>
                      )}
                      {!a.isDefault && isConfirmed(a) && (
                        <Button variant="secondary" onClick={() => makeDefault(a)} loading={busy} disabled={busyId !== null}>
                          Make default
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        onClick={() => askRemove(a)}
                        disabled={busyId !== null}
                        aria-label={`Remove ${accountLabel(a, banks)}`}
                      >
                        Remove
                      </Button>
                    </div>
                  )}

                  {error && (
                    <p role="alert" className="mt-2 flex items-start gap-1.5 text-sm text-state-error-strong">
                      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <span>{error}</span>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {confirming && (
        <ConfirmAccountDialog
          key={confirming.key}
          open
          onOpenChange={(open) => !open && setConfirming(null)}
          account={confirming.account}
          label={accountLabel(confirming.account, banks)}
          onConfirmed={onChanged}
        />
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={removing ? `Remove ${accountLabel(removing.account, banks)}?` : "Remove this account?"}
        description={removing?.description}
        confirmLabel="Remove account"
        tone={removing?.account.isDefault ? "danger" : "default"}
        onConfirm={() => (removing ? remove(removing.account) : undefined)}
      />
    </section>
  );
}
