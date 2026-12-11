"use client";

import { useRef, useState, type FormEvent } from "react";
import { useAuth, type UserProfile } from "@/components/providers/AuthContext";
import { AccountRecoveryFlow } from "@/components/auth/AccountRecoveryFlow";
import { AuthCard, AuthHeading, authTextLink, useFocusHeadingOnChange } from "@/components/auth/AuthCard";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/**
 * Second sign-in step for accounts with two-factor sign-in: the 6-digit code
 * from the authenticator app, or one of the saved recovery codes.
 */
export function MfaCodeStep({
  mfaToken,
  onSignedIn,
  onCancel,
  className,
}: {
  mfaToken: string;
  onSignedIn: (user: UserProfile) => void;
  onCancel: () => void;
  className?: string;
}) {
  const { completeMfaLogin } = useAuth();
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useFocusHeadingOnChange(recovering ? "recovery" : "code");

  const valid = useRecovery ? code.replace(/[\s-]/g, "").length === 8 : /^\d{6}$/.test(code);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) {
      setError(useRecovery ? "Enter the 8 letters and numbers of a recovery code." : "Enter the 6 digits from your authenticator app.");
      inputRef.current?.focus();
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      onSignedIn(await completeMfaLogin(mfaToken, code));
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(message || "That code didn't work. Try again.");
      if (/expired|sign in again/i.test(message)) setTimeout(onCancel, 2500);
      setCode("");
      inputRef.current?.focus();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (recovering) {
    return (
      <AccountRecoveryFlow mfaToken={mfaToken} onBack={() => setRecovering(false)} onExit={onCancel} className={className} />
    );
  }

  const clockHint =
    !useRecovery && error && /isn't valid/i.test(error)
      ? " Codes change every 30 seconds. If they keep failing, set your phone's date and time to automatic."
      : "";

  return (
    <AuthCard className={className}>
      <AuthHeading
        title="Two-step sign-in"
        description={
          useRecovery
            ? "Enter one of the recovery codes you saved when you turned on two-step sign-in."
            : "Enter the 6-digit code from your authenticator app."
        }
      />

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
        <Field label={useRecovery ? "Recovery code" : "Authenticator code"} error={error ? error + clockHint : undefined}>
          <Input
            ref={inputRef}
            value={code}
            onChange={(e) => {
              setCode(useRecovery ? e.target.value.toUpperCase().slice(0, 9) : e.target.value.replace(/\D/g, "").slice(0, 6));
              setError(null);
            }}
            inputMode={useRecovery ? "text" : "numeric"}
            autoComplete="one-time-code"
            autoCapitalize={useRecovery ? "characters" : undefined}
            spellCheck={false}
            autoFocus
            placeholder={useRecovery ? "ABCD-EFGH" : undefined}
            className="font-mono text-lg tracking-[0.3em]"
          />
        </Field>

        <Button type="submit" size="lg" block loading={isSubmitting}>
          {isSubmitting ? "Checking…" : "Verify and sign in"}
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <button
          type="button"
          onClick={() => {
            setUseRecovery((v) => !v);
            setCode("");
            setError(null);
          }}
          className={authTextLink}
        >
          {useRecovery ? "Use authenticator code" : "Use a recovery code"}
        </button>
        <button type="button" onClick={onCancel} className={authTextLink}>
          Back to sign in
        </button>
      </div>

      <div className="border-t border-ink-faint pt-4 text-center">
        <button type="button" onClick={() => setRecovering(true)} className={authTextLink}>
          Lost your authenticator and recovery codes?
        </button>
      </div>
    </AuthCard>
  );
}
