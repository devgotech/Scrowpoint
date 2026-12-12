"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { RefreshCw, Smartphone } from "lucide-react";
import { kycApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { VERIFY_COPY } from "@/components/kyc/verifyContent";

const COPY = VERIFY_COPY.start.phone;

/**
 * "Use your phone instead" on the verify page. Shows a QR code for a
 * single-use link (valid 10 minutes) that signs the phone into a session for
 * the ID check only. The computer's page keeps polling the check's status, so
 * it updates by itself once the phone finishes.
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
      if (!res.ok || !res.data?.url) throw new Error("handoff");
      const qr = await QRCode.toDataURL(res.data.url, { margin: 1, width: 240, errorCorrectionLevel: "M" });
      setLink({ url: res.data.url, expiresAt: new Date(res.data.expiresAt).getTime(), qr });
      setNow(Date.now());
    } catch {
      setLink(null);
      setError(COPY.error);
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
    <section aria-labelledby="phone-panel-title" className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-muted">
          <Smartphone className="size-4 text-ink" />
        </span>
        <div className="flex flex-col gap-1">
          <h2 id="phone-panel-title" className="font-primary text-base font-semibold text-ink">
            {COPY.title}
          </h2>
          <p className="font-secondary text-sm leading-relaxed text-ink-medium">{COPY.body}</p>
        </div>
      </div>

      {!link && (
        <Button variant="secondary" block loading={isLoading} onClick={createLink}>
          {isLoading ? COPY.showBusy : COPY.show}
        </Button>
      )}

      {link && !expired && (
        <div className="flex flex-col items-center gap-2 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL, nothing to optimise */}
          <img
            src={link.qr}
            alt={COPY.qrAlt}
            width={200}
            height={200}
            className="rounded-ui border border-ink-faint bg-white p-2"
          />
          <p className="font-secondary text-sm text-ink-medium tabular-nums">
            {COPY.expiresIn(`${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`)}
          </p>
          <p className="font-secondary text-sm text-ink-medium">
            {COPY.cantScan}{" "}
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-ui text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            >
              {COPY.openLink}
            </a>
            .
          </p>
          <p className="font-secondary text-sm text-ink-medium">{COPY.waiting}</p>
        </div>
      )}

      {expired && (
        <div className="flex flex-col gap-2">
          <p className="font-secondary text-sm text-ink-medium">{COPY.expired}</p>
          <Button variant="secondary" block loading={isLoading} leadingIcon={<RefreshCw aria-hidden="true" />} onClick={createLink}>
            {COPY.newCode}
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="font-secondary text-sm text-state-error-strong">
          {error}
        </p>
      )}
    </section>
  );
}
