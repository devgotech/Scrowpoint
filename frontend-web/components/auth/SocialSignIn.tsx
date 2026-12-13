"use client";

import { useState } from "react";
import { GoogleSignInButton } from "@/components/auth/GoogleSignInButton";
import { FacebookSignInButton } from "@/components/auth/FacebookSignInButton";
import type { SignInMethod } from "@/lib/lastSignIn";

/** Marks the way this browser signed in last time. */
export function LastUsedBadge({ id }: { id: string }) {
  return (
    <div className="mb-1.5 flex justify-end">
      <span
        id={id}
        className="rounded-full border border-trust-strong/40 bg-surface px-2.5 py-0.5 font-secondary text-xs font-medium text-trust-strong"
      >
        Last used
      </span>
    </div>
  );
}

function FacebookLogo() {
  return (
    <svg className="size-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#1877F2"
        d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073Z"
      />
    </svg>
  );
}

/**
 * Google and Facebook, each shown only where it's set up on the API, with an
 * "or" line above them when at least one is.
 */
export function SocialSignIn({
  mode,
  disabled,
  lastUsed,
  onGoogle,
  onFacebook,
  onError,
}: {
  mode: "login" | "register";
  disabled: boolean;
  lastUsed: SignInMethod | null;
  onGoogle: (credential: string) => void;
  onFacebook: (accessToken: string) => void;
  onError: (message: string) => void;
}) {
  const [available, setAvailable] = useState({ google: false, facebook: false });
  const any = available.google || available.facebook;

  return (
    <div className="flex flex-col gap-3">
      <div className={any ? "flex items-center gap-3 font-secondary text-sm text-ink-medium" : "hidden"}>
        <div className="h-px flex-1 bg-ink-faint" />
        or
        <div className="h-px flex-1 bg-ink-faint" />
      </div>
      <div>
        {lastUsed === "google" && available.google && <LastUsedBadge id="last-used-google" />}
        <GoogleSignInButton
          mode={mode}
          disabled={disabled}
          onCredential={onGoogle}
          onError={onError}
          onAvailabilityChange={(google) => setAvailable((s) => (s.google === google ? s : { ...s, google }))}
        />
      </div>
      <div>
        {lastUsed === "facebook" && available.facebook && <LastUsedBadge id="last-used-facebook" />}
        <FacebookSignInButton
          disabled={disabled}
          onAccessToken={onFacebook}
          onError={onError}
          onAvailabilityChange={(facebook) => setAvailable((s) => (s.facebook === facebook ? s : { ...s, facebook }))}
          className="flex h-11 w-full items-center justify-center gap-2.5 rounded-full border border-ink/50 bg-surface px-4 font-secondary text-sm font-semibold text-ink transition-colors hover:border-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
        >
          <FacebookLogo />
          <span>Continue with Facebook</span>
        </FacebookSignInButton>
      </div>
    </div>
  );
}
