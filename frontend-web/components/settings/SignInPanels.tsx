"use client";

import { InfoTip } from "@/components/ui/info-tip";
import React, { useCallback, useEffect, useState } from "react";
import { Loader2, Monitor, Smartphone } from "lucide-react";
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

/** Devices listed before "Show all"; the current one sorts first. */
const DEVICES_SHOWN = 3;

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
    setBusy("all");
    setError(null);
    setNotice(null);
    const res = await securityApi.endOtherSessions();
    setBusy(null);
    setConfirmAll(false);
    if (!res.ok) {
      setError(res.error || "Couldn't sign the other devices out.");
      return;
    }
    setNotice("Every other device is signed out.");
    void load();
  };

  const others = sessions?.filter((s) => !s.current).length ?? 0;

  return (
    <div className="border border-ink-faint bg-paper p-4 space-y-3 rounded-card">
      <div>
        <div className="font-primary text-xs font-bold text-ink">Signed-in devices</div>
        <div className="font-secondary text-meta text-ink/65 leading-relaxed">
          Where your account is signed in. If you don&apos;t recognise one, sign it out and change your password.
        </div>
      </div>

      {sessions === null && !error ? (
        <div className="flex items-center gap-2 text-meta text-ink/60">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading
        </div>
      ) : (
        <ul className="divide-y divide-ink-faint border border-ink-faint bg-surface rounded-ui">
          {(sessions ?? []).slice(0, showAll ? undefined : DEVICES_SHOWN).map((s) => {
            const Icon = isPhone(s.device) ? Smartphone : Monitor;
            return (
              <li key={s.id} className="flex items-center gap-3 p-3">
                <Icon className="h-4 w-4 shrink-0 text-ink/70" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="font-primary text-xs font-bold text-ink truncate">
                    {s.device || "Unknown browser"}
                    {s.current && (
                      <span className="ml-2 rounded-full bg-trust/15 px-2 py-0.5 font-mono text-caption uppercase tracking-wider text-trust-strong">
                        This device
                      </span>
                    )}
                  </div>
                  <div className="font-secondary text-meta text-ink/60 truncate">
                    {s.current ? "Active now" : when(s.lastActiveAt)} · Signed in {signedIn(s.signedInAt)}
                    {s.ipAddress ? ` · ${s.ipAddress}` : ""}
                  </div>
                </div>
                {!s.current && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void end(s.id)}
                    className={smallButton}
                    aria-label={`Sign out ${s.device || "this device"}`}
                  >
                    {busy === s.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Sign out"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(sessions?.length ?? 0) > DEVICES_SHOWN && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className="min-h-11 text-sm font-medium text-ink underline underline-offset-4"
        >
          {showAll ? "Show fewer devices" : `Show all ${sessions?.length} devices`}
        </button>
      )}

      {others > 0 &&
        (confirmAll ? (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm signing out other devices">
            <span className="font-secondary text-meta text-ink">
              Sign out of {others === 1 ? "the other device" : `all ${others} other devices`}?
            </span>
            <button type="button" disabled={busy !== null} onClick={() => void endOthers()} className={smallButton}>
              {busy === "all" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Yes, sign them out"}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => setConfirmAll(false)} className={smallButton}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmAll(true)} className={smallButton}>
            Sign out of all other devices
          </button>
        ))}

      {error && (
        <p role="alert" className="text-meta text-state-error-strong">
          {error}
        </p>
      )}
      {notice && <p className="text-meta text-trust-strong">{notice}</p>}
    </div>
  );
}

export function GoogleLink({
  linked,
  hasPassword = true,
  onLinked,
}: {
  linked: boolean;
  /** False for Google and Facebook sign-ups that haven't set a password yet. */
  hasPassword?: boolean;
  onLinked: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);

  const link = async (credential: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await securityApi.linkGoogle(credential);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Couldn't link that Google account.");
      return;
    }
    setChanging(false);
    setNotice("Google is linked. You can now sign in with it.");
    onLinked();
  };

  if (!available && !linked) return null;

  const showButton = !linked || changing;

  return (
    <div className="border border-ink-faint bg-paper p-4 space-y-3 rounded-card">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="font-primary text-xs font-bold text-ink">Sign in with Google</div>
          <div className="font-secondary text-meta text-ink/65 leading-relaxed">
            {linked
              ? hasPassword
                ? "A Google account is linked, so you can sign in with Google as well as your password."
                : "A Google account is linked. It's how you sign in until you set a password."
              : (
                <>
                  Link your Google account to sign in with Google as well as your password.
                  <InfoTip label="Which Google account?" className="ml-0.5 align-middle">
                    It can be a Google account with a different email from this one.
                  </InfoTip>
                </>
              )}
          </div>
        </div>
        {linked && !changing && (
          <button type="button" onClick={() => setChanging(true)} className={smallButton}>
            Change
          </button>
        )}
      </div>
      {showButton && (
        <div className="space-y-2">
          {linked && (
            <p className="font-secondary text-meta text-ink/70">
              Pick the Google account to link instead. The one linked now will no longer sign in.
            </p>
          )}
          <GoogleSignInButton
            mode="link"
            disabled={busy}
            onCredential={(c) => void link(c)}
            onError={setError}
            onAvailabilityChange={setAvailable}
            fallback={<p className="text-meta text-ink/60">Google sign-in isn&apos;t available right now.</p>}
            className="max-w-xs"
          />
          {linked && (
            <button type="button" onClick={() => setChanging(false)} className={smallButton}>
              Cancel
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-meta text-state-error-strong">
          {error}
        </p>
      )}
      {notice && <p className="text-meta text-trust-strong">{notice}</p>}
    </div>
  );
}
