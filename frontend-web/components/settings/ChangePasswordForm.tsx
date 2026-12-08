"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, KeyRound, Loader2 } from "lucide-react";
import { securityApi } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";

/** The API's limits (see AuthService.ChangePassword). */
const MIN_LENGTH = 8;
const MIN_STAFF_LENGTH = 12;
const MAX_LENGTH = 72;

const inputClass =
  "w-full h-10 border border-ink-faint bg-surface px-3 pr-10 text-sm text-ink focus:outline-none focus:border-ink rounded-ui";

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  visible,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  visible: boolean;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="font-primary text-xs font-bold text-ink">
        {label}
      </label>
      <input
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        maxLength={MAX_LENGTH}
        className={inputClass}
      />
    </div>
  );
}

/**
 * Change password: the current one, then the new one twice. Every other
 * device is signed out, and the account is emailed.
 */
export function ChangePasswordForm() {
  const { user } = useAuth();
  const staff = user?.role === "admin" || user?.role === "mediator" || user?.role === "support";
  const minLength = staff ? MIN_STAFF_LENGTH : MIN_LENGTH;

  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const reset = () => {
    setCurrent("");
    setNext("");
    setConfirm("");
    setVisible(false);
    setError(null);
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!current) {
      setError("Enter your current password.");
      return;
    }
    if (next.length < minLength) {
      setError(`Your new password needs at least ${minLength} characters.`);
      return;
    }
    if (next === current) {
      setError("Choose a password different from your current one.");
      return;
    }
    if (next !== confirm) {
      setError("The new passwords don't match.");
      return;
    }
    setBusy(true);
    const res = await securityApi.changePassword(current, next);
    setBusy(false);
    if (!res.ok) {
      const message = res.error || "Your password couldn't be changed. Please try again.";
      setError(message.charAt(0).toUpperCase() + message.slice(1) + (/[.!?]$/.test(message) ? "" : "."));
      return;
    }
    reset();
    setOpen(false);
    setDone(true);
  };

  return (
    <div className="border border-ink-faint bg-paper p-4 space-y-4 rounded-card">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 items-center justify-center bg-surface border border-ink-faint text-ink shrink-0 mt-0.5 rounded-ui">
            <KeyRound className="h-4 w-4" />
          </div>
          <div>
            <div className="font-primary text-xs font-bold text-ink">Password</div>
            <div className="font-secondary text-meta text-ink/65 leading-relaxed">
              Changing it signs you out on every other device.
            </div>
          </div>
        </div>
        {!open && (
          <button
            type="button"
            onClick={() => {
              setDone(false);
              setOpen(true);
            }}
            className="h-9 px-4 rounded-full border border-ink/20 hover:border-ink text-xs font-mono uppercase tracking-wider font-bold shrink-0"
          >
            Change
          </button>
        )}
      </div>

      {done && (
        <p role="status" className="text-sm text-trust-strong">
          Password changed. Other devices were signed out, and we&apos;ve emailed you to confirm.
        </p>
      )}

      {open && (
        <form onSubmit={(e) => void submit(e)} className="border-t border-ink-faint pt-4 space-y-3 max-w-sm" noValidate>
          {/* Lets password managers save the new password against this account. */}
          <input type="hidden" name="username" autoComplete="username" value={user?.email ?? ""} readOnly />
          <PasswordField
            id="current-password"
            label="Current password"
            value={current}
            onChange={setCurrent}
            autoComplete="current-password"
            visible={visible}
          />
          <PasswordField
            id="new-password"
            label="New password"
            value={next}
            onChange={setNext}
            autoComplete="new-password"
            visible={visible}
          />
          <p className="font-secondary text-meta text-ink/60">
            At least {minLength} characters. A longer phrase you don&apos;t use anywhere else is strongest.
          </p>
          <PasswordField
            id="confirm-password"
            label="New password again"
            value={confirm}
            onChange={setConfirm}
            autoComplete="new-password"
            visible={visible}
          />
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs text-ink/70 hover:text-ink"
          >
            {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {visible ? "Hide passwords" : "Show passwords"}
          </button>

          {error && (
            <p role="alert" className="text-sm text-state-error-strong">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-10 px-5 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider font-bold inline-flex items-center gap-2"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Change password
            </button>
            <button
              type="button"
              onClick={() => {
                reset();
                setOpen(false);
              }}
              className="h-10 px-3 text-xs underline text-ink/70"
            >
              Cancel
            </button>
          </div>
          <p className="font-secondary text-meta text-ink/60 leading-relaxed">
            Signed up with Google, or forgot your password?{" "}
            <Link href="/forgot-password" className="underline text-ink">
              Reset it by email
            </Link>{" "}
            instead.
          </p>
        </form>
      )}
    </div>
  );
}

export default ChangePasswordForm;
