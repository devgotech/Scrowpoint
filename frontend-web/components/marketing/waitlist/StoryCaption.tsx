import { cn } from "@/lib/utils";

export type StoryTone = "neutral" | "held" | "released" | "risk";

export interface StoryLine {
  /** What is happening, in a few words. Fades in when it changes. */
  lead: string;
  /** The second half, shown in grey like the page headings. */
  detail?: string;
  tone: StoryTone;
}

const DOT: Record<StoryTone, string> = {
  neutral: "bg-ink/25",
  held: "bg-accent-orange",
  released: "bg-trust",
  risk: "bg-state-error",
};

/** The bar along the bottom of a figure card that tells its story as it plays. */
export function StoryCaption({ line, className }: { line: StoryLine; className?: string }) {
  return (
    <div className={cn("flex min-h-16 items-center gap-3.5 border-t border-ink-faint px-5 py-4 sm:min-h-20 sm:px-8", className)}>
      <span className="relative flex h-2.5 w-2.5 shrink-0">
        {line.tone !== "neutral" && (
          <span className={cn("absolute inset-0 animate-ping rounded-full opacity-40 motion-reduce:hidden", DOT[line.tone])} />
        )}
        <span className={cn("relative h-2.5 w-2.5 rounded-full transition-colors duration-500", DOT[line.tone])} />
      </span>
      <p
        key={line.lead}
        className="animate-in fade-in slide-in-from-bottom-1 font-primary text-base font-medium leading-snug tracking-[-0.02em] text-ink duration-500 sm:text-xl"
      >
        {line.lead}
        {line.detail && <span className="text-ink-medium tabular-nums"> · {line.detail}</span>}
      </p>
    </div>
  );
}
