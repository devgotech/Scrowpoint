"use client";

import React, { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useAuth, type UserProfile } from "@/components/providers/AuthContext";
import { AccountRecoveryFlow } from "@/components/auth/AccountRecoveryFlow";
import { cn } from "@/lib/utils";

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

  const valid = useRecovery ? code.replace(/[\s-]/g, "").length === 8 : /^\d{6}$/.test(code);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setIsSubmitting(true);
    setError(null);
    try {
      onSignedIn(await completeMfaLogin(mfaToken, code));
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(message || "That code didn't work. Try again.");
      if (/expired|sign in again/i.test(message)) setTimeout(onCancel, 2500);
      setCode("");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (recovering) {
    return (
      <AccountRecoveryFlow
        mfaToken={mfaToken}
        onBack={() => setRecovering(false)}
        onExit={onCancel}
        className={className}
      />
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={cn(
        "border border-ink-faint bg-surface p-6 sm:p-8 w-full max-w-md mx-auto space-y-5 rounded-card",
        className
      )}
    >
      <div className="text-center space-y-2">
        <ShieldCheck className="mx-auto h-8 w-8 text-trust" />
        <h1 className="font-primary text-xl font-bold text-ink">Two-step sign-in</h1>
        <p className="font-secondary text-sm text-ink/70">
          {useRecovery
            ? "Enter one of the recovery codes you saved when you turned on two-step sign-in."
            : "Enter the 6-digit code from your authenticator app."}
        </p>
      </div>

      <input
        value={code}
        onChange={(e) =>
          setCode(useRecovery ? e.target.value.toUpperCase().slice(0, 9) : e.target.value.replace(/\D/g, "").slice(0, 6))
        }
        inputMode={useRecovery ? "text" : "numeric"}
        autoComplete="one-time-code"
        autoFocus
        aria-label={useRecovery ? "Recovery code" : "Authenticator code"}
        placeholder={useRecovery ? "ABCD-EFGH" : "000000"}
        className="w-full h-12 px-3 border border-ink/15 bg-surface rounded-ui text-center text-lg font-mono tracking-[0.3em] text-ink focus:outline-none focus:border-ink"
      />

      {error && (
        <div role="alert" className="space-y-1 text-center">
          <p className="text-sm text-state-error-strong">{error}</p>
          {!useRecovery && /isn't valid/i.test(error) && (
            <p className="text-xs text-ink/60">
              Codes change every 30 seconds. If they keep failing, set your phone&apos;s date and time to automatic.
            </p>
          )}
        </div>
      )}

      <button
        type="submit"
        disabled={!valid || isSubmitting}
        className="w-full h-11 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider font-bold"
      >
        {isSubmitting ? "Checking..." : "Verify and sign in"}
      </button>

      <div className="flex justify-between text-xs font-secondary">
        <button
          type="button"
          onClick={() => {
            setUseRecovery((v) => !v);
            setCode("");
            setError(null);
          }}
          className="underline text-ink/70 hover:text-accent-orange"
        >
          {useRecovery ? "Use authenticator code" : "Use a recovery code"}
        </button>
        <button type="button" onClick={onCancel} className="underline text-ink/70 hover:text-accent-orange">
          Back to sign in
        </button>
      </div>

      <div className="pt-3 border-t border-ink-faint text-center">
        <button
          type="button"
          onClick={() => setRecovering(true)}
          className="text-xs font-secondary underline text-ink/60 hover:text-accent-orange"
        >
          Lost your authenticator and recovery codes?
        </button>
      </div>
    </form>
  );
}
