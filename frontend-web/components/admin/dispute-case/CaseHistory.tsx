import { cn } from "@/lib/utils";
import type { DisputeTimelineItemDTO } from "@/lib/api";
import { caseCard, foldTimeline, formatWhen, timelineText } from "./caseFormat";

/** Everything that happened on the case, oldest first, in plain words. */
export function CaseHistory({ timeline, className }: { timeline: DisputeTimelineItemDTO[]; className?: string }) {
  return (
    <section aria-labelledby="case-history-title" className={cn(caseCard, "flex min-w-0 flex-col p-4 sm:p-5", className)}>
      <h2 id="case-history-title" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
        Case history
      </h2>
      {timeline.length === 0 ? (
        <p className="mt-4 text-sm text-ink-medium">Nothing has been recorded yet.</p>
      ) : (
        <ol className="mt-4 space-y-4 border-l border-ink-faint pl-4">
          {foldTimeline(timeline).map(({ item: t, count }, i) => (
            <li key={`${t.timestamp}-${i}`} className="relative">
              <span aria-hidden="true" className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-surface bg-ink/45" />
              <p className="text-xs text-ink-medium tabular-nums">{formatWhen(t.timestamp)}</p>
              <p className="text-sm leading-relaxed text-ink">{timelineText(t, count)}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
