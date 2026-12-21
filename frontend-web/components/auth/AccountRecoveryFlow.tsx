"use client";

import { lagosStamp } from "@/lib/lagosTime";
import { useEffect, useState, type FormEvent } from "react";
import { recoveryApi, type AccountRecoveryDTO } from "@/lib/api";
import { AuthCard, AuthHeading, FormNotice, authTextLink, useFocusHeadingOnChange } from "@/components/auth/AuthCard";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";

/**
 * Lost authenticator app AND recovery codes. Opened from the sign-in code
 * step, so the password is already proven. Steps: explain what happened, enter
 * the code emailed to the account, then wait for a person to review it.
 */

type Step = "loading" | "explain" | "email" | "review";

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
  useFocusHeadingOnChange(step);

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

  const handleStart = async (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 10) {
      setError("Tell us a little more (at least 10 characters).");
      return;
    }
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

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from the email.");
      return;
    }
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
    <AuthCard className={className}>
      <AuthHeading title={step === "review" ? "Recovery request received" : "Recover your account"} />

      {step === "loading" && (
        <p role="status" className="font-secondary text-sm text-ink-medium">
          Checking for an open request…
        </p>
      )}

      {step === "explain" && (
        <form onSubmit={handleStart} noValidate className="flex flex-col gap-5">
          <div className="flex flex-col gap-2 font-secondary text-sm text-ink-medium">
            <p className="text-base text-ink">
              Use this only if you&apos;ve lost <strong>both</strong> your authenticator app and your recovery codes. Here&apos;s
              what happens:
            </p>
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>We email a code to the address on your account.</li>
              <li>Our team reviews the request, usually within 1–2 business days.</li>
              <li>If approved, two-step sign-in is removed and every device is signed out.</li>
              <li>
                For your protection, withdrawals and payout account changes pause for 72 hours, and verified sellers confirm
                their ID again.
              </li>
            </ol>
          </div>
          <Field label="What happened?" error={error}>
            <Textarea
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(null);
              }}
              rows={3}
              maxLength={1000}
              placeholder="For example: my phone was stolen and the recovery codes were saved on it."
            />
          </Field>
          <Button type="submit" size="lg" block loading={busy}>
            {busy ? "Sending code…" : "Email me a code"}
          </Button>
        </form>
      )}

      {step === "email" && (
        <form onSubmit={handleVerify} noValidate className="flex flex-col gap-5">
          <p className="font-secondary text-base text-ink-medium">
            We sent a 6-digit code to <strong className="font-medium text-ink">{maskedEmail || "your email"}</strong>. It
            expires in 15 minutes.
          </p>
          {notice && <FormNotice>{notice}</FormNotice>}
          <Field label="Email code" error={error}>
            <Input
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                setError(null);
              }}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              className="font-mono text-lg tracking-[0.3em]"
            />
          </Field>
          <Button type="submit" size="lg" block loading={busy}>
            {busy ? "Checking…" : "Confirm and send for review"}
          </Button>
        </form>
      )}

      {step === "review" && (
        <div className="flex flex-col gap-4 font-secondary text-base text-ink-medium">
          <p>
            Your email is confirmed and the request is waiting for our team. We&apos;ll email you when it&apos;s been reviewed,
            usually within 1–2 business days.
          </p>
          <p className="rounded-ui border border-state-warning/50 bg-state-warning/15 p-3 text-sm text-ink">
            Found your authenticator or a recovery code? Just sign in with it: that cancels this request automatically.
          </p>
          {request?.createdAt && <p className="text-sm">Requested {lagosStamp(request.createdAt)}</p>}
          <Button size="lg" block onClick={onExit}>
            Done
          </Button>
        </div>
      )}

      {step !== "review" && (
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <button type="button" onClick={onBack} className={authTextLink}>
            I have a code after all
          </button>
          <button type="button" onClick={onExit} className={authTextLink}>
            Back to sign in
          </button>
        </div>
      )}
    </AuthCard>
  );
}
