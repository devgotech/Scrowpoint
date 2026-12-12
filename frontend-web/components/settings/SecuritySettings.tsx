"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Download, Lock, ShieldCheck, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CopyButton, CopyIconButton } from "@/components/ui/copy-button";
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
  | { kind: "setup"; secret: string; qr: string; otpauthUrl: string }
  | { kind: "recovery"; codes: string[] }
  | { kind: "disable" };

const codeInputClass =
  "w-44 h-12 px-3 border border-ink/20 bg-surface rounded-ui text-center font-mono tracking-[0.25em] text-lg text-ink focus:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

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
    setStep({ kind: "setup", secret: res.data.secret, qr, otpauthUrl: res.data.otpauthUrl });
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
    <div className={cn("border border-ink-faint bg-surface p-4 sm:p-6 space-y-4 sm:space-y-6 rounded-card", className)}>
      <p className="text-sm text-ink-medium">How you sign in, and the checks that keep your account and your money safe.</p>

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
              <div className="font-medium text-ink">
                Two-step sign-in {twoFactorOn && <span className="text-trust-strong">· On</span>}
              </div>
              <div className="text-sm text-ink-medium">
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
          <div className="space-y-5 border-t border-ink-faint pt-4">
            <p className="font-medium">Set up two-step sign-in</p>
            <ol className="space-y-5">
              <li className="space-y-3">
                <StepLabel n={1}>Add Scrowpoint to your authenticator app</StepLabel>
                <p className="text-sm text-ink-medium">
                  Use an app like Google Authenticator, Microsoft Authenticator or 1Password.
                </p>
                {/* On a phone the code can't be scanned from its own screen: open the app instead. */}
                <a
                  href={step.otpauthUrl}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-surface hover:bg-accent-orange lg:hidden"
                >
                  <Smartphone className="size-4" aria-hidden="true" />
                  Open in authenticator app
                </a>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  {/* A QR code needs a white quiet zone to scan, so this stays white in both themes. */}
                  {/* eslint-disable-next-line @next/next/no-img-element -- generated data: URL */}
                  <img
                    src={step.qr}
                    alt="QR code to scan with your authenticator app"
                    width={168}
                    height={168}
                    className="size-42 shrink-0 rounded-ui border border-ink-faint bg-white p-2 max-lg:hidden"
                  />
                  <div className="min-w-0 space-y-1.5">
                    <p className="text-sm text-ink-medium">
                      <span className="lg:hidden">Or enter this setup key in the app:</span>
                      <span className="max-lg:hidden">Scan the code, or enter this setup key in the app:</span>
                    </p>
                    <div className="flex items-center gap-2 rounded-ui border border-ink-faint bg-surface py-1 pl-3 pr-3.5">
                      <code className="min-w-0 flex-1 font-mono text-sm leading-6 tracking-wide text-ink" translate="no">
                        {step.secret.match(/.{1,4}/g)?.join(" ")}
                      </code>
                      <CopyIconButton text={step.secret} label="Copy setup key" />
                    </div>
                  </div>
                </div>
              </li>
              <li className="space-y-3">
                <StepLabel n={2}>Enter the 6-digit code the app shows</StepLabel>
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (code.length === 6 && !busy) void confirmSetup();
                  }}
                >
                  <input
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                      setError(null);
                    }}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    aria-label="6-digit code from your authenticator app"
                    placeholder="000000"
                    className={codeInputClass}
                  />
                  <Button type="submit" disabled={code.length !== 6} loading={busy}>
                    Turn on
                  </Button>
                  <Button type="button" variant="ghost" onClick={reset} disabled={busy}>
                    Cancel
                  </Button>
                </form>
              </li>
            </ol>
          </div>
        )}

        {step.kind === "recovery" && (
          <div className="space-y-3 border-t border-ink-faint pt-4" role="status">
            <p className="flex items-center gap-2 font-medium text-trust-strong">
              <ShieldCheck className="size-5" aria-hidden="true" />
              Two-step sign-in is on
            </p>
            <div className="space-y-3 rounded-ui border border-state-warning/40 bg-state-warning/10 p-4">
              <p className="font-medium">Save your recovery codes</p>
              <p className="text-sm text-ink-medium">
                If you lose your phone, each code signs you in once. Keep them somewhere safe, like a password manager. You
                won&apos;t see them again.
              </p>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-ui border border-ink-faint bg-surface p-3 font-mono text-sm text-ink" translate="no">
                {step.codes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={step.codes.join("\n")} label="Copy codes" srLabel="Copy recovery codes" size="md" />
                <Button
                  variant="secondary"
                  leadingIcon={<Download aria-hidden="true" />}
                  onClick={() => {
                    const blob = new Blob([`Scrowpoint recovery codes\n\n${step.codes.join("\n")}\n`], { type: "text/plain" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "scrowpoint-recovery-codes.txt";
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  Download
                </Button>
              </div>
            </div>
            <Button onClick={reset}>I&apos;ve saved them</Button>
          </div>
        )}

        {step.kind === "disable" && (
          <div className="space-y-3 border-t border-ink-faint pt-4">
            <p className="font-medium">Turn off two-step sign-in?</p>
            <p className="text-sm text-ink-medium">
              Your account will only need your password. Enter a code from your authenticator app, or one of your recovery codes.
            </p>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length >= 6 && !busy) void confirmDisable();
              }}
            >
              <input
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.toUpperCase().replace(/\s+/g, "").slice(0, 9));
                  setError(null);
                }}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                aria-label="Authenticator or recovery code"
                placeholder="000000"
                className={codeInputClass}
              />
              <Button type="submit" variant="danger" disabled={code.length < 6} loading={busy}>
                Turn off
              </Button>
              <Button type="button" variant="ghost" onClick={reset} disabled={busy}>
                Keep it on
              </Button>
            </form>
          </div>
        )}
      </div>

      {loaded && <GoogleLink />}

      <SignedInDevices />

      {/* Inactivity lock */}
      <div className="border border-ink-faint bg-paper p-4 flex items-center justify-between gap-4 rounded-card">
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 items-center justify-center bg-surface border border-ink-faint text-ink shrink-0 mt-0.5 rounded-ui">
            <Lock className="h-4 w-4" />
          </div>
          <div>
            <div className="font-medium text-ink">Sign out when inactive</div>
            <div className="text-sm text-ink-medium">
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

function StepLabel({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2.5 font-medium">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-semibold text-surface" aria-hidden="true">
        {n}
      </span>
      {children}
    </p>
  );
}
