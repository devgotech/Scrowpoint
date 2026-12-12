"use client";

import React, { useEffect, useState } from "react";
import { caseCard } from "@/components/admin/dispute-case/caseFormat";
import { ReturnAddressDetails } from "@/components/escrow/dispute/ReturnAddress";
import { ErrorText, inputClass, labelClass, secondaryButton } from "@/components/escrow/dispute/parts";
import { adminApi, disputesApi, type AdminDisputeCaseDTO, type ReturnAddressDTO } from "@/lib/api";
import { lagosDateTime } from "@/lib/lagosTime";
import { cn } from "@/lib/utils";

/**
 * The seller's return address, read-only, for staff on the case. Shown once
 * a return has started. The address comes from its own endpoint (never the
 * case data) and isn't kept beyond the page.
 */
export function CaseReturnAddress({
  caseId,
  dispute,
  onChanged,
}: {
  caseId: string;
  dispute?: AdminDisputeCaseDTO | null;
  /** Reload the case after staff give the seller more time. */
  onChanged?: () => void;
}) {
  const has = Boolean(dispute?.hasReturnAddress);
  const [address, setAddress] = useState<ReturnAddressDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!has) return;
    let active = true;
    void disputesApi.returnAddress(caseId).then((res) => {
      if (!active) return;
      if (!res.ok || !res.data) {
        setError(res.error || "We couldn't load the return address.");
        return;
      }
      setError(null);
      setAddress(res.data.returnAddress);
    });
    return () => {
      active = false;
    };
  }, [caseId, has]);

  if (!dispute || (!dispute.returnAddressDueAt && !has && !dispute.returnAddressMissedAt)) return null;

  return (
    <section aria-labelledby="case-return-address-title" className={cn(caseCard, "space-y-3 p-4 sm:p-5")}>
      <h2 id="case-return-address-title" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
        Return address
      </h2>
      {has ? (
        address ? (
          <ReturnAddressDetails address={address} />
        ) : error ? (
          <p role="alert" className="text-sm text-state-error-strong">
            {error}
          </p>
        ) : (
          <p className="text-sm text-ink-medium">Loading…</p>
        )
      ) : dispute.returnAddressMissedAt ? (
        <p className="text-sm text-ink">
          Not given. The deadline passed {lagosDateTime(dispute.returnAddressMissedAt)}, so the buyer is refunded
          and keeps the gadget.
        </p>
      ) : (
        <>
          <p className="text-sm text-ink">
            Not given yet{dispute.returnAddressDueAt ? ` (due ${lagosDateTime(dispute.returnAddressDueAt)})` : ""}.
            If it isn&apos;t given by then, the buyer is refunded and keeps the gadget.
          </p>
          {dispute.returnAddressExtendedAt ? (
            <p className="text-sm text-ink-medium">
              The seller was already given more time on {lagosDateTime(dispute.returnAddressExtendedAt)}
              {dispute.staff?.returnAddressExtensionReason ? `: ${dispute.staff.returnAddressExtensionReason}` : ""}.
              It can only be extended once.
            </p>
          ) : dispute.returnAddressDueAt ? (
            <ExtendReturnAddress caseId={caseId} onChanged={onChanged} />
          ) : null}
        </>
      )}
    </section>
  );
}

const EXTENSION_HOURS = [24, 48, 72] as const;

/** Staff give the seller more time for the return address: once, with a reason the buyer and seller don't see. */
function ExtendReturnAddress({ caseId, onChanged }: { caseId: string; onChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState<number>(48);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (done) {
    return (
      <p role="status" className="text-sm text-ink">
        {done}
      </p>
    );
  }
  if (!open) {
    return (
      <button type="button" className={secondaryButton} onClick={() => setOpen(true)}>
        Give the seller more time
      </button>
    );
  }

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = reason.trim();
    if (clean.length < 5) {
      setError("Say why the seller gets more time (at least 5 characters).");
      document.getElementById("extend-reason")?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const res = await adminApi.extendReturnAddress(caseId, { hours, reason: clean });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "We couldn't give the seller more time. Please try again.");
      return;
    }
    const due = res.data?.returnAddressDueAt;
    setDone(`Done. The seller now has until ${due ? lagosDateTime(due) : "the new deadline"}. Both sides have been told.`);
    onChanged?.();
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-3 rounded-lg border border-ink/10 p-3">
      <p className="text-sm text-ink-medium">
        You can do this once. The buyer&apos;s 72 hours still start only once the address is in.
      </p>
      <div className="space-y-1.5">
        <label htmlFor="extend-hours" className={labelClass}>
          More time
        </label>
        <select
          id="extend-hours"
          value={hours}
          onChange={(e) => setHours(Number(e.target.value))}
          className={inputClass}
        >
          {EXTENSION_HOURS.map((h) => (
            <option key={h} value={h}>
              {h} hours
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="extend-reason" className={labelClass}>
          Why (staff only)
        </label>
        <textarea
          id="extend-reason"
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? "extend-error" : undefined}
          className={inputClass}
        />
      </div>
      <div id="extend-error">
        <ErrorText error={error} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={secondaryButton}>
          {busy ? "Saving…" : "Give more time"}
        </button>
        <button type="button" className={secondaryButton} onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
