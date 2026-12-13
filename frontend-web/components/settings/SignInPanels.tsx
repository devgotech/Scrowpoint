"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Loader2, LogOut, Monitor, Smartphone } from "lucide-react";
import { ConfirmDialog, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { GoogleSignInButton } from "@/components/auth/GoogleSignInButton";
import { securityApi, type SignedInSessionDTO } from "@/lib/api";

/**
 * Settings > Security panels for how the account signs in:
 * - Signed-in devices: every browser or phone signed in to the account, with
 *   "Sign out" for one and "Sign out of all other devices".
 * - Google sign-in: link a Google account so it can sign in to this one.
 */

const when = (iso: string) => {
  const t = new Date(iso);
  const mins = Math.round((Date.now() - t.getTime()) / 60000);
  if (mins < 2) return "Active now";
  if (mins < 60) return `Active ${mins} minutes ago`;
  return `Active ${t.toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}`;
};

const signedIn = (iso: string) =>
  new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });

const isPhone = (device: string) => /android|iphone|ipad|phone/i.test(device);

const smallButton =
  "shrink-0 h-11 px-4 rounded-full border border-ink/20 bg-surface hover:border-ink disabled:opacity-50 text-sm font-semibold text-ink transition-colors";

/** Other devices listed before "Show all". */
const DEVICES_SHOWN = 3;

/** The IP without its port ("10.24.90.231:50674" → "10.24.90.231"); hides local ones. */
function ipOf(raw?: string): string {
  if (!raw) return "";
  const v6 = raw.match(/^\[(.+)\](?::\d+)?$/);
  const ip = v6 ? v6[1] : raw.replace(/:\d+$/, "");
  return ip === "::1" || ip === "127.0.0.1" ? "" : ip;
}

function DeviceRow({ s, action }: { s: SignedInSessionDTO; action?: React.ReactNode }) {
  const Icon = isPhone(s.device) ? Smartphone : Monitor;
  const ip = ipOf(s.ipAddress);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink-medium" aria-hidden="true">
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
          <span>{s.device || "Unknown browser"}</span>
          {s.current && <span className="rounded-full bg-trust/15 px-2 py-0.5 text-xs font-medium text-trust-strong">This device</span>}
        </p>
        <p className="text-sm text-ink-medium">
          {s.current ? "Active now" : when(s.lastActiveAt)}
          <span aria-hidden="true"> · </span>
          <span className="whitespace-nowrap">Signed in {signedIn(s.signedInAt)}</span>
          {ip && (
            <>
              <span aria-hidden="true"> · </span>
              <span className="font-mono text-xs" translate="no">
                {ip}
              </span>
            </>
          )}
        </p>
      </div>
      {action && <div className="ml-[3.25rem] sm:ml-0">{action}</div>}
    </li>
  );
}

export function SignedInDevices() {
  const [sessions, setSessions] = useState<SignedInSessionDTO[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    const res = await securityApi.sessions();
    if (res.ok && res.data) setSessions(res.data);
    else setError(res.error || "Couldn't load your devices.");
  }, []);

  useEffect(() => {
    let cancelled = false;
    void securityApi.sessions().then((res) => {
      if (cancelled) return;
      if (res.ok && res.data) setSessions(res.data);
      else setError(res.error || "Couldn't load your devices.");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const end = async (id: string) => {
    setBusy(id);
    setError(null);
    setNotice(null);
    const res = await securityApi.endSession(id);
    setBusy(null);
    if (!res.ok) {
      setError(res.error || "Couldn't sign that device out.");
      return;
    }
    setNotice("That device is signed out.");
    void load();
  };

  const endOthers = async () => {
    setError(null);
    setNotice(null);
    const res = await securityApi.endOtherSessions();
    if (!res.ok) throw new Error(res.error || "Couldn't sign the other devices out.");
    setNotice("Every other device is signed out.");
    void load();
  };

  const current = sessions?.find((s) => s.current);
  const others = sessions?.filter((s) => !s.current) ?? [];
  const shown = showAll ? others : others.slice(0, DEVICES_SHOWN);

  return (
    <div className="space-y-4 rounded-card border border-ink-faint bg-paper p-3 sm:p-5">
      <div>
        <p className="font-medium">Signed-in devices</p>
        <p className="mt-0.5 text-sm text-ink-medium">
          Where your account is signed in. If you don&apos;t recognise one, sign it out and change your password.
        </p>
      </div>

      {sessions === null && !error ? (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-medium">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading your devices…
        </p>
      ) : (
        <>
          {current && (
            <ul className="rounded-ui border border-ink-faint bg-surface px-3">
              <DeviceRow s={current} />
            </ul>
          )}

          {others.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-ink-medium">
                Other devices <span className="tabular-nums">({others.length})</span>
              </p>
              <ul className="divide-y divide-ink-faint rounded-ui border border-ink-faint bg-surface px-3">
                {shown.map((s) => (
                  <DeviceRow
                    key={s.id}
                    s={s}
                    action={
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void end(s.id)}
                        className={smallButton}
                        aria-label={`Sign out ${s.device || "this device"}`}
                      >
                        {busy === s.id ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : "Sign out"}
                      </button>
                    }
                  />
                ))}
              </ul>
              {others.length > DEVICES_SHOWN && (
                <button
                  type="button"
                  onClick={() => setShowAll((v) => !v)}
                  aria-expanded={showAll}
                  className="min-h-11 text-sm font-medium text-ink underline underline-offset-4"
                >
                  {showAll ? "Show fewer" : `Show all ${others.length} other devices`}
                </button>
              )}
            </div>
          )}

          {others.length === 0 && sessions && <p className="text-sm text-ink-medium">You&apos;re not signed in anywhere else.</p>}

          {others.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmAll(true)}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-state-error-strong/40 px-5 text-sm font-semibold text-state-error-strong hover:bg-state-error/10"
            >
              <LogOut className="size-4" aria-hidden="true" />
              Sign out of all other devices
            </button>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title={others.length === 1 ? "Sign out the other device?" : `Sign out all ${others.length} other devices?`}
        description="They'll need your password to sign in again. This device stays signed in."
        confirmLabel="Sign them out"
        tone="danger"
        onConfirm={endOthers}
      />

      {error && (
        <p role="alert" className="text-sm text-state-error-strong">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-trust-strong">
          {notice}
        </p>
      )}
    </div>
  );
}

type GoogleStatus = NonNullable<Awaited<ReturnType<typeof securityApi.googleLinkStatus>>["data"]>;

const dialogInput =
  "w-full h-11 px-3 border border-ink-faint bg-surface text-base text-ink focus:outline-none focus:border-ink rounded-ui";

/**
 * The Google row in Settings: "Not linked" with Link Google account, or
 * "Linked as a...@gmail.com" with Unlink. Both open a confirm step that asks
 * for the password (and the two-step code, if it's on). The server enforces
 * all of it: only a Google account with the same email can be linked.
 */
export function GoogleLink() {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [mode, setMode] = useState<"link" | "unlink" | null>(null);
  const [password, setPassword] = useState("");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void securityApi.googleLinkStatus().then((res) => {
      if (!cancelled && res.ok && res.data) setStatus(res.data);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!status) return null;
  const linked = status.linked;

  const close = () => {
    setMode(null);
    setPassword("");
    setTwoFactorCode("");
    setError(null);
  };

  const refresh = async () => {
    const res = await securityApi.googleLinkStatus();
    if (res.ok && res.data) setStatus(res.data);
  };

  const proof = () => ({
    ...(status.needsPassword ? { password } : {}),
    ...(status.needsTwoFactor ? { twoFactorCode: twoFactorCode.trim() } : {}),
  });

  const proofMissing =
    (status.needsPassword && !password) || (status.needsTwoFactor && !twoFactorCode.trim());

  const link = async (credential: string) => {
    setBusy(true);
    setError(null);
    const res = await securityApi.linkGoogle(credential, proof());
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Couldn't link that Google account.");
      return;
    }
    close();
    setNotice("Google is linked. You can now sign in with it.");
    await refresh();
  };

  const unlink = async () => {
    setBusy(true);
    setError(null);
    const res = await securityApi.unlinkGoogle(proof());
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Couldn't unlink Google.");
      return;
    }
    close();
    setNotice("Google is unlinked. You can't sign in with it any more.");
    await refresh();
  };

  const confirmFields = (
    <>
      {status.needsPassword && (
        <div className="space-y-1">
          <label htmlFor="google-confirm-password" className="text-sm font-medium text-ink">
            Your password
          </label>
          <input
            id="google-confirm-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={dialogInput}
          />
        </div>
      )}
      {status.needsTwoFactor && (
        <div className="space-y-1">
          <label htmlFor="google-confirm-code" className="text-sm font-medium text-ink">
            Two-step code
          </label>
          <input
            id="google-confirm-code"
            inputMode="text"
            autoComplete="one-time-code"
            value={twoFactorCode}
            onChange={(e) => setTwoFactorCode(e.target.value)}
            className={`${dialogInput} w-44 font-mono tracking-[0.15em]`}
          />
          <p className="text-xs text-ink-medium">From your authenticator app, or a recovery code.</p>
        </div>
      )}
    </>
  );

  return (
    <div className="space-y-3 rounded-card border border-ink-faint bg-paper p-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-ui border border-ink-faint bg-surface" aria-hidden="true">
            <GoogleMark />
          </span>
          <div>
            <p className="flex flex-wrap items-center gap-2 font-medium">
              Google
              {linked ? (
                <span className="rounded-full bg-trust/15 px-2 py-0.5 text-xs font-medium text-trust-strong">Linked</span>
              ) : (
                <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-medium text-ink-medium">Not linked</span>
              )}
            </p>
            <p className="mt-0.5 text-sm text-ink-medium">
              {linked
                ? status.email
                  ? `Linked as ${status.email}.${status.canUnlink ? "" : " Set a password to be able to unlink it."}`
                  : `A Google account is linked.${status.canUnlink ? "" : " Set a password to be able to unlink it."}`
                : "Not linked. Link the Google account that has the same email as this account."}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setNotice(null);
            setMode(linked ? "unlink" : "link");
          }}
          className={smallButton}
        >
          {linked ? "Unlink" : "Link Google account"}
        </button>
      </div>

      {notice && (
        <p role="status" className="text-sm text-trust-strong">
          {notice}
        </p>
      )}

      <Dialog open={mode !== null} onOpenChange={(next) => !busy && !next && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{mode === "unlink" ? "Unlink Google?" : "Link your Google account"}</DialogTitle>
            <DialogDescription>
              {mode === "unlink"
                ? "Google will stop working for sign-in. You'll keep signing in with your password. We'll email you to confirm."
                : "Confirm it's you, then choose your Google account. It must use the same email as this account. We'll email you to confirm."}
            </DialogDescription>
          </DialogHeader>

          {mode === "unlink" && !status.canUnlink ? (
            <p role="alert" className="text-sm text-state-error-strong">
              Google is the only way you can sign in. Set a password first, then unlink Google.
            </p>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (mode === "unlink" && !proofMissing) void unlink();
              }}
            >
              {confirmFields}
              {mode === "link" && (
                <div className="flex justify-center py-1">
                  <GoogleSignInButton
                    mode="link"
                    disabled={busy || proofMissing}
                    onCredential={(c) => void link(c)}
                    onError={setError}
                    fallback={<p className="text-sm text-ink-medium">Google sign-in isn&apos;t available right now. Try again later.</p>}
                    className="w-full max-w-xs"
                  />
                </div>
              )}
              {mode === "unlink" && (
                <button type="submit" disabled={busy || proofMissing} className={smallButton}>
                  {busy ? "Unlinking…" : "Unlink Google"}
                </button>
              )}
            </form>
          )}

          {busy && mode === "link" && (
            <p role="status" className="flex items-center justify-center gap-2 text-sm text-ink-medium">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Linking…
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-state-error-strong">
              {error}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4">
      <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.66-.22-2.45H12v4.63h6.46a5.52 5.52 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.56-5.17 3.56-8.81z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.8.14-1.57.38-2.29v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4.01-3.1z" />
      <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4.01 3.1C6.23 6.86 8.88 4.75 12 4.75z" />
    </svg>
  );
}
