import * as React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The top of every in-app page (R0): an optional back link, one h1 in
 * sentence case, one line saying what the page is for, and the page's main
 * action on the right (under the text on phones).
 *
 *   <PageHeading title="Your listings" description="Gadgets you're selling." actions={<ButtonLink href="/seller/post-gadget">Sell a gadget</ButtonLink>} />
 */
export function PageHeading({
  title,
  description,
  eyebrow,
  back,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** A short label above the title, e.g. an order number. */
  eyebrow?: React.ReactNode;
  back?: { href: string; label: string };
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-col gap-4 pb-6 sm:flex-row sm:items-end sm:justify-between sm:gap-8", className)}>
      <div className="min-w-0">
        {back && (
          <Link
            href={back.href}
            className="-ml-1 mb-3 inline-flex min-h-11 items-center gap-1.5 rounded-ui px-1 font-secondary text-sm font-medium text-ink-medium transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {back.label}
          </Link>
        )}
        {eyebrow && <p className="mb-2 font-mono text-caption uppercase tracking-[0.14em] text-ink-medium">{eyebrow}</p>}
        <h1 className="font-primary text-3xl font-semibold leading-[1.1] tracking-[-0.035em] text-ink sm:text-4xl">{title}</h1>
        {description && <p className="mt-2 max-w-xl font-secondary text-base text-ink-medium">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-3">{actions}</div>}
    </header>
  );
}
