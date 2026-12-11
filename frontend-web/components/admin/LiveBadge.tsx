import { cn } from "@/lib/utils";

/** "Live" while a queue checks for changes on its own; "Updates paused" once it stops. */
export function LiveBadge({ paused, className }: { paused: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-ink/15 px-3 py-1.5 font-secondary text-sm text-ink-medium",
        className
      )}
      title={
        paused
          ? "Live updates stopped. Reload the page to start them again."
          : "New items are checked for every few seconds while this tab is open."
      }
    >
      <span
        aria-hidden="true"
        className={paused ? "size-2 rounded-full bg-ink/30" : "size-2 rounded-full bg-trust motion-safe:animate-pulse"}
      />
      {paused ? "Updates paused" : "Live"}
    </span>
  );
}
