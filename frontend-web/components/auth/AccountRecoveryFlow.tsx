"use client";

import React, { useEffect, useState } from "react";
import { Clock, LifeBuoy, MailCheck, ShieldAlert } from "lucide-react";
import { recoveryApi, type AccountRecoveryDTO } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * Lost authenticator app AND recovery codes. Opened from the sign-in code
 * step, so the password is already proven. Steps: explain what happened, enter
 * the code emailed to the account, then wait for a person to review it.
 */

type Step = "loading" | "explain" | "email" | "review" | "closed";

const inputClass =
  "w-full px-3 border border-ink/15 bg-surface rounded-ui text-sm text-ink focus:outline-none focus:border-ink";
const primaryButton =
  "w-full h-11 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider font-bold";

export function AccountRecoveryFlow({
  mfaToken,
  onBack,
  onExit,
  className,
}: {
  mfaToken: string;
  /** Back to the code screen (they found their codes after all). */
  onBack: () => void;
  /** Leave sign-in entirely. */
  onExit: () => void;
  className?: string;
}) {
  const [step, setStep] = useState<Step>("loading");
  const [request, setRequest] = useState<AccountRecoveryDTO | null>(null);
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [maskedEmail, setMaskedEmail] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Resume an existing request (e.g. one already in review).
  useEffect(() => {
    let cancelled = false;
    recoveryApi.status(mfaToken).then((res) => {
      if (cancelled) return;
      const existing = res.ok ? res.data?.request ?? null : null;
      setRequest(existing);
      setStep(existing?.status === "in_review" ? "review" : "explain");
    });
    return () => {
      cancelled = true;
    };
  }, [mfaToken]);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await recoveryApi.start(mfaToken, reason.trim());
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "Couldn't start recovery. Sign in again and retry.");
      return;
    }
    setRequest(res.data.request);
    setMaskedEmail(res.data.email);
    if (res.data.request.status === "in_review") {
      setStep("review");
      return;
    }
    if (res.data.codePreview) {
      setCode(res.data.codePreview);
      setNotice(`Development preview code: ${res.data.codePreview} (no email server configured).`);
    }
    setStep("email");
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await recoveryApi.verify(mfaToken, code.trim());
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "That code didn't work.");
      if (/start again|expired/i.test(res.error || "")) {
        setCode("");
        setStep("explain");
      }
      return;
    }
    setRequest(res.data.request);
    setStep("review");
  };

  return (
    <div
      className={cn(
        "border border-ink-faint bg-surface p-6 sm:p-8 w-full max-w-md mx-auto space-y-5 rounded-card",
        className
      )}
    >
      <div className="text-center space-y-2">
        {step === "review" ? (
          <Clock className="mx-auto h-8 w-8 text-state-warning" />
        ) : step === "email" ? (
          <MailCheck className="mx-auto h-8 w-8 text-trust" />
        ) : (
          <LifeBuoy className="mx-auto h-8 w-8 text-ink" />
        )}
        <h1 className="font-primary text-xl font-bold text-ink">
          {step === "review" ? "Recovery request received" : "Recover your account"}
        </h1>
      </div>

      {step === "loading" && <p className="text-sm text-ink/60 text-center">Checking for an open request…</p>}

      {step === "explain" && (
        <form onSubmit={handleStart} className="space-y-4">
          <p className="text-sm text-ink/75">
            Use this only if you&apos;ve lost <strong>both</strong> your authenticator app and your recovery codes.
            Here&apos;s what happens:
          </p>
          <ol className="text-xs text-ink/70 space-y-1.5 list-decimal pl-5">
            <li>We email a code to the address on your account.</li>
            <li>Our team reviews the request, usually within 1–2 business days.</li>
            <li>If approved, two-step sign-in is removed and every device is signed out.</li>
            <li>
              For your protection, withdrawals and payout account changes pause for 72 hours, and verified sellers
              confirm their ID again.
            </li>
          </ol>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-ink">What happened?</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={1000}
              placeholder="e.g. My phone was stolen and the recovery codes were saved on it."
              className={cn(inputClass, "py-2 resize-none")}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-state-error-strong">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy || reason.trim().length < 10} className={primaryButton}>
            {busy ? "Sending code…" : "Email me a code"}
          </button>
        </form>
      )}

      {step === "email" && (
        <form onSubmit={handleVerify} className="space-y-4">
          <p className="text-sm text-ink/75 text-center">
            We sent a 6-digit code to <strong>{maskedEmail || "your email"}</strong>. It expires in 15 minutes.
          </p>
          {notice && <p className="text-xs text-state-warning-strong text-center">{notice}</p>}
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            aria-label="Email code"
            placeholder="000000"
            className={cn(inputClass, "h-12 text-center text-lg font-mono tracking-[0.3em]")}
          />
          {error && (
            <p role="alert" className="text-sm text-state-error-strong text-center">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy || !/^\d{6}$/.test(code)} className={primaryButton}>
            {busy ? "Checking…" : "Confirm and send for review"}
          </button>
        </form>
      )}

      {step === "review" && (
        <div className="space-y-4 text-sm text-ink/75">
          <p className="text-center">
            Your email is confirmed and the request is waiting for our team. We&apos;ll email you when it&apos;s been
            reviewed, usually within 1–2 business days.
          </p>
          <div className="flex gap-2.5 p-3 border border-state-warning/30 bg-state-warning/10 rounded-card text-xs text-ink/80">
            <ShieldAlert className="h-4 w-4 shrink-0 text-state-warning mt-0.5" />
            <span>
              Found your authenticator or a recovery code? Just sign in with it: that cancels this request
              automatically.
            </span>
          </div>
          {request?.createdAt && (
            <p className="text-xs text-ink/50 text-center font-mono">
              Requested {new Date(request.createdAt).toLocaleString()}
            </p>
          )}
          <button type="button" onClick={onExit} className={primaryButton}>
            Done
          </button>
        </div>
      )}

      {step !== "review" && (
        <div className="flex justify-between text-xs font-secondary">
          <button type="button" onClick={onBack} className="underline text-ink/70 hover:text-accent-orange">
            I have a code after all
          </button>
          <button type="button" onClick={onExit} className="underline text-ink/70 hover:text-accent-orange">
            Back to sign in
          </button>
        </div>
      )}
    </div>
  );
}
