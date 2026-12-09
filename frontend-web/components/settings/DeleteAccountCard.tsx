"use client";

import React, { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { clearAuthSession, referralApi, securityApi, type AccountDeletionCheckDTO } from "@/lib/api";
import { forgetSavedListings } from "@/components/providers/useSavedListings";

type Step = "closed" | "review" | "code" | "done";

/**
 * Settings > Delete my account. Shows what stops deletion (open trades,
 * payouts or refunds), what goes and what the law makes us keep, then asks for
 * a code emailed to the account (plus the authenticator code with 2FA on).
 */
export function DeleteAccountCard({ className }: { className?: string }) {
  const [step, setStep] = useState<Step>("closed");
  const [check, setCheck] = useState<AccountDeletionCheckDTO | null>(null);
  const [credit, setCredit] = useState(0);
  const [sent, setSent] = useState<{ twoFactorRequired: boolean; preview?: string } | null>(null);
  const [code, setCode] = useState("");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (step !== "review") return;
    let cancelled = false;
    void securityApi.deletionCheck().then((res) => {
      if (cancelled) return;
      if (res.ok && res.data) setCheck(res.data);
      else setError(res.error || "Couldn't check your account. Try again.");
    });
    void referralApi.credit().then((res) => {
      if (!cancelled && res.ok && res.data) setCredit(res.data.balance);
    });
    return () => {
      cancelled = true;
    };
  }, [step]);

  const input =
    "w-full h-10 px-3 border border-ink/15 bg-surface text-xs font-secondary text-ink focus:border-ink outline-none rounded-ui";

  const reset = () => {
    setStep("closed");
    setCheck(null);
    setSent(null);
    setCode("");
    setTwoFactorCode("");
    setError(null);
  };

  const sendCode = async () => {
    setBusy(true);
    setError(null);
    const res = await securityApi.requestDeletion();
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "Couldn't send the code. Try again.");
      return;
    }
    setSent({
      twoFactorRequired: res.data.twoFactorRequired,
      preview: res.data.codePreview ? `Development preview: ${res.data.codePreview}` : undefined,
    });
    setStep("code");
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await securityApi.confirmDeletion({
      code,
      ...(sent?.twoFactorRequired ? { twoFactorCode } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Couldn't delete your account.");
      if (/start again|expired/i.test(res.error || "")) {
        setSent(null);
        setCode("");
        setStep("review");
      }
      return;
    }
    clearAuthSession();
    forgetSavedListings();
    setStep("done");
  };

  if (step === "done") {
    return (
      <div role="status" className={cn("border border-ink-faint bg-surface p-6 space-y-3 rounded-card", className)}>
        <h3 className="font-primary text-base font-bold text-ink tracking-[-0.03em]">Your account is deleted</h3>
        <p className="font-secondary text-xs text-ink/70">
          You&apos;ve been signed out everywhere. We&apos;ve emailed you a confirmation.
        </p>
        <button
          type="button"
          onClick={() => window.location.replace("/")}
          className="h-9 px-4 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold"
        >
          Go to the homepage
        </button>
      </div>
    );
  }

  return (
    <div className={cn("border border-ink-faint bg-surface p-6 space-y-4 rounded-card", className)}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Trash2 className="h-4 w-4 text-state-error-strong" />
            <h3 className="font-primary text-base font-bold text-ink tracking-[-0.03em]">Delete my account</h3>
          </div>
          <p className="font-secondary text-xs text-ink/65 mt-1">
            Remove your profile and sign-in for good. This can&apos;t be undone.
          </p>
        </div>
        {step === "closed" && (
          <button
            type="button"
            onClick={() => setStep("review")}
            className="h-9 px-4 shrink-0 rounded-full border border-state-error-strong text-state-error-strong hover:bg-state-error-strong hover:text-white text-xs font-mono uppercase tracking-wider font-bold"
          >
            Delete account
          </button>
        )}
      </div>

      {step === "review" && (
        <div className="border border-ink-faint bg-paper p-4 space-y-3 rounded-card">
          {!check && !error && <p className="font-secondary text-xs text-ink/60">Checking your account...</p>}
          {check && !check.canDelete && (
            <div className="space-y-2">
              <p className="font-secondary text-xs font-bold text-ink">You can&apos;t delete your account yet:</p>
              <ul className="list-disc pl-5 space-y-1 font-secondary text-xs text-ink/80">
                {check.blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          )}
          {check?.canDelete && (
            <div className="space-y-3 font-secondary text-xs text-ink/80">
              <div>
                <p className="font-bold text-ink">What we delete</p>
                <p>
                  Your name, email, phone, location and photo; your password, Google or Facebook sign-in and two-step
                  sign-in; saved cards and payout bank accounts; drafts and saved items.
                  {check.liveListings > 0 &&
                    ` Your ${check.liveListings === 1 ? "live listing is" : `${check.liveListings} live listings are`} taken down.`}
                </p>
              </div>
              <div>
                <p className="font-bold text-ink">What the law makes us keep</p>
                <p>
                  Records of past orders, payments, disputes and identity checks, for a few years. They show
                  &ldquo;Deleted user&rdquo; and are only used for legal, tax and fraud purposes.
                </p>
              </div>
              {credit > 0 && (
                <p className="text-state-error-strong">
                  You&apos;ll lose your ₦{credit.toLocaleString("en-NG")} Scrowpoint credit.
                </p>
              )}
              <p>We&apos;ll email a code to your sign-in address to confirm it&apos;s you.</p>
            </div>
          )}
          <div className="flex gap-2">
            {check?.canDelete && (
              <button
                type="button"
                onClick={sendCode}
                disabled={busy}
                className="h-9 px-4 rounded-full bg-state-error-strong hover:opacity-90 disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider font-bold"
              >
                {busy ? "Sending..." : "Email me a code"}
              </button>
            )}
            <button type="button" onClick={reset} className="h-9 px-3 text-xs underline text-ink/70">
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === "code" && sent && (
        <form onSubmit={confirm} className="border border-ink-faint bg-paper p-4 space-y-3 rounded-card">
          <p className="font-secondary text-xs text-ink/80">Enter the code we emailed you. It expires in 15 minutes.</p>
          {sent.preview && <p className="font-mono text-meta text-ink/60">{sent.preview}</p>}
          <label className="block space-y-1">
            <span className="label">Code from the email</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              className={input}
            />
          </label>
          {sent.twoFactorRequired && (
            <label className="block space-y-1">
              <span className="label">Authenticator code</span>
              <input
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value.toUpperCase().slice(0, 9))}
                className={input}
              />
            </label>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || code.length !== 6 || (sent.twoFactorRequired && twoFactorCode.length < 6)}
              className="h-9 px-4 rounded-full bg-state-error-strong hover:opacity-90 disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider font-bold"
            >
              {busy ? "Deleting..." : "Delete my account"}
            </button>
            <button type="button" onClick={reset} className="h-9 px-3 text-xs underline text-ink/70">
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="text-sm text-state-error-strong">
          {error}
        </p>
      )}
    </div>
  );
}
