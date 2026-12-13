"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { FOCUS_RING } from "@/components/home/parts";
import { Button } from "@/components/ui/button";
import { LEGAL_NAV } from "@/lib/legalDocuments";
import { cn } from "@/lib/utils";

/**
 * The legal documents on phones and tablets (below lg, where the sidebar is
 * hidden): one button that opens the list of all nine, the current one
 * marked with aria-current="page". Closes on Escape and when a document is
 * chosen. A client island; everything else on the page renders on the server.
 */
export function LegalPhoneMenu({ activeSlug, className }: { activeSlug: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const listId = useId();

  // A new document closes the menu (the page keeps this component across slugs).
  const [shownFor, setShownFor] = useState(activeSlug);
  if (shownFor !== activeSlug) {
    setShownFor(activeSlug);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <nav aria-label="Legal documents" className={className}>
      <Button
        variant="secondary"
        block
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
        className="justify-between text-base"
        trailingIcon={
          <ChevronDown
            aria-hidden="true"
            className={cn("transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")}
          />
        }
      >
        All legal documents
      </Button>
      <ul id={listId} hidden={!open} className="mt-2 rounded-card border border-ink-faint bg-surface py-2">
        {LEGAL_NAV.map((doc) => {
          const current = doc.slug === activeSlug;
          return (
            <li key={doc.slug}>
              <Link
                href={`/legal/${doc.slug}`}
                aria-current={current ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={cn(
                  "flex min-h-11 items-center border-l-2 px-4 py-2 text-base",
                  current ? "border-ink font-semibold text-ink" : "border-transparent text-ink-medium hover:text-ink",
                  FOCUS_RING,
                  "focus-visible:outline-offset-[-2px]",
                )}
              >
                {doc.title}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
