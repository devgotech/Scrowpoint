"use client";

import React, { useRef, useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button, ButtonLink } from "@/components/ui/button";

/**
 * Share a listing where the browser has no share sheet (most desktops), or
 * its share sheet failed. Copying can be blocked too, so the link sits in a
 * field the user can select and copy by hand.
 */
export function ShareDialog({
  open,
  onOpenChange,
  title,
  url,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  url: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "copied" | "blocked">("idle");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
      return;
    } catch {
      // Clipboard access blocked: try the older copy command on the field.
    }
    field.current?.focus();
    field.current?.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    setState(ok ? "copied" : "blocked");
  };

  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`${title} on Scrowpoint: ${url}`)}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setState("idle");
      }}
    >
      <DialogContent>
        <DialogTitle>Share this gadget</DialogTitle>
        <DialogDescription>Send the link to someone, or keep it for later.</DialogDescription>

        <div className="mt-5 space-y-2">
          <label htmlFor="share-link" className="text-sm font-medium">
            Link to this listing
          </label>
          <div className="flex gap-2">
            <input
              ref={field}
              id="share-link"
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="h-11 min-w-0 flex-1 rounded-control border border-ink/25 bg-paper px-3 text-base text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            />
            <Button variant="primary" onClick={copy} leadingIcon={state === "copied" ? <Check /> : <Copy />}>
              {state === "copied" ? "Copied" : "Copy"}
            </Button>
          </div>
          <p aria-live="polite" className="min-h-5 text-sm text-ink-medium">
            {state === "copied"
              ? "Link copied. Paste it anywhere."
              : state === "blocked"
                ? "Your browser blocked copying. The link is selected: press Ctrl+C (or ⌘C) to copy it."
                : ""}
          </p>
        </div>

        <ButtonLink href={whatsapp} external variant="secondary" block className="mt-2" leadingIcon={<MessageCircle />}>
          Share on WhatsApp
        </ButtonLink>
      </DialogContent>
    </Dialog>
  );
}
