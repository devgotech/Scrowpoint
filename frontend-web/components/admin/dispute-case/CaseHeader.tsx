import Link from "next/link";
import { ArrowLeft, CheckCircle2, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { CountdownPill } from "./StageStrip";
import type { Countdown } from "./caseStages";

/**
 * The top of a dispute: what it's about, who is in it and where it stands.
 * Phones get a compact version: the gadget and complaint, the money held and
 * the deadline.
 */
export function CaseHeader({
  title,
  orderRef,
  buyerName,
  sellerName,
  opened,
  openedExact,
  assignee,
  held,
  statusLabel,
  ruled,
  countdown,
}: {
  title: string;
  /** First 8 characters of the order ID; absent while loading or when the order is missing. */
  orderRef?: string;
  buyerName?: string;
  sellerName?: string;
  /** "3 h ago". */
  opened?: string;
  openedExact?: string;
  /** "you", a name, or "nobody yet". */
  assignee?: string;
  /** "₦850,000". */
  held?: string;
  statusLabel?: string;
  ruled?: boolean;
  countdown?: Countdown | null;
}) {
  const StatusIcon = ruled ? CheckCircle2 : ShieldAlert;
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-8">
      <div className="min-w-0">
        <Link
          href="/admin/disputes"
          className="-ml-1 mb-1 inline-flex min-h-11 items-center gap-1.5 rounded-ui px-1 font-secondary text-sm font-medium text-ink-medium transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Disputes
        </Link>
        <h1 className="break-words font-primary text-2xl font-semibold leading-tight tracking-[-0.03em] text-ink sm:text-3xl">
          {title}
        </h1>
        {orderRef && (
          <p className="mt-1.5 hidden max-w-3xl font-secondary text-base text-ink-medium md:block">
            Order <span className="font-medium tabular-nums text-ink">#{orderRef}</span> ·{" "}
            <span className="font-medium text-ink">{buyerName}</span> (buyer) vs{" "}
            <span className="font-medium text-ink">{sellerName}</span> (seller)
            {opened && (
              <>
                {" "}
                · <span title={openedExact}>opened {opened}</span>
              </>
            )}
            {assignee && <> · assigned to {assignee}</>}
          </p>
        )}
        {/* Phones: the money and the deadline; the people are in "What each side says". */}
        {(held || countdown) && (
          <div className="mt-2 flex flex-wrap items-center gap-2 md:hidden">
            {held && (
              <span className="inline-flex min-h-8 items-center rounded-full border border-ink-faint bg-surface px-3 py-1 text-sm font-semibold tabular-nums text-ink">
                {held} held
              </span>
            )}
            <CountdownPill countdown={countdown ?? null} />
          </div>
        )}
        {orderRef && (
          <p className="mt-2 font-secondary text-sm text-ink-medium md:hidden">
            Order <span className="tabular-nums">#{orderRef}</span>
            {opened ? ` · opened ${opened}` : ""}
            {assignee ? ` · assigned to ${assignee}` : ""}
          </p>
        )}
      </div>
      {statusLabel && (
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border px-3.5 py-1.5 text-sm font-semibold sm:mt-12",
            ruled
              ? "border-trust-strong/30 bg-trust/15 text-trust-strong"
              : "border-state-error-strong/30 bg-state-error/10 text-state-error-strong"
          )}
        >
          <StatusIcon className="size-4" aria-hidden="true" />
          {statusLabel}
        </span>
      )}
    </header>
  );
}
