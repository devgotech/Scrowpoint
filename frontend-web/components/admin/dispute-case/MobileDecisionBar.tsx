"use client";

import { useState, type ReactNode } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Phones and small tablets: the decision panel isn't on the page. A bar that
 * sticks to the bottom of the screen says where the case stands and has one button, which opens
 * the same panel as a full-height sheet (focus stays inside, Escape closes,
 * it scrolls on its own). The sheet stays mounted while closed, so a reason
 * half typed is still there after a look back at the evidence.
 *
 * Staff pages have no bottom tab bar or chat bubble, so nothing else sits
 * here. The bar is the last thing on the page and takes its own room, so the
 * end of the case is never hidden behind it. Render it last in the page.
 */
export function MobileDecisionBar({
  summary,
  actionLabel,
  children,
}: {
  /** "Ready for a ruling · ₦850,000 held". */
  summary: string;
  actionLabel: string;
  /** The decision panel. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      {/* Sticks to the bottom of the screen inside the page column, so it never covers the staff menu. */}
      <div className="sticky bottom-0 z-20 -mx-4 -mb-6 border-t border-ink-faint bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md sm:-mx-8 sm:-mb-8 sm:px-8">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <p className="min-w-0 truncate text-sm font-medium text-ink tabular-nums">{summary}</p>
          <DialogPrimitive.Trigger render={<Button className="w-full sm:w-auto" />}>{actionLabel}</DialogPrimitive.Trigger>
        </div>
      </div>
      <DialogPrimitive.Portal keepMounted>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-scrim/40 duration-200 ease-out motion-reduce:animate-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
        <DialogPrimitive.Popup className="fixed inset-x-0 bottom-0 z-50 flex h-dvh flex-col bg-surface font-secondary text-ink shadow-soft-lg outline-none duration-200 ease-out motion-reduce:animate-none data-open:animate-in data-open:slide-in-from-bottom-8 data-open:fade-in-0 data-closed:animate-out data-closed:slide-out-to-bottom-8 data-closed:fade-out-0 md:left-auto md:w-[28rem] md:border-l md:border-ink-faint">
          <div className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-ink-faint pl-4 pr-2">
            <div className="min-w-0">
              <DialogPrimitive.Title className="font-primary text-lg font-semibold tracking-[-0.02em] text-ink">Decision</DialogPrimitive.Title>
              <DialogPrimitive.Description className="truncate text-sm text-ink-medium tabular-nums">{summary}</DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close
              aria-label="Close the decision panel"
              className="flex size-11 shrink-0 items-center justify-center rounded-full text-ink transition-colors hover:bg-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink motion-reduce:transition-none"
            >
              <X className="size-5" aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4">
            {children}
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
