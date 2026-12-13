import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { AdminDisputeCaseDTO } from "@/lib/api";
import { caseCard, formatWhen, span, TIMELINE_LABELS } from "./caseFormat";

const SELLER_ANSWERS = ["ACCEPTED_FAULT", "ACCEPTED_NOT_RECEIVED", "DENIED_FAULT"];

function Side({
  who,
  name,
  when,
  tag,
  children,
}: {
  who: string;
  name?: string;
  when?: string;
  tag?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-ui border border-ink-faint bg-paper p-4">
      <h3 className="text-sm font-semibold text-ink">
        {who}
        {name && <span className="font-normal text-ink-medium"> · {name}</span>}
      </h3>
      {when && <p className="text-xs text-ink-medium tabular-nums">{when}</p>}
      {tag && (
        <p className="mt-2">
          <span className="inline-flex rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-ink">{tag}</span>
        </p>
      )}
      <div className="mt-2 text-sm leading-relaxed text-ink">{children}</div>
    </div>
  );
}

const quote = "whitespace-pre-wrap break-words";
const quiet = "text-ink-medium";

/**
 * The buyer's complaint and the seller's answer, side by side (stacked on
 * phones), and after a ruling the reason for it.
 */
export function SidesSay({
  dispute,
  issueLabel,
  complaint,
  sellerResponseNotes,
  rulingReason,
  now,
}: {
  dispute?: AdminDisputeCaseDTO;
  issueLabel: string;
  complaint?: string;
  sellerResponseNotes?: string;
  /** The mediator's reason, once the case is ruled. */
  rulingReason?: string;
  now: number;
}) {
  const answer = dispute?.timeline.find((t) => SELLER_ANSWERS.includes(t.action));
  const missed = dispute?.timeline.find((t) => t.action === "SELLER_NO_RESPONSE");
  const collecting = dispute?.status === "open" || dispute?.status === "evidence_collection";
  const due = dispute?.sellerResponseDeadline ? Date.parse(dispute.sellerResponseDeadline) : NaN;

  let sellerBody: ReactNode;
  if (sellerResponseNotes) {
    sellerBody = <p className={quote}>{sellerResponseNotes}</p>;
  } else if (answer) {
    sellerBody = <p>{TIMELINE_LABELS[answer.action] ?? answer.description}</p>;
  } else if (missed) {
    sellerBody = <p className={quiet}>The seller didn&apos;t reply within 24 hours.</p>;
  } else if (dispute?.status === "seller_review") {
    sellerBody = (
      <p className={cn(quiet, "tabular-nums")}>
        No reply yet
        {!Number.isNaN(due) &&
          (due > now
            ? ` · due ${formatWhen(dispute.sellerResponseDeadline)} (in ${span(due - now)})`
            : ` · was due ${formatWhen(dispute.sellerResponseDeadline)}`)}
      </p>
    );
  } else if (collecting) {
    sellerBody = <p className={quiet}>No reply yet. The seller is asked once the buyer&apos;s evidence is in.</p>;
  } else {
    sellerBody = <p className={quiet}>The seller sent no written reply.</p>;
  }

  return (
    <section aria-labelledby="case-sides-title" className={cn(caseCard, "p-4 sm:p-5")}>
      <h2 id="case-sides-title" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
        What each side says
      </h2>
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <Side
          who="Buyer"
          name={dispute?.buyerName}
          when={dispute?.openedAt ? `Opened ${formatWhen(dispute.openedAt)}` : undefined}
          tag={issueLabel}
        >
          {complaint ? <p className={quote}>{complaint}</p> : <p className={quiet}>The buyer wrote nothing more.</p>}
        </Side>
        <Side
          who="Seller"
          name={dispute?.sellerName}
          when={answer ? `Replied ${formatWhen(answer.timestamp)}` : undefined}
        >
          {sellerBody}
        </Side>
      </div>
      {rulingReason && (
        <div className="mt-3 rounded-ui border border-ink-faint p-4">
          <h3 className="text-sm font-semibold text-ink">Reason for the ruling</h3>
          <p className={cn("mt-1.5 text-sm leading-relaxed text-ink", quote)}>{rulingReason}</p>
        </div>
      )}
    </section>
  );
}
