"use client";

import React, { useEffect, useState } from "react";
import { caseCard } from "@/components/admin/dispute-case/caseFormat";
import { ReturnAddressDetails } from "@/components/escrow/dispute/ReturnAddress";
import { disputesApi, type AdminDisputeCaseDTO, type ReturnAddressDTO } from "@/lib/api";
import { lagosDateTime } from "@/lib/lagosTime";
import { cn } from "@/lib/utils";

/**
 * The seller's return address, read-only, for staff on the case. Shown once
 * a return has started. The address comes from its own endpoint (never the
 * case data) and isn't kept beyond the page.
 */
export function CaseReturnAddress({ caseId, dispute }: { caseId: string; dispute?: AdminDisputeCaseDTO | null }) {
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
          Not given. The 48 hours ended {lagosDateTime(dispute.returnAddressMissedAt)}, so the buyer is refunded
          without sending it back.
        </p>
      ) : (
        <p className="text-sm text-ink">
          Not given yet{dispute.returnAddressDueAt ? ` (due ${lagosDateTime(dispute.returnAddressDueAt)})` : ""}.
        </p>
      )}
    </section>
  );
}
