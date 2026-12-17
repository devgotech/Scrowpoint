"use client";

import React from "react";
import { Truck } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Shown to a seller whose listing uses Courier via Scrowpoint while it is
 * paused (an admin turned it off, or the server has no courier set up).
 * Plain wording: what buyers can't do, and that nothing else is affected.
 */
export const COURIER_PAUSED_NOTICE =
  "Courier via Scrowpoint is paused. Buyers can't check out with it until it's back; other delivery options still work.";

export function CourierPausedNotice({ className }: { className?: string }) {
  return (
    <p className={cn("flex items-start gap-1.5 text-sm text-state-warning-strong", className)}>
      <Truck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{COURIER_PAUSED_NOTICE}</span>
    </p>
  );
}
