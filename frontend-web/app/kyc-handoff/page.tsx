"use client";

import React, { useEffect, useRef, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { kycApi, markAuthSession } from "@/lib/api";

/**
 * Phone landing page for "Use your phone" on /verify-identity. Exchanges the
 * single-use code from the QR link for a KYC-only session, then opens the
 * verify page in phone mode. Public on purpose: the phone isn't signed in yet.
 */
export default function KycHandoffPage() {
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // codes work once; don't redeem twice in dev
    started.current = true;

    const code = new URLSearchParams(window.location.search).get("code") || "";
    // Take the code out of the address bar and history right away.
    window.history.replaceState(null, "", "/kyc-handoff");

    (async () => {
      if (!code) {
        setError("This link is missing its code. Scan the QR code on your computer again.");
        return;
      }
      const res = await kycApi.redeemHandoff(code);
      if (!res.ok || !res.data?.token) {
        setError(
          res.status === 401
            ? "This code has expired or was already used. Show a new QR code on your computer and scan it again."
            : res.error || "Could not open verification. Please try again."
        );
        return;
      }
      // The backend set the httpOnly session cookie for this phone. A full
      // load lets the app read the signed-in user from it.
      markAuthSession();
      window.location.replace("/verify-identity?device=phone");
    })();
  }, []);

  return (
    <main className="min-h-screen bg-paper text-ink flex items-center justify-center px-4 font-secondary">
      <div className="w-full max-w-sm border border-ink-faint bg-surface p-8 text-center space-y-4 rounded-card">
        {error ? (
          <>
            <ShieldAlert className="mx-auto h-8 w-8 text-state-error-strong" />
            <h1 className="font-primary text-lg font-bold">Link not valid</h1>
            <p role="alert" className="text-sm text-ink/70 leading-relaxed">
              {error}
            </p>
          </>
        ) : (
          <>
            <ShieldCheck className="mx-auto h-8 w-8 text-trust animate-pulse" />
            <h1 className="font-primary text-lg font-bold">Opening secure verification...</h1>
            <p className="text-sm text-ink/70">Scrowpoint identity check, continued on your phone.</p>
          </>
        )}
      </div>
    </main>
  );
}
