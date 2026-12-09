"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Copy, KeyRound, Lock, Smartphone } from "lucide-react";
import { cn } from "@/lib/utils";
import { authApi, securityApi } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";
import { ChangePasswordForm } from "@/components/settings/ChangePasswordForm";
import { GoogleLink, SignedInDevices } from "@/components/settings/SignInPanels";

/**
 * SecuritySettings (Settings & Profile)
 *
 * - Two-step sign-in with an authenticator app (Google Authenticator, Authy,
 *   1Password...). When on, sign-in and payouts ask for a 6-digit code.
 * - Inactivity lock: the backend ends sessions after 30 minutes idle.
 * - Sign in with Google (link a Google account) and the signed-in devices.
 * Both are stored and enforced by the backend.
 */

export interface SecuritySettingsProps {
  className?: string;
}

type TwoFactorStep =
  | { kind: "idle" }
  | { kind: "setup"; secret: string; qr: string }
  | { kind: "recovery"; codes: string[] }
  | { kind: "disable" };

const codeInputClass =
  "w-36 h-10 px-3 border border-ink/15 bg-surface rounded-ui text-center font-mono tracking-[0.25em] text-sm text-ink focus:outline-none focus:border-ink";

function Toggle({ on, disabled, onClick, label }: { on: boolean; disabled?: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed",
        on ? "bg-trust" : "bg-ink/25"
      )}
    >
      <span
        className={cn(
          "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-surface shadow-xs transition duration-200 ease-in-out",
          on ? "translate-x-5" : "translate-x-0"
        )}
      />
    </button>
  );
}

export function SecuritySettings({ className }: SecuritySettingsProps) {
  const { refreshUser } = useAuth();
  const [loaded, setLoaded] = useState(false);
  const [twoFactorOn, setTwoFactorOn] = useState(false);
  const [idleLockOn, setIdleLockOn] = useState(false);
  const [googleLinked, setGoogleLinked] = useState(false);
  const [facebookLinked, setFacebookLinked] = useState(false);
  const [passwordUnset, setPasswordUnset] = useState(false);
  const [step, setStep] = useState<TwoFactorStep>({ kind: "idle" });
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void authApi.getMe().then((res) => {
      if (cancelled || !res.ok || !res.data) return;
      setTwoFactorOn(Boolean(res.data.twoFactorEnabled));
      setIdleLockOn(Boolean(res.data.sessionIdleLock));
      setGoogleLinked(Boolean(res.data.googleLinked));
      setFacebookLinked(Boolean(res.data.facebookLinked));
      setPasswordUnset(Boolean(res.data.passwordUnset));
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const reset = () => {
    setStep({ kind: "idle" });
    setCode("");
    setError(null);
  };

  const startSetup = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await securityApi.beginTwoFactorSetup();
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "Couldn't start setup. Try again.");
      return;
    }
    const qr = await QRCode.toDataURL(res.data.otpauthUrl, { margin: 1, width: 200 });
    setStep({ kind: "setup", secret: res.data.secret, qr });
  };

  const confirmSetup = async () => {
    setBusy(true);
    setError(null);
    const res = await securityApi.enableTwoFactor(code);
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "That code didn't work.");
      return;
    }
    setTwoFactorOn(true);
    setCode("");
    setStep({ kind: "recovery", codes: res.data.recoveryCodes });
    void refreshUser();
  };

  const confirmDisable = async () => {
    setBusy(true);
    setError(null);
    const res = await securityApi.disableTwoFactor(code);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "That code didn't work.");
      return;
    }
    setTwoFactorOn(false);
    reset();
    setNotice("Two-step sign-in is off.");
    void refreshUser();
  };

  const toggleIdleLock = async () => {
    const next = !idleLockOn;
    setIdleLockOn(next);
    setError(null);
    const res = await securityApi.setSessionIdleLock(next);
    if (!res.ok) {
      setIdleLockOn(!next);
      setError(res.error || "Couldn't save that setting.");
    }
  };

  return (
    <div className={cn("border border-ink-faint bg-surface p-6 space-y-6 rounded-card", className)}>
      <div className="pb-4 border-b border-ink-faint">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-ink" />
          <h3 className="font-primary text-base font-bold text-ink tracking-[-0.03em]">Security & Sign-in</h3>
        </div>
        <p className="font-secondary text-xs text-ink/65 mt-1">
          Protect your account and escrow balance.
        </p>
      </div>

      {loaded ? (
        <ChangePasswordForm
          passwordUnset={passwordUnset}
          signInWith={[googleLinked && "Google", facebookLinked && "Facebook"].filter(Boolean).join(" or ") || undefined}
          onPasswordSet={() => setPasswordUnset(false)}
        />
      ) : (
        <ChangePasswordForm />
      )}

      {/* Two-step sign-in */}
      <div className="border border-ink-faint bg-paper p-4 space-y-4 rounded-card">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 items-center justify-center bg-surface border border-ink-faint text-ink shrink-0 mt-0.5 rounded-ui">
              <Smartphone className="h-4 w-4" />
            </div>
            <div>
              <div className="font-primary text-xs font-bold text-ink">
                Two-step sign-in {twoFactorOn && <span className="text-trust-strong">· On</span>}
              </div>
              <div className="font-secondary text-meta text-ink/65 leading-relaxed">
                Ask for a code from an authenticator app when you sign in and when you withdraw.
              </div>
            </div>
          </div>
          <Toggle
            on={twoFactorOn}
            disabled={!loaded || busy || step.kind !== "idle"}
            label="Two-step sign-in"
            onClick={() => {
              setNotice(null);
              if (twoFactorOn) setStep({ kind: "disable" });
              else void startSetup();
            }}
          />
        </div>

        {step.kind === "setup" && (
          <div className="border-t border-ink-faint pt-4 space-y-3">
            <p className="font-secondary text-xs text-ink/80">
              1. Scan this with your authenticator app (Google Authenticator, Authy, 1Password…).
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element -- generated data: URL */}
            <img src={step.qr} alt="QR code for your authenticator app" width={160} height={160} className="border border-ink-faint bg-white p-1" />
            <p className="font-secondary text-meta text-ink/60">
              Can&apos;t scan? Enter this key instead:{" "}
              <code className="font-mono text-ink break-all">{step.secret.match(/.{1,4}/g)?.join(" ")}</code>
            </p>
            <p className="font-secondary text-xs text-ink/80">2. Enter the 6-digit code the app shows.</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-label="Authenticator code"
                placeholder="000000"
                className={codeInputClass}
              />
              <button
                type="button"
                disabled={code.length !== 6 || busy}
                onClick={() => void confirmSetup()}
                className="h-10 px-5 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider font-bold"
              >
                Turn on
              </button>
              <button type="button" onClick={reset} className="h-10 px-3 text-xs underline text-ink/70">
                Cancel
              </button>
            </div>
          </div>
        )}

        {step.kind === "recovery" && (
          <div className="border-t border-ink-faint pt-4 space-y-3">
            <p className="font-primary text-xs font-bold text-ink">Two-step sign-in is on. Save these recovery codes.</p>
            <p className="font-secondary text-meta text-ink/70">
              Each works once if you lose your phone. They won&apos;t be shown again.
            </p>
            <ul className="grid grid-cols-2 gap-1 font-mono text-sm text-ink bg-surface border border-ink-faint p-3 rounded-ui">
              {step.codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(step.codes.join("\n"));
                  setNotice("Recovery codes copied.");
                }}
                className="h-9 px-4 rounded-full border border-ink/20 hover:border-ink text-xs font-mono uppercase tracking-wider font-bold inline-flex items-center gap-1.5"
              >
                <Copy className="h-3.5 w-3.5" /> Copy
              </button>
              <button
                type="button"
                onClick={reset}
                className="h-9 px-4 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold"
              >
                I&apos;ve saved them
              </button>
            </div>
          </div>
        )}

        {step.kind === "disable" && (
          <div className="border-t border-ink-faint pt-4 space-y-2">
            <p className="font-secondary text-xs text-ink/80">
              To turn it off, enter a code from your authenticator app (or a recovery code).
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 9))}
                autoComplete="one-time-code"
                aria-label="Authenticator or recovery code"
                placeholder="000000"
                className={codeInputClass}
              />
              <button
                type="button"
                disabled={code.length < 6 || busy}
                onClick={() => void confirmDisable()}
                className="h-10 px-5 rounded-full bg-state-error-strong disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider font-bold"
              >
                Turn off
              </button>
              <button type="button" onClick={reset} className="h-10 px-3 text-xs underline text-ink/70">
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {loaded && <GoogleLink linked={googleLinked} hasPassword={!passwordUnset} onLinked={() => setGoogleLinked(true)} />}

      <SignedInDevices />

      {/* Inactivity lock */}
      <div className="border border-ink-faint bg-paper p-4 flex items-center justify-between gap-4 rounded-card">
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 items-center justify-center bg-surface border border-ink-faint text-ink shrink-0 mt-0.5 rounded-ui">
            <Lock className="h-4 w-4" />
          </div>
          <div>
            <div className="font-primary text-xs font-bold text-ink">Sign out when inactive</div>
            <div className="font-secondary text-meta text-ink/65 leading-relaxed">
              End your session after 30 minutes without activity, on every device.
            </div>
          </div>
        </div>
        <Toggle on={idleLockOn} disabled={!loaded} label="Sign out when inactive" onClick={() => void toggleIdleLock()} />
      </div>

      {error && (
        <p role="alert" className="text-sm text-state-error-strong">
          {error}
        </p>
      )}
      {notice && <p className="text-sm text-trust-strong">{notice}</p>}
    </div>
  );
}

export default SecuritySettings;
