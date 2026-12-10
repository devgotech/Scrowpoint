import * as React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The top of every staff page (R18): one sentence-case h1, one line saying
 * what the page is for, and the page's controls on the right (under the text
 * on phones). The staff layout supplies everything around it.
 */
export function AdminPageHeading({
  title,
  description,
  back,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  back?: { href: string; label: string };
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8", className)}>
      <div className="min-w-0">
        {back && (
          <Link
            href={back.href}
            className="-ml-1 mb-2 inline-flex min-h-11 items-center gap-1.5 rounded-ui px-1 font-secondary text-sm font-medium text-ink-medium transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {back.label}
          </Link>
        )}
        <h1 className="font-primary text-2xl font-semibold leading-tight tracking-[-0.03em] text-ink sm:text-3xl">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl font-secondary text-base text-ink-medium">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export default AdminPageHeading;
