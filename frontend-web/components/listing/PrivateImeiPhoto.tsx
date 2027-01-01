"use client";

import React, { useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { listingsApi, ordersApi } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * The listing's private IMEI or serial screen photo. It is never on the
 * public listing: the server gives a link that works for a few minutes, and
 * only to the seller, the buyer once paid, admins and the order's mediators.
 * Anyone else (or a listing without one) sees nothing here.
 */
export function PrivateImeiPhoto({
  source,
  label = "IMEI or serial photo",
  note,
  className,
}: {
  /** Through the order (buyer, seller, staff) or the seller's own listing. */
  source: { order: string } | { listing: string };
  label?: string;
  /** A line under the photo; defaults to who sees it. */
  note?: string;
  className?: string;
}) {
  const kind = "order" in source ? "order" : "listing";
  const id = "order" in source ? source.order : source.listing;
  const key = `${kind}:${id}`;
  // What the server said for this listing or order; a new link is asked for
  // once if the first one has expired.
  const [result, setResult] = useState<{ key: string; url: string | null; notYet: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retried = useRef(false);

  useEffect(() => {
    let active = true;
    const request = kind === "order" ? ordersApi.imeiPhoto(id) : listingsApi.imeiPhoto(id);
    request.then((res) => {
      if (!active) return;
      setResult({
        key,
        url: res.ok && res.data?.url ? res.data.url : null,
        // The buyer before paying: say when they'll see it.
        notYet: res.status === 403 ? res.error || "You'll see the IMEI photo once you've paid." : null,
      });
    });
    return () => {
      active = false;
    };
  }, [kind, id, key, attempt]);

  const current = result?.key === key ? result : null;
  const url = current?.url ?? null;
  const notYet = current?.notYet ?? null;

  if (notYet) {
    return (
      <p className={cn("flex items-start gap-1.5 text-sm text-ink-medium", className)}>
        <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>{notYet}</span>
      </p>
    );
  }
  if (!url) return null;

  return (
    <div className={className}>
      <h4 className="flex items-center gap-1.5 text-sm font-medium text-ink">
        <Lock className="size-3.5 text-ink-medium" aria-hidden="true" />
        {label} (private)
      </h4>
      <a
        href={url}
        target="_blank"
        rel="noreferrer noopener"
        className="mt-2 block size-24 overflow-hidden rounded-ui border border-ink/10 bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
        aria-label={`Open the ${label} photo`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt=""
          className="size-full object-cover"
          referrerPolicy="no-referrer"
          // The link lasts a few minutes: get a fresh one once.
          onError={() => {
            if (retried.current) return;
            retried.current = true;
            setAttempt((n) => n + 1);
          }}
        />
      </a>
      <p className="mt-1.5 text-xs text-ink-medium">
        {note ?? "Not on the public listing. Only the buyer, after paying, and our mediators see it."}
      </p>
    </div>
  );
}
