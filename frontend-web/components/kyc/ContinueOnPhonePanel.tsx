"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { RefreshCw, Smartphone } from "lucide-react";
import { kycApi } from "@/lib/api";

/**
 * "Use your phone" option on the verify page. Shows a QR code for a
 * single-use link (valid 10 minutes) that signs the phone into a KYC-only
 * session. The desktop page keeps polling KYC status, so it updates by itself
 * once the phone finishes.
 */
export function ContinueOnPhonePanel() {
  const [link, setLink] = useState<{ url: string; expiresAt: number; qr: string } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const createLink = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await kycApi.createHandoff();
      if (!res.ok || !res.data?.url) {
        throw new Error(res.error || "Could not create a phone link. Please try again.");
      }
      const qr = await QRCode.toDataURL(res.data.url, { margin: 1, width: 240, errorCorrectionLevel: "M" });
      setLink({ url: res.data.url, expiresAt: new Date(res.data.expiresAt).getTime(), qr });
      setNow(Date.now());
    } catch (err) {
      setLink(null);
      setError(err instanceof Error ? err.message : "Could not create a phone link.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!link) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [link]);

  const secondsLeft = link ? Math.max(0, Math.round((link.expiresAt - now) / 1000)) : 0;
  const expired = Boolean(link) && secondsLeft === 0;

  return (
    <div className="border border-ink-faint bg-surface p-6 sm:p-8 text-center space-y-4 rounded-card h-full flex flex-col">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-surface-muted">
        <Smartphone className="h-5 w-5 text-ink" />
      </div>
      <div className="space-y-1">
        <h2 className="font-primary text-base font-bold text-ink">Use your phone</h2>
        <p className="font-secondary text-xs sm:text-sm text-ink/70 leading-relaxed">
          Phone cameras give the clearest selfie. Scan the code and finish there;
          this page updates when you&apos;re done.
        </p>
      </div>

      {!link && (
        <button
          type="button"
          onClick={createLink}
          disabled={isLoading}
          className="mt-auto h-11 px-7 rounded-full border border-ink/20 bg-surface hover:border-ink disabled:opacity-50 text-xs font-mono uppercase tracking-wider font-bold text-ink transition-colors"
        >
          {isLoading ? "Creating code..." : "Show QR code"}
        </button>
      )}

      {link && !expired && (
        <div className="space-y-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL, nothing to optimise */}
          <img
            src={link.qr}
            alt="QR code to continue identity verification on your phone"
            width={200}
            height={200}
            className="mx-auto rounded-ui border border-ink-faint bg-white p-2"
          />
          <p className="font-mono text-caption text-ink/60">
            Expires in {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")} · works once
          </p>
          <p className="font-secondary text-xs text-ink/60">
            Can&apos;t scan?{" "}
            <a href={link.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-accent-orange">
              Open the link
            </a>{" "}
            on your phone instead.
          </p>
          <p className="font-secondary text-xs text-ink/60 animate-pulse">Waiting for your phone...</p>
        </div>
      )}

      {expired && (
        <div className="space-y-3">
          <p className="font-secondary text-xs text-ink/70">This code has expired.</p>
          <button
            type="button"
            onClick={createLink}
            disabled={isLoading}
            className="h-10 px-5 rounded-full border border-ink/20 hover:border-ink text-xs font-mono uppercase tracking-wider font-bold inline-flex items-center gap-2"
          >
            <RefreshCw className="h-3.5 w-3.5" /> New code
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
