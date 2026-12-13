"use client";

import * as React from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Pagination (R0): Previous, numbered pages and Next.
 *
 * Each control is a real link (`?page=3`), so it opens in a new tab and the
 * back button works; `onChange` handles the click in place. Long runs of
 * pages fold into "…" around the current one. On a phone it shows
 * "Page 2 of 13" between Previous and Next instead of the numbers. Every
 * control is at least 44px.
 */
export function Pagination({
  page,
  pageCount,
  onChange,
  hrefFor,
  label = "Pages",
  className,
}: {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
  hrefFor: (page: number) => string;
  label?: string;
  className?: string;
}) {
  if (pageCount <= 1) return null;
  const go = (p: number) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    onChange(p);
  };
  const first = page <= 1;
  const last = page >= pageCount;

  return (
    <nav aria-label={label} className={cn("flex items-center justify-center gap-2 sm:gap-3", className)}>
      <Step href={first ? undefined : hrefFor(page - 1)} onClick={go(page - 1)} side="prev" />

      <p className="min-w-[7.5rem] text-center text-sm text-ink-medium sm:hidden">
        Page <span className="font-semibold text-ink tabular-nums">{page}</span> of <span className="tabular-nums">{pageCount}</span>
      </p>

      <ol className="hidden items-center gap-1 sm:flex">
        {pagesAround(page, pageCount).map((p, i) =>
          p === "gap" ? (
            <li key={`gap-${i}`} aria-hidden="true" className="flex size-11 items-center justify-center text-ink/50">
              …
            </li>
          ) : (
            <li key={p}>
              <a
                href={hrefFor(p)}
                onClick={go(p)}
                aria-current={p === page ? "page" : undefined}
                aria-label={p === page ? `Page ${p}, current page` : `Page ${p}`}
                className={cn(
                  "flex size-11 items-center justify-center rounded-full font-primary text-base font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
                  p === page ? "bg-ink text-surface" : "text-ink hover:bg-ink/[0.07]",
                )}
              >
                {p}
              </a>
            </li>
          ),
        )}
      </ol>

      <Step href={last ? undefined : hrefFor(page + 1)} onClick={go(page + 1)} side="next" />
    </nav>
  );
}

function Step({ href, onClick, side }: { href?: string; onClick: React.MouseEventHandler<HTMLAnchorElement>; side: "prev" | "next" }) {
  const text = side === "prev" ? "Previous" : "Next";
  const Icon = side === "prev" ? ArrowLeft : ArrowRight;
  const body = (
    <>
      {side === "prev" && <Icon className="size-4" aria-hidden="true" />}
      <span>{text}</span>
      {side === "next" && <Icon className="size-4" aria-hidden="true" />}
    </>
  );
  const base = "inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold sm:px-5";
  if (!href) {
    // Kept in place (not removed) so the row doesn't jump; read as unavailable.
    return (
      <span aria-disabled="true" className={cn(base, "border-ink/15 text-ink/40")}>
        {body}
      </span>
    );
  }
  return (
    <a
      href={href}
      onClick={onClick}
      rel={side}
      className={cn(
        base,
        "border-ink/50 bg-surface text-ink transition-colors hover:border-ink hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
      )}
    >
      {body}
    </a>
  );
}

/** 1 … 4 5 [6] 7 8 … 20: the ends, and two either side of the current page. */
export function pagesAround(page: number, count: number): (number | "gap")[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const out: (number | "gap")[] = [1];
  let from = Math.max(2, Math.min(page - 1, count - 4));
  let to = Math.min(count - 1, Math.max(page + 1, 5));
  // A "…" standing for a single page is no shorter than the page itself.
  if (from === 3) from = 2;
  if (to === count - 2) to = count - 1;
  if (from > 2) out.push("gap");
  for (let p = from; p <= to; p++) out.push(p);
  if (to < count - 1) out.push("gap");
  out.push(count);
  return out;
}
