"use client";

import React, { useEffect, useState } from "react";
import { kycApi } from "@/lib/api";
import { KYCStatusBadge, type KycStatus } from "@/components/settings/KYCStatusBadge";

/** Loads the account's real KYC status from the backend and shows the badge. */
export function KYCStatusCard({ className }: { className?: string }) {
  const [state, setState] = useState<{ status: KycStatus; reason?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void kycApi.getStatus().then((res) => {
      if (cancelled || !res.ok || !res.data) return;
      const status = (res.data.status || "").toLowerCase();
      const stage = res.data.stage;
      let mapped: KycStatus = "unverified";
      if (status === "approved" || status === "verified") mapped = "verified";
      else if (status === "rejected") mapped = "rejected";
      else if (stage === "awaiting_result" || stage === "in_review" || status === "manual_review_required") mapped = "pending";
      setState({ status: mapped, reason: res.data.rejectionReason || undefined });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!state) {
    return <div className={className} aria-busy="true" style={{ minHeight: 72 }} />;
  }
  return <KYCStatusBadge status={state.status} reason={state.reason} className={className} />;
}
