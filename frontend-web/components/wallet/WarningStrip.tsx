"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import type { PayoutDTO } from "@/lib/api";
import { useVerifyIdentityHref } from "@/lib/verifyLink";
import { when } from "./walletUtils";

interface Warning {
  key: string;
  /** Shown when this is the most urgent warning. */
  lead: ReactNode;
  /** One line, shown when a more urgent warning leads. */
  short: ReactNode;
  action?: { href: string; label: string } | { onClick: () => void; label: string };
}

/**
 * One warning strip for everything that stops or delays a payout, most
 * urgent first: the pause after an account recovery, an identity that
 * isn't verified, then payouts that are held or failed. The first leads
 * in full; the others follow as one line each.
 */
export function WarningStrip({
  payoutHoldUntil,
  kycApproved,
  needsAction,
  onAddAccount,
}: {
  payoutHoldUntil: Date | null;
  kycApproved: boolean | null;
  needsAction: PayoutDTO[];
  /** Opens the add-bank dialog; undefined when an account can't be added now. */
  onAddAccount?: () => void;
}) {
  const verifyHref = useVerifyIdentityHref();
  const warnings: Warning[] = [];

  if (payoutHoldUntil) {
    const until = when(payoutHoldUntil.toISOString());
    warnings.push({
      key: "hold",
      lead: (
        <>
          <p className="font-semibold text-ink">Payouts and bank account changes are paused until {until}.</p>
          <p className="mt-1">
            Your account was recently recovered. This protects your money if someone else got into your account.
            Turn two-step sign-in back on in{" "}
            <Link href="/settings/profile#security" className="font-medium text-ink underline underline-offset-4">
              Settings, Sign-in &amp; security
            </Link>
            .
          </p>
        </>
      ),
      short: <>Payouts and bank account changes are paused until {until}, after your account recovery.</>,
    });
  }

  if (kycApproved === false) {
    warnings.push({
      key: "kyc",
      lead: (
        <>
          <p className="font-semibold text-ink">Verify your identity so we can pay you.</p>
          <p className="mt-1">
            Payouts only go to bank accounts in your verified legal name or your verified business&apos;s name, and sales wait until you&apos;re verified.
          </p>
        </>
      ),
      short: (
        <>
          Verify your identity so we can pay you.{" "}
          <Link href={verifyHref} className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4">
            Verify now
          </Link>
        </>
      ),
      action: { href: verifyHref, label: "Verify now" },
    });
  }

  if (needsAction.length > 0) {
    const title =
      needsAction.length === 1 ? "One payout needs your attention." : `${needsAction.length} payouts need your attention.`;
    const reason = needsAction[0].failureReason || "Check your payout bank account below.";
    // The server's reason starts with what to do ("Add a bank account...", "Add your bank account again...").
    const addAccount = /^Add /.test(reason) ? onAddAccount : undefined;
    warnings.push({
      key: "payouts",
      lead: (
        <>
          <p className="font-semibold text-ink">{title}</p>
          <p className="mt-1">{reason}</p>
        </>
      ),
      short: (
        <>
          {title} {reason}
          {addAccount && (
            <>
              {" "}
              <button
                type="button"
                onClick={addAccount}
                className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4"
              >
                Add bank account
              </button>
            </>
          )}
        </>
      ),
      ...(addAccount ? { action: { onClick: addAccount, label: "Add bank account" } } : {}),
    });
  }

  if (warnings.length === 0) return null;
  const [lead, ...rest] = warnings;

  return (
    <section
      aria-label="Needs your attention"
      className="rounded-card border border-state-warning/50 bg-state-warning/15 p-4 text-sm text-ink/80 sm:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-state-warning-strong" aria-hidden="true" />
          <div className="text-base leading-relaxed [&_p+p]:text-sm">{lead.lead}</div>
        </div>
        {lead.action &&
          ("href" in lead.action ? (
            <ButtonLink href={lead.action.href} className="shrink-0 self-start">
              {lead.action.label}
            </ButtonLink>
          ) : (
            <Button onClick={lead.action.onClick} className="shrink-0 self-start">
              {lead.action.label}
            </Button>
          ))}
      </div>
      {rest.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-state-warning/40 pt-3 pl-8">
          {rest.map((w) => (
            <li key={w.key}>{w.short}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
