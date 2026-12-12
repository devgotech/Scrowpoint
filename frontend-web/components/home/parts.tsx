import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Shared layout for the home page sections: one container width and edge for
 * every section, the waitlist page's section rhythm and heading scale, and the
 * focus ring every plain link on the page uses (buttons bring their own).
 */

/** A visible keyboard focus ring for text links, chips and summaries (WCAG 2.4.7 / 2.4.13). */
export const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink";

/*
 * Links rest on a faint 1px hairline; on hover (or keyboard focus) an ink line
 * draws over it from the left, and leaves to the right (design-taste motion.md).
 * Both lines are background layers, so they sit in the same place; under
 * reduced motion the ink line appears without travelling.
 */
const LINE =
  "bg-[linear-gradient(currentColor,currentColor),linear-gradient(color-mix(in_srgb,var(--color-ink)_30%,transparent),color-mix(in_srgb,var(--color-ink)_30%,transparent))] bg-no-repeat bg-[length:0%_1px,100%_1px] bg-[position:100%_100%,0_100%] pb-px transition-[background-size] duration-[120ms] ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none";
const DRAWN_ON_HOVER =
  "hover:bg-[length:100%_1px,100%_1px] hover:bg-[position:0_100%,0_100%] hover:duration-150 focus-visible:bg-[length:100%_1px,100%_1px] focus-visible:bg-[position:0_100%,0_100%]";
const DRAWN_ON_GROUP_HOVER =
  "group-hover/link:bg-[length:100%_1px,100%_1px] group-hover/link:bg-[position:0_100%,0_100%] group-hover/link:duration-150 group-focus-visible/link:bg-[length:100%_1px,100%_1px] group-focus-visible/link:bg-[position:0_100%,0_100%]";

/** A text link inside the page, with the drawn underline and the focus ring. */
export const TEXT_LINK = cn("font-medium text-ink", LINE, DRAWN_ON_HOVER, FOCUS_RING);

/**
 * The hover and press step for buttons and button-like links (design-taste
 * motion.md): 1px up on hover (Tailwind's hover only fires for a hovering
 * pointer), 1px below rest and 0.985 while pressed. Under reduced motion
 * neither moves; the colour change stays.
 */
export const PRESS_STEP =
  "transition-[background-color,border-color,color,translate,scale] duration-150 hover:-translate-y-px active:translate-y-px active:scale-[0.985] active:duration-[90ms] motion-reduce:hover:translate-y-0 motion-reduce:active:translate-y-0 motion-reduce:active:scale-100";

/**
 * A text link on its own line, with a 44px tall target for phones. Its words
 * go in a span with LINK_LABEL, which carries the underline, so the line sits
 * under the words and not at the bottom of the 44px box.
 */
export const STANDALONE_LINK = cn("group/link inline-flex min-h-11 items-center font-medium text-ink", FOCUS_RING);
export const LINK_LABEL = cn(LINE, DRAWN_ON_GROUP_HOVER);

export function Container({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mx-auto w-full max-w-6xl px-5 sm:px-8", className)}>{children}</div>;
}

/** A page section after the hero: a hairline above, the waitlist's vertical rhythm. */
export function HomeSection({
  id,
  className,
  children,
}: {
  id: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className={cn("scroll-mt-20 border-t border-ink-faint py-24 sm:py-32", className)}>
      <Container>{children}</Container>
    </section>
  );
}

/** The section h2: the waitlist's scale, with an optional grey second sentence. */
export function SectionHeading({
  id,
  children,
  lead,
  className,
}: {
  id: string;
  children: ReactNode;
  lead?: ReactNode;
  className?: string;
}) {
  return (
    <h2
      id={`${id}-heading`}
      className={cn("font-primary text-4xl font-semibold leading-[1.05] tracking-[-0.04em] text-ink sm:text-5xl", className)}
    >
      {children}
      {/* ink/60 keeps the grey half above 3:1 for large text (the waitlist's ink/35 is below it). */}
      {/* The space keeps the two sentences apart in the heading's text (the span is a block). */}
      {lead && " "}
      {lead && <span className="block text-ink/60">{lead}</span>}
    </h2>
  );
}
