"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, EyeOff, ShieldAlert, Trash2, UserX } from "lucide-react";
import { adminApi, type AdminReportDTO, type ReportAction } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { splitQuestion } from "@/components/admin/confirm-text";
import { DetailItem } from "@/components/admin/list/MasterDetail";
import { ListNotice } from "@/components/admin/list/parts";
import { formatMoney, formatWhen } from "@/components/admin/list/format";
import { ACTIONS, CATEGORY_LABELS, LISTING_STATUS, OUTCOME_LABELS, TARGET_LABELS } from "./reportText";

const MIN_NOTES = 10;

const inlineLink =
  "inline-flex items-center gap-1 text-sm font-medium text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink";

/**
 * One report in the detail pane: what was reported and why, and the decision
 * (dismiss, resolve, take the listing down, hide the review or suspend the
 * account), each behind a confirmation.
 */
export function ReportDetail({ report: r, onResolved }: { report: AdminReportDTO; onResolved: (message: string) => void }) {
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The action waiting for "are you sure?".
  const [confirming, setConfirming] = useState<ReportAction | null>(null);
  const notesOk = notes.trim().length >= MIN_NOTES;

  const act = (action: ReportAction) => {
    if (notesOk) setConfirming(action);
  };

  const carryOut = async (action: ReportAction) => {
    if (!notesOk) return;
    setBusy(true);
    setError(null);
    const result = await adminApi.resolveReport(r.id, action, notes.trim());
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error || "Could not save that. Try again.");
      return;
    }
    const others = result.data.alsoResolved;
    onResolved(
      `${OUTCOME_LABELS[result.data.report.outcome ?? ""] ?? "Done"}.` +
        (others > 0 ? ` ${others} other open report${others === 1 ? "" : "s"} closed with it.` : "") +
        " The reporter has been told it was reviewed."
    );
  };

  const owner = `${r.targetUserName || "Unknown"}${r.targetUserEmail ? ` (${r.targetUserEmail})` : ""}`;

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <p className="text-sm text-ink/65">{`Reported ${(TARGET_LABELS[r.targetType] ?? "account").toLowerCase()}`}</p>
        <h2 className="break-words font-primary text-xl font-semibold tracking-[-0.02em] text-ink">{r.targetName || "Unknown"}</h2>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {r.targetType === "listing" && (
            <Link href={`/gadget/${r.targetId}`} target="_blank" className={inlineLink}>
              View listing <ExternalLink className="size-3.5" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </Link>
          )}
          {r.targetUserId && (
            <Link href={`/admin/users?q=${encodeURIComponent(r.targetUserId)}`} className={inlineLink}>
              Open account <ExternalLink className="size-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <DetailItem label="What's wrong" value={CATEGORY_LABELS[r.category ?? ""] ?? "Not given"} />
        <DetailItem label="Reported" value={formatWhen(r.createdAt)} />
        <DetailItem label="From" value={`${r.reporterName || "Unknown"}${r.reporterEmail ? ` (${r.reporterEmail})` : ""}`} />
        <DetailItem label={r.targetType === "listing" ? "Seller" : r.targetType === "review" ? "Written by" : "Account"} value={owner} />
        {r.targetType === "listing" && (
          <DetailItem
            label="Listing now"
            value={
              r.listingTakenDown
                ? "Taken down"
                : `${LISTING_STATUS[r.listingStatus ?? ""] ?? "Unknown"}${r.listingPrice ? ` · ${formatMoney(r.listingPrice)}` : ""}`
            }
          />
        )}
        <DetailItem label="Account" value={r.targetUserSuspended ? "Suspended" : "Active"} />
        <DetailItem label="Open reports on account" value={String(r.openReportsOnUser)} />
      </dl>

      {r.review && (
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold text-ink">The review{r.reviewSellerName ? ` of ${r.reviewSellerName}` : ""}</h3>
          <div className="space-y-1.5 border-l-2 border-ink/20 pl-3 text-sm text-ink">
            <p className="text-xs text-ink/65">
              <span aria-label={`${r.review.rating} out of 5 stars`}>
                {"★".repeat(r.review.rating)}
                {"☆".repeat(5 - r.review.rating)}
              </span>{" "}
              · {formatWhen(r.review.createdAt)}
              {r.review.item ? ` · ${r.review.item}` : ""}
            </p>
            <p className="whitespace-pre-wrap break-words">{r.review.comment || <em className="text-ink/65">No comment</em>}</p>
            {r.review.reply && (
              <p className="whitespace-pre-wrap break-words text-ink/80">
                <span className="font-semibold">Seller&apos;s answer:</span> {r.review.reply}
              </p>
            )}
            {r.review.hiddenAt && (
              <p className="text-state-warning-strong">
                Hidden {formatWhen(r.review.hiddenAt)}: {r.review.hiddenReason}
              </p>
            )}
          </div>
        </div>
      )}

      <div>
        <h3 className="mb-1.5 text-sm font-semibold text-ink">What they said</h3>
        <p className="whitespace-pre-wrap break-words border-l-2 border-ink/20 pl-3 text-sm text-ink">{r.reason}</p>
      </div>

      {r.status !== "open" ? (
        <div className="space-y-1 border-t border-ink-faint pt-4 text-sm">
          <p>
            <span className="font-semibold text-ink">{OUTCOME_LABELS[r.outcome ?? ""] ?? r.status}</span>{" "}
            <span className="text-ink/65">
              {formatWhen(r.reviewedAt)} by {r.reviewedByName || "an admin"}
            </span>
          </p>
          {r.resolutionNotes && <p className="text-ink/80">{r.resolutionNotes}</p>}
        </div>
      ) : (
        <div className="space-y-3 border-t border-ink-faint pt-4">
          <h3 className="font-primary text-base font-semibold text-ink">Decide</h3>
          <p className="text-sm text-ink/65">
            Your notes are kept with the report. If you take the listing down or suspend the account, its owner is emailed them as the
            reason, so write them for that person to read. Hiding a review emails nobody. The reporter only hears that their report was
            reviewed.
          </p>
          {r.listingStatus === "locked" && (
            <p className="flex gap-2 text-sm text-state-warning-strong">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                A buyer has an open order on this listing, so it can&apos;t be taken down yet. Settle the order from the dispute desk, or
                suspend the account.
              </span>
            </p>
          )}
          <Field label="Your notes" hint={`At least ${MIN_NOTES} characters`}>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="e.g. The IMEI in the photos is on the stolen-phone list."
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {r.targetType === "review" && r.review && !r.review.hiddenAt && (
              <Button variant="danger" disabled={busy || !notesOk} onClick={() => act("hide_review")} leadingIcon={<EyeOff />}>
                {ACTIONS.hide_review.label}
              </Button>
            )}
            {r.targetType === "listing" && !r.listingTakenDown && (
              <Button
                variant="danger"
                disabled={busy || !notesOk || r.listingStatus === "locked" || r.listingStatus === "sold"}
                onClick={() => act("remove_listing")}
                leadingIcon={<Trash2 />}
              >
                {ACTIONS.remove_listing.label}
              </Button>
            )}
            <Button variant="danger" disabled={busy || !notesOk} onClick={() => act("suspend_user")} leadingIcon={<UserX />}>
              {r.targetUserSuspended ? "Close as suspended" : ACTIONS.suspend_user.label}
            </Button>
            <Button disabled={busy || !notesOk} onClick={() => act("resolve")} leadingIcon={<CheckCircle2 />}>
              {ACTIONS.resolve.label}
            </Button>
            <Button variant="secondary" disabled={busy || !notesOk} onClick={() => act("dismiss")} leadingIcon={<EyeOff />}>
              {ACTIONS.dismiss.label}
            </Button>
          </div>
          {error && <ListNotice tone="error">{error}</ListNotice>}
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(null);
          }}
          {...splitQuestion(ACTIONS[confirming].confirm(r))}
          confirmLabel={confirming === "suspend_user" && r.targetUserSuspended ? "Close as suspended" : ACTIONS[confirming].label}
          tone={confirming === "dismiss" || confirming === "resolve" ? "default" : "danger"}
          onConfirm={() => carryOut(confirming)}
        />
      )}
    </div>
  );
}
