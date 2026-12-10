"use client";

import React, { useEffect, useState } from "react";
import { Award } from "lucide-react";
import { cn } from "@/lib/utils";
import { CopyButton } from "@/components/ui/copy-button";
import { referralApi, type CreditBalanceDTO, type ReferralStatusDTO } from "@/lib/api";
import { REFERRAL_CLAIMED_EVENT } from "@/components/referrals/ReferralCapture";

function formatDate(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" });
}

/** The account's founding-member badge (if any) and its own invite link. */
export function ReferralCard({ className }: { className?: string }) {
  const [status, setStatus] = useState<ReferralStatusDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [origin, setOrigin] = useState("");
  const [perkActive, setPerkActive] = useState(false);
  const [credit, setCredit] = useState<CreditBalanceDTO | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrigin(window.location.origin);
    let cancelled = false;
    const load = () =>
      void referralApi.status().then((res) => {
        if (cancelled) return;
        if (res.ok && res.data) {
          const until = res.data.foundingPerkExpiresAt;
          setPerkActive(Boolean(until) && new Date(until as string).getTime() > Date.now());
          setStatus(res.data);
        } else setFailed(true);
      });
    load();
    void referralApi.credit().then((res) => {
      if (!cancelled && res.ok && res.data) setCredit(res.data);
    });
    // The claim after sign-up can finish after this card first loads.
    window.addEventListener(REFERRAL_CLAIMED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(REFERRAL_CLAIMED_EVENT, load);
    };
  }, []);

  if (failed) return null;
  if (!status) {
    return <div className={className} aria-busy="true" style={{ minHeight: 120 }} />;
  }

  const link = `${origin}/register?ref=${encodeURIComponent(status.referralCode)}`;
  const perkUntil = formatDate(status.foundingPerkExpiresAt);


  return (
    <div className={cn("border border-ink-faint bg-surface p-5 sm:p-6 space-y-5 rounded-card", className)}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-ink-faint">
        <div>
          <p className="text-sm text-ink-medium">
            Friends who sign up with your link get 50% off the escrow fee on their first purchase (up to ₦3,000).
            When that purchase completes, you get ₦2,000 off your next escrow fee (for up to 10 friends; credit lasts 6 months).
          </p>
        </div>
        {status.foundingMember && (
          <span className="self-start sm:self-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent-orange/10 text-accent-orange text-xs font-mono font-medium">
            <Award className="h-3 w-3" />
            <span>Founding member</span>
          </span>
        )}
      </div>

      {status.foundingMember && (
        <p className="text-sm text-ink/80">
          {perkActive
            ? `As a founding member, your first purchase is fee-free (up to ₦3,000 of the escrow fee) if you make it by ${perkUntil}.`
            : `You joined Scrowpoint's founding group on ${formatDate(status.foundingMemberSince)}.`}
        </p>
      )}

      {credit && (
        <div className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1 border border-ink-faint bg-paper p-4 rounded-ui">
          <span className="label">Fee credit</span>
          <span className="font-mono text-lg font-bold text-ink">₦{credit.balance.toLocaleString("en-NG")}</span>
          {credit.nextExpiry && (credit.nextExpiryAmount ?? 0) > 0 && (
            <>
              <span className="label">Expires</span>
              <span className="text-sm text-ink/80">
                ₦{(credit.nextExpiryAmount ?? 0).toLocaleString("en-NG")} on {formatDate(credit.nextExpiry)}
              </span>
            </>
          )}
          <span className="label">Friends rewarded</span>
          <span className="text-sm text-ink/80">
            {credit.rewardedFriends} of {credit.rewardCap}
          </span>
          <p className="col-span-2 mt-1 text-xs text-ink/55">
            Credit comes off the escrow fee on your next purchases automatically. It lasts 6 months.
          </p>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2">
        <label className="sr-only" htmlFor="referral-link">
          Your invite link
        </label>
        <input
          id="referral-link"
          readOnly
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className="flex-1 min-w-0 h-11 px-3 border border-ink/15 bg-paper rounded-ui font-mono text-sm text-ink/80"
        />
        <CopyButton text={link} label="Copy link" variant="primary" size="md" srLabel="Copy invite link" />
      </div>
      <p className="text-xs text-ink/55">Your code: <span className="font-mono">{status.referralCode}</span></p>
    </div>
  );
}
