"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Info } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ordersApi, type SellerStrikesDTO } from "@/lib/api";

/**
 * Tells a seller where they stand on strikes (paid orders they cancelled
 * before sending, or didn't send by the ship-by deadline): "1 of 3 strikes in 90 days", and when 3 have paused their
 * listings, why and that support can review it. Shows nothing with no
 * strikes, or if they can't be loaded. The server pauses and unpauses.
 */
export function SellerStrikesNotice() {
  const [data, setData] = useState<SellerStrikesDTO | null>(null);

  useEffect(() => {
    let mounted = true;
    void ordersApi.myStrikes().then((res) => {
      if (mounted && res.ok && res.data) setData(res.data);
    });
    return () => {
      mounted = false;
    };
  }, []);

  if (!data) return null;
  const paused = Boolean(data.listingsPausedAt);
  if (!paused && data.activeStrikes === 0) return null;

  const count = `${data.activeStrikes} of ${data.strikesToPause} strikes in ${data.windowDays} days`;
  if (paused) {
    return (
      <Alert variant="destructive" className="my-6">
        <AlertTriangle aria-hidden="true" />
        <div>
          <AlertTitle>Your listings are paused</AlertTitle>
          <AlertDescription>
            <p>
              Cancelling a paid order, or not sending it by the ship-by deadline, counts as a strike, and {data.strikesToPause} strikes in {data.windowDays} days pauses your listings. Buyers can&apos;t see
              them or order them, and you can&apos;t publish new ones.
            </p>
            <p className="mt-1">
              If you think this is wrong, or you&apos;d like to explain, <Link href="/support" className="underline">contact support</Link>. Our team can review your account and lift the
              pause.
            </p>
          </AlertDescription>
        </div>
      </Alert>
    );
  }
  return (
    <Alert variant="warning" role="status" className="my-6">
      <Info aria-hidden="true" />
      <div>
        <AlertTitle>{count}</AlertTitle>
        <AlertDescription>
          Cancelling a paid order, or not sending it by the ship-by deadline, counts as a strike. At {data.strikesToPause}, your listings are paused until our team has reviewed your account. If the buyer
          agrees, you can ask to cancel an order without a strike.
        </AlertDescription>
      </div>
    </Alert>
  );
}
