"use client";

import React, { useState } from "react";
import { securityApi, type AuthUserDTO } from "@/lib/api";

/**
 * Change the sign-in email: a code goes to the current address (proves it's
 * you) and another to the new one (proves you own it). Accounts with two-step
 * sign-in also enter an authenticator code.
 */
export function EmailChangePanel({
  currentEmail,
  onChanged,
  onCancel,
}: {
  currentEmail: string;
  onChanged: (user: AuthUserDTO) => void;
  onCancel: () => void;
}) {
  const [newEmail, setNewEmail] = useState("");
  const [sent, setSent] = useState<{ twoFactorRequired: boolean; preview?: string } | null>(null);
  const [currentCode, setCurrentCode] = useState("");
  const [newCode, setNewCode] = useState("");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const input =
    "w-full h-10 px-3 border border-ink/15 bg-surface text-xs font-secondary text-ink focus:border-ink outline-none rounded-ui";
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 6);

  const sendCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await securityApi.requestEmailChange(newEmail.trim());
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "Couldn't send the codes. Try again.");
      return;
    }
    const preview =
      res.data.currentCodePreview && res.data.newCodePreview
        ? `Development preview — current: ${res.data.currentCodePreview}, new: ${res.data.newCodePreview}`
        : undefined;
    setSent({ twoFactorRequired: res.data.twoFactorRequired, preview });
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await securityApi.confirmEmailChange({
      currentCode,
      newCode,
      ...(sent?.twoFactorRequired ? { twoFactorCode } : {}),
    });
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "Couldn't change your email.");
      if (/start the email change again/i.test(res.error || "")) setSent(null);
      return;
    }
    onChanged(res.data);
  };

  return (
    <div className="mt-2 border border-ink-faint bg-paper p-4 space-y-3 rounded-card">
      {!sent ? (
        <form onSubmit={sendCodes} className="space-y-2">
          <label htmlFor="new-email" className="label block">
            New email address
          </label>
          <input
            id="new-email"
            type="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            autoComplete="email"
            className={input}
          />
          <p className="font-secondary text-meta text-ink/60">
            We&apos;ll send a code to {currentEmail} and another to the new address.
          </p>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || !newEmail.includes("@")}
              className="h-9 px-4 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider font-bold"
            >
              {busy ? "Sending..." : "Send codes"}
            </button>
            <button type="button" onClick={onCancel} className="h-9 px-3 text-xs underline text-ink/70">
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={confirm} className="space-y-2">
          <p className="font-secondary text-xs text-ink/80">
            Enter the codes we sent. They expire in 10 minutes.
          </p>
          {sent.preview && <p className="font-mono text-meta text-ink/60">{sent.preview}</p>}
          <label className="block space-y-1">
            <span className="label">Code sent to {currentEmail}</span>
            <input value={currentCode} onChange={(e) => setCurrentCode(digits(e.target.value))} inputMode="numeric" className={input} />
          </label>
          <label className="block space-y-1">
            <span className="label">Code sent to {newEmail.trim()}</span>
            <input value={newCode} onChange={(e) => setNewCode(digits(e.target.value))} inputMode="numeric" className={input} />
          </label>
          {sent.twoFactorRequired && (
            <label className="block space-y-1">
              <span className="label">Authenticator code</span>
              <input
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value.toUpperCase().slice(0, 9))}
                autoComplete="one-time-code"
                className={input}
              />
            </label>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || currentCode.length !== 6 || newCode.length !== 6 || (sent.twoFactorRequired && twoFactorCode.length < 6)}
              className="h-9 px-4 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider font-bold"
            >
              {busy ? "Changing..." : "Change email"}
            </button>
            <button type="button" onClick={onCancel} className="h-9 px-3 text-xs underline text-ink/70">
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
