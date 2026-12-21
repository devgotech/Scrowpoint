"use client";

import { LAGOS_TIME_ZONE } from "@/lib/lagosTime";
import React, { useEffect, useState } from "react";
import { Award, Gift, Share2, ShoppingBag, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { CopyButton, CopyIconButton } from "@/components/ui/copy-button";
import { Button, ButtonLink } from "@/components/ui/button";
import { referralApi, type CreditBalanceDTO, type ReferralStatusDTO } from "@/lib/api";
import { REFERRAL_CLAIMED_EVENT } from "@/components/referrals/ReferralCapture";
import { useAuth } from "@/components/providers/AuthContext";

/** The backend accepts a friend's code only in an account's first 7 days. */
const REDEEM_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function formatDate(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-NG", { timeZone: LAGOS_TIME_ZONE, day: "numeric", month: "long", year: "numeric" });
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;

/**
 * Invite friends: what each side gets, how it works, the link with ways to
 * share it, and how many friends have earned you credit so far. Also shows the
 * founding-member perk when the account has one.
 */
export function ReferralCard({ className }: { className?: string }) {
  const [status, setStatus] = useState<ReferralStatusDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [origin, setOrigin] = useState("");
  const [canShare, setCanShare] = useState(false);
  const [perkActive, setPerkActive] = useState(false);
  const [credit, setCredit] = useState<CreditBalanceDTO | null>(null);
  const { user } = useAuth();
  const [code, setCode] = useState("");
  const [redeeming, setRedeeming] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const [redeemed, setRedeemed] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrigin(window.location.origin);
    setCanShare(typeof navigator.share === "function");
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
    return <div className={cn("min-h-64 animate-pulse rounded-card border border-ink-faint bg-surface", className)} aria-busy="true" />;
  }

  const link = `${origin}/register?ref=${encodeURIComponent(status.referralCode)}`;
  const message = `Join me on Scrowpoint. You buy gadgets with your payment held in escrow until you've checked them, and you get 50% off your first escrow fee: ${link}`;
  const rewarded = credit?.rewardedFriends ?? 0;
  const cap = credit?.rewardCap ?? 10;
  const left = Math.max(cap - rewarded, 0);

  const createdAt = user?.createdAt ? new Date(user.createdAt).getTime() : NaN;
  // eslint-disable-next-line react-hooks/purity
  const canRedeem = !status.referred && (Number.isNaN(createdAt) || Date.now() - createdAt <= REDEEM_WINDOW_MS);

  const redeem = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = code.trim().toUpperCase();
    if (!value) {
      setRedeemError("Enter your friend's code.");
      return;
    }
    if (value === status.referralCode.toUpperCase()) {
      setRedeemError("That's your own code. Enter a friend's code.");
      return;
    }
    setRedeeming(true);
    setRedeemError(null);
    const res = await referralApi.claim({ ref: value });
    setRedeeming(false);
    if (!res.ok || !res.data) {
      setRedeemError(res.error || "Couldn't check that code. Try again.");
      return;
    }
    if (!res.data.referred) {
      setRedeemError("That code didn't work. Check it with your friend; codes can only be used in your first 7 days.");
      return;
    }
    setStatus(res.data);
    setRedeemed(true);
  };

  const share = async () => {
    try {
      await navigator.share({ title: "Join me on Scrowpoint", text: message });
    } catch {
      // Closed the share sheet, or sharing isn't allowed: nothing to do.
    }
  };

  return (
    <div className={cn("overflow-hidden rounded-card border border-ink-faint bg-surface", className)}>
      {/* The offer */}
      <div className="grid grid-cols-1 gap-px bg-ink-faint sm:grid-cols-2">
        <div className="bg-trust/10 p-5 sm:p-6">
          <p className="text-sm font-medium text-trust-strong">Your friend gets</p>
          <p className="mt-1 font-primary text-3xl font-semibold tracking-[-0.03em]">50% off</p>
          <p className="mt-1 text-sm text-ink-medium">the escrow fee on their first purchase, up to {naira(3000)}.</p>
        </div>
        <div className="bg-surface-muted p-5 sm:p-6">
          <p className="text-sm font-medium text-ink-medium">You get</p>
          <p className="mt-1 font-primary text-3xl font-semibold tracking-[-0.03em]">{naira(2000)}</p>
          <p className="mt-1 text-sm text-ink-medium">off your next escrow fee, for each of up to {cap} friends.</p>
        </div>
      </div>

      <div className="space-y-6 p-5 sm:p-6">
        {/* How it works */}
        <ol className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[
            { icon: Share2, title: "Share your link", text: "Send it to friends who buy or sell gadgets." },
            { icon: ShoppingBag, title: "They buy with escrow", text: "Their first purchase gets the discount." },
            { icon: Gift, title: "You get credit", text: `${naira(2000)} when it completes. It lasts 6 months.` },
          ].map((step, i) => (
            <li key={step.title} className="flex gap-3 sm:flex-col sm:gap-2">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-semibold text-surface" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <p className="flex items-center gap-1.5 font-medium">
                  <step.icon className="size-4 text-ink-medium" aria-hidden="true" />
                  {step.title}
                </p>
                <p className="mt-0.5 text-sm text-ink-medium">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>

        {/* The link and ways to share it */}
        <div className="space-y-3">
          <label htmlFor="referral-link" className="text-sm font-medium">
            Your invite link
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="referral-link"
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
              className="h-12 min-w-0 flex-1 rounded-ui border border-ink/20 bg-paper px-3 font-mono text-sm text-ink"
            />
            <CopyButton text={link} label="Copy link" variant="primary" size="md" srLabel="Copy invite link" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}
              external
              variant="secondary"
              leadingIcon={<WhatsAppIcon />}
            >
              Share on WhatsApp
            </ButtonLink>
            {canShare && (
              <Button variant="secondary" onClick={() => void share()} leadingIcon={<Share2 aria-hidden="true" />}>
                More ways to share
              </Button>
            )}
          </div>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-medium">
            Or they can enter your code when they sign up:
            <span className="whitespace-nowrap font-mono font-medium text-ink" translate="no">
              {status.referralCode}
            </span>
            <CopyIconButton text={status.referralCode} label="Copy invite code" />
          </p>
        </div>

        {/* A friend's code, for an account that signed up without the link */}
        {redeemed ? (
          <p role="status" className="rounded-ui bg-trust/10 p-4 text-sm text-trust-strong">
            Code added. You&apos;ll get 50% off the escrow fee on your first purchase (up to {naira(3000)}).
          </p>
        ) : (
          canRedeem && (
            <form onSubmit={(e) => void redeem(e)} className="space-y-2 rounded-ui border border-ink-faint p-4" noValidate>
              <label htmlFor="redeem-code" className="font-medium">
                Have a friend&apos;s code?
              </label>
              <p id="redeem-hint" className="text-sm text-ink-medium">
                Add it within 7 days of signing up to get 50% off the escrow fee on your first purchase.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="redeem-code"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.toUpperCase().replace(/\s+/g, ""));
                    setRedeemError(null);
                  }}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={40}
                  placeholder="SP-XXXX-XXXXXX"
                  aria-invalid={Boolean(redeemError)}
                  aria-describedby={redeemError ? "redeem-hint redeem-error" : "redeem-hint"}
                  className="h-12 min-w-0 flex-1 rounded-ui border border-ink/20 bg-paper px-3 font-mono text-base text-ink aria-invalid:border-state-error-strong"
                />
                <Button type="submit" variant="secondary" loading={redeeming}>
                  Add code
                </Button>
              </div>
              {redeemError && (
                <p id="redeem-error" role="alert" className="text-sm text-state-error-strong">
                  {redeemError}
                </p>
              )}
            </form>
          )
        )}

        {/* Progress */}
        {credit && (
          <div className="space-y-3 rounded-ui bg-surface-muted p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <p className="flex items-center gap-2 text-sm text-ink-medium">
                <Wallet className="size-4" aria-hidden="true" />
                Fee credit
                <span className="font-primary text-xl font-semibold text-ink tabular-nums">{naira(credit.balance)}</span>
              </p>
              <p className="text-sm text-ink-medium">
                <span className="font-semibold text-ink tabular-nums">{rewarded}</span> of {cap} friends rewarded
              </p>
            </div>
            <div
              role="progressbar"
              aria-label="Friends rewarded"
              aria-valuemin={0}
              aria-valuemax={cap}
              aria-valuenow={rewarded}
              className="h-2 overflow-hidden rounded-full bg-ink/10"
            >
              <div className="h-full rounded-full bg-trust transition-[width]" style={{ width: `${Math.min((rewarded / Math.max(cap, 1)) * 100, 100)}%` }} />
            </div>
            <p className="text-sm text-ink-medium">
              {left > 0
                ? `Credit comes off the escrow fee on your next purchases automatically. ${left} more ${left === 1 ? "friend" : "friends"} can earn you credit.`
                : "You've rewarded the most friends you can. Your link still gives them the discount."}
              {credit.nextExpiry && (credit.nextExpiryAmount ?? 0) > 0
                ? ` ${naira(credit.nextExpiryAmount ?? 0)} expires on ${formatDate(credit.nextExpiry)}.`
                : ""}
            </p>
          </div>
        )}

        {/* Founding member */}
        {status.foundingMember && (
          <div className="flex items-start gap-3 rounded-ui border border-accent-orange/30 bg-accent-orange/5 p-4">
            <Award className="mt-0.5 size-5 shrink-0 text-accent-orange" aria-hidden="true" />
            <div>
              <p className="font-medium">Founding member</p>
              <p className="mt-0.5 text-sm text-ink-medium">
                {perkActive
                  ? `Your first purchase is fee-free (up to ${naira(3000)} of the escrow fee) if you make it by ${formatDate(status.foundingPerkExpiresAt)}.`
                  : `You joined Scrowpoint's founding group on ${formatDate(status.foundingMemberSince)}.`}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 fill-[#25D366]">
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35M12.04 21.5h-.01a9.43 9.43 0 0 1-4.8-1.31l-.35-.2-3.57.93.95-3.48-.22-.36a9.41 9.41 0 0 1-1.44-5.02c0-5.2 4.24-9.44 9.45-9.44a9.4 9.4 0 0 1 6.68 2.77 9.38 9.38 0 0 1 2.76 6.68c0 5.21-4.24 9.44-9.45 9.44m8.04-17.48A11.3 11.3 0 0 0 12.04.69C5.77.69.67 5.79.67 12.05c0 2 .52 3.96 1.52 5.68L.57 23.62l6.03-1.58a11.34 11.34 0 0 0 5.43 1.38h.01c6.26 0 11.36-5.1 11.36-11.36 0-3.04-1.18-5.89-3.32-8.04" />
    </svg>
  );
}
