"use client";

import * as React from "react";
import { Popover } from "@base-ui/react/popover";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * InfoTip: an ⓘ button that explains something in a sentence or two (R0).
 *
 * Use it beside a label or figure whose meaning isn't obvious ("Held in
 * escrow", "Like new"). It's a toggletip, not a hover tooltip, so it works on
 * phones: tap to open, tap outside or press Escape to close. On a computer it
 * also opens on hover and stays open while the pointer is over it
 * (WCAG 1.4.13). The button is 24px to see and 44px to tap.
 *
 * Keep the text short and never put the only copy of something important in
 * it: a step people must take belongs on the page.
 *
 * For an icon-only button's name, use aria-label (and <Tooltip> on desktop).
 */
export function InfoTip({
  label,
  children,
  title,
  side = "top",
  className,
}: {
  /** What the button explains, read by screen readers: "About escrow". */
  label: string;
  children: React.ReactNode;
  title?: string;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={150}
        aria-label={label}
        className={cn(
          "relative -my-2.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full align-middle text-current opacity-60 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current data-[popup-open]:opacity-100",
          // A 44px tap area around the 24px icon.
          "before:absolute before:-inset-2.5 before:content-['']",
          className,
        )}
      >
        <Info className="size-4" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side={side} sideOffset={8} collisionPadding={12} className="z-50">
          <Popover.Popup
            className="max-w-[min(18rem,calc(100vw-1.5rem))] origin-[var(--transform-origin)] rounded-card bg-ink px-4 py-3 font-secondary text-sm leading-relaxed text-surface shadow-soft-lg ring-1 ring-surface/15 outline-none transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none"
          >
            {title && <Popover.Title className="mb-1 font-semibold">{title}</Popover.Title>}
            <Popover.Description render={<div />}>{children}</Popover.Description>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
