"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/components/providers/AuthContext";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { friendlyApiError } from "@/lib/apiErrors";
import { AuthCard, AuthHeading, FormAlert, FormNotice, authTextLink } from "@/components/auth/AuthCard";

/** What the screen says about the code when it opens. */
export interface CodeSent {
  /** Development only: the API returns the code when email sending is off. */
  preview?: string | null;
  /** False when sending failed; the person can tap "Send a new code". */
  sent: boolean;
}

const RESEND_COOLDOWN_SECONDS = 60;

function noticeFor(sent: CodeSent, email: string): string {
  if (sent.preview && /^\d{6}$/.test(sent.preview)) {
    return `Development preview code: ${sent.preview}. Set up email sending to send it for real.`;
  }
  return sent.sent ? `We sent a 6-digit code to ${email}. It works for 10 minutes.` : `Tap "Send a new code" to get a code at ${email}.`;
}

/**
 * The 6-digit code emailed after sign-up (or at sign-in, if the email was
 * never confirmed). One input: typing, pasting and the phone's one-time-code
 * suggestion all work.
 */
export function EmailCodeStep({
  email,
  initial,
  backLabel,
  onBack,
  onVerified,
}: {
  email: string;
  initial: CodeSent;
  backLabel: string;
  onBack: () => void;
  onVerified: () => void;
}) {
  const { verifyEmailToken, resendVerificationEmail } = useAuth();
  const previewCode = initial.preview && /^\d{6}$/.test(initial.preview) ? initial.preview : "";
  const [code, setCode] = useState(previewCode);
  const [notice, setNotice] = useState(() => noticeFor(initial, email));
  const [codeError, setCodeError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(initial.sent ? RESEND_COOLDOWN_SECONDS : 0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (code.length !== 6) {
      setCodeError("Enter all 6 digits of the code we emailed you.");
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await verifyEmailToken(code);
      onVerified();
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/invalid|expired/i.test(message)) {
        setCodeError(
          /expired/i.test(message)
            ? "That code has expired. Send a new code and enter it here."
            : "That code isn't right. Check the latest email from us, or send a new code.",
        );
        inputRef.current?.focus();
      } else {
        setFormError(friendlyApiError(message));
      }
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (cooldown > 0) return;
    setFormError(null);
    setCodeError(null);
    try {
      const preview = await resendVerificationEmail();
      setCooldown(RESEND_COOLDOWN_SECONDS);
      if (preview && /^\d{6}$/.test(preview)) setCode(preview);
      setNotice(noticeFor({ preview, sent: true }, email));
    } catch (error) {
      setFormError(error instanceof Error ? friendlyApiError(error.message) : "We couldn't send a new code. Please try again.");
    }
  };

  return (
    <AuthCard>
      <AuthHeading
        title="Check your email"
        description={
          <>
            Enter the 6-digit code we sent to <span className="font-medium text-ink">{email}</span>.
          </>
        }
      />
      <FormNotice>{notice}</FormNotice>
      {formError && <FormAlert>{formError}</FormAlert>}

      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <Field label="6-digit code" error={codeError}>
          <Input
            ref={inputRef}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
              setCodeError(null);
            }}
            className="font-mono text-lg tracking-[0.3em]"
          />
        </Field>
        <Button type="submit" size="lg" block loading={busy} trailingIcon={<ArrowRight />}>
          {busy ? "Checking…" : "Confirm email"}
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <button type="button" onClick={onBack} className={authTextLink}>
          {backLabel}
        </button>
        <button type="button" onClick={resend} disabled={cooldown > 0} className={authTextLink}>
          {cooldown > 0 ? `Send a new code in ${cooldown}s` : "Send a new code"}
        </button>
      </div>
    </AuthCard>
  );
}
