"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Clock, ShieldAlert, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { useVerifyIdentityHref } from "@/lib/verifyLink";

/**
 * KYCStatusBadge (Settings & Profile)
 *
 * Shows the account's identity-verification state. Callers pass the real
 * status from the backend (see KYCStatusCard); nothing here is assumed.
 */

export type KycStatus = "verified" | "pending" | "rejected" | "unverified";

export interface KYCStatusBadgeProps {
  status: KycStatus;
  /** Masked ID number (e.g. last 4 digits), only if the backend provides it. */
  idLast4?: string;
  /** Human-readable verification date, only if known. */
  verifiedAt?: string;
  /**
   * The backend's rejection reason. Not shown: it's provider text, so the
   * badge uses the verify page's own failed line instead. Kept so callers
   * still type-check.
   */
  reason?: string;
  className?: string;
}

function VerifyLink({ label }: { label: string }) {
  const href = useVerifyIdentityHref();
  return (
    <Link
      href={href}
      className="shrink-0 inline-flex items-center gap-1.5 h-11 px-5 rounded-full bg-ink hover:bg-ink/85 text-surface text-sm font-semibold transition-colors"
    >
      {label}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
    </Link>
  );
}

export function KYCStatusBadge({ status, idLast4, verifiedAt, className }: KYCStatusBadgeProps) {
  if (status === "verified") {
    return (
      <div
        className={cn(
          "grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-3 gap-y-3 border border-trust/30 bg-trust/10 p-4 sm:grid-cols-[40px_minmax(0,1fr)_auto] sm:gap-y-1",
          className
        )}
      >
        <div className="flex h-10 w-10 shrink-0 items-center justify-center bg-trust-strong text-surface sm:row-span-2">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </div>

        <div className="col-start-2 flex min-w-0 flex-col items-start gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
          {/* Same words as the verify page's verified screen (components/kyc/verifyContent.ts). */}
          <span className="font-medium leading-4 text-trust-strong">Your ID is verified</span>
        </div>

        <div className="col-span-2 m-0 flex min-w-0 flex-col gap-1 font-secondary text-meta leading-4 text-ink/65 sm:col-span-1 sm:col-start-2 sm:row-start-2 sm:flex-row sm:flex-wrap sm:gap-x-1.5">
          {idLast4 && (
            <span className="whitespace-nowrap">
              ID ending <span className="font-mono">{idLast4}</span>
            </span>
          )}
          {idLast4 && verifiedAt && (
            <span className="hidden sm:inline" aria-hidden="true">
              •
            </span>
          )}
          <span className="whitespace-nowrap">
            {verifiedAt ? `Verified ${verifiedAt}` : "ID number and selfie verified"}
          </span>
        </div>

        <div className="col-span-2 flex items-center gap-1.5 border-t border-trust/20 pt-3 sm:col-span-1 sm:col-start-3 sm:row-start-1 sm:row-span-2 sm:ml-3 sm:border-0 sm:pt-0">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-trust" aria-hidden="true" />
          <span className="whitespace-nowrap font-secondary text-sm font-medium text-trust-strong">Active</span>
        </div>
      </div>
    );
  }

  if (status === "pending") {
    return (
      <div className={cn("border border-state-warning/40 bg-state-warning/15 p-4 flex items-center gap-3", className)}>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center bg-state-warning-strong text-surface">
          <Clock className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          {/* Same words as the verify page's waiting screen (components/kyc/verifyContent.ts). */}
          <span className="font-medium text-state-warning-strong">We&apos;re checking your ID</span>
          <p className="text-sm text-ink-medium mt-0.5">
            It usually takes a few minutes, or up to 48 hours if our team needs to look at it.
          </p>
        </div>
      </div>
    );
  }

  const rejected = status === "rejected";
  return (
    <div
      className={cn(
        "border border-state-error/30 bg-state-error/10 p-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between",
        className
      )}
    >
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center bg-state-error-strong text-surface">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <span className="font-medium text-state-error-strong">
            {rejected ? "We couldn't verify your ID" : "Identity not verified"}
          </span>
          <p className="text-sm text-ink-medium mt-0.5">
            {rejected
              ? // Heading and line follow the verify page's failed screen (components/kyc/verifyContent.ts, failed).
                "It often works on a second try."
              : "Verify your ID to list gadgets for sale and get paid."}
          </p>
        </div>
      </div>
      <VerifyLink label={rejected ? "Try again" : "Verify now"} />
    </div>
  );
}

export default KYCStatusBadge;
