"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { AuthCard, AuthHeading } from "@/components/auth/AuthCard";
import { Button } from "@/components/ui/button";
import { VERIFY_COPY } from "@/components/kyc/verifyContent";
import { kycApi, markAuthSession } from "@/lib/api";

const COPY = VERIFY_COPY.handoff;

type Outcome =
  | { kind: "opening" }
  // The code can't be used again: scan a new one.
  | { kind: "broken"; message: string }
  // The code wasn't spent (no connection, a server error, too many tries): the same one can go again.
  | { kind: "retryable"; message: string };

/**
 * Phone landing page for "Use your phone" on /verify-identity. Swaps the
 * single-use code from the QR link for a session that can only do the ID
 * check, then opens the verify page in phone mode. Public on purpose: the
 * phone isn't signed in yet. It sits in app/(auth) for the sign-in frame
 * only; that layout has no signed-in or signed-out rules, and the URL is
 * still /kyc-handoff.
 */
export default function KycHandoffPage() {
  const [outcome, setOutcome] = useState<Outcome>({ kind: "opening" });
  const [retrying, setRetrying] = useState(false);
  // The code is kept here, because the address bar loses it straight away.
  const codeRef = useRef<string | null>(null);
  const started = useRef(false);
  const alive = useRef(true);

  const redeem = useCallback(async (code: string): Promise<Outcome | null> => {
    const res = await kycApi.redeemHandoff(code);
    if (res.ok && res.data?.token) {
      // The backend set the httpOnly session cookie for this phone. A full
      // load lets the app read the signed-in user from it.
      markAuthSession();
      window.location.replace("/verify-identity?device=phone");
      return null;
    }
    if (res.status === 401) return { kind: "broken", message: COPY.broken.expired };
    if (res.status === 429) {
      // apiFetch builds "Too many attempts. Try again in N minutes." from Retry-After; anything else is the server's own text.
      const timed = res.error && /^Too many attempts\./.test(res.error) ? res.error : COPY.retryable.tooMany;
      return { kind: "retryable", message: timed };
    }
    if (res.status === 0 || res.status >= 500) return { kind: "retryable", message: COPY.retryable.unreachable };
    return { kind: "broken", message: COPY.broken.other };
  }, []);

  useEffect(() => {
    alive.current = true;
    if (started.current) return () => void (alive.current = false); // codes work once; don't redeem twice in dev
    started.current = true;

    const code = new URLSearchParams(window.location.search).get("code") || "";
    codeRef.current = code || null;
    // Take the code out of the address bar and history right away.
    window.history.replaceState(null, "", "/kyc-handoff");

    const result: Promise<Outcome | null> = code
      ? redeem(code)
      : Promise.resolve({ kind: "broken", message: COPY.broken.missing });
    void result.then((next) => {
      if (next && alive.current) setOutcome(next);
    });
    return () => void (alive.current = false);
  }, [redeem]);

  const tryAgain = async () => {
    const code = codeRef.current;
    if (!code || retrying) return;
    setRetrying(true);
    const next = await redeem(code);
    if (!next || !alive.current) return; // success navigates away
    setRetrying(false);
    setOutcome(next);
    // The person pressed the button: start them at the top of the result.
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-auth-heading]")?.focus());
  };

  const title =
    outcome.kind === "opening" ? COPY.opening.title : outcome.kind === "broken" ? COPY.broken.title : COPY.retryable.title;

  return (
    <AuthCard>
      <AuthHeading title={title} />
      <div role="status" aria-live="polite" className="font-secondary text-base text-ink">
        {outcome.kind === "opening" ? (
          <p aria-busy="true">{COPY.opening.lead}</p>
        ) : (
          <p>{outcome.message}</p>
        )}
      </div>
      {outcome.kind === "opening" && (
        <div aria-hidden="true" className="flex flex-col gap-3">
          <div className="h-4 w-full rounded-ui bg-surface-muted motion-safe:animate-pulse" />
          <div className="h-4 w-2/3 rounded-ui bg-surface-muted motion-safe:animate-pulse" />
        </div>
      )}
      {outcome.kind === "retryable" && (
        <Button size="lg" block loading={retrying} leadingIcon={<RotateCcw aria-hidden="true" />} onClick={tryAgain}>
          {COPY.retryable.action}
        </Button>
      )}
    </AuthCard>
  );
}
