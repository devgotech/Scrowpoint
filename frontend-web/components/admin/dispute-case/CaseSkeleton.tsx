import { Skeleton } from "@/components/ui/skeleton";
import { caseCard } from "./caseFormat";

/** The case screen while it loads: the same blocks in the same places. */
export function CaseSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-6">
      <span className="sr-only">Loading the case…</span>
      <div className={`${caseCard} p-4 sm:p-5`}>
        <Skeleton className="h-5 w-40" />
        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-9" />
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22.5rem]">
        <div className="space-y-6">
          <div className={`${caseCard} p-4 sm:p-5`}>
            <Skeleton className="h-5 w-48" />
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
          </div>
          <div className={`${caseCard} p-4 sm:p-5`}>
            <Skeleton className="h-5 w-28" />
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="aspect-[4/3]" />
              ))}
            </div>
          </div>
          <div className={`${caseCard} p-4 sm:p-5`}>
            <Skeleton className="h-5 w-64" />
            <Skeleton className="mt-4 h-40" />
          </div>
        </div>
        <div className={`${caseCard} hidden space-y-4 self-start p-5 lg:block`}>
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-24" />
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-11 rounded-full" />
        </div>
      </div>
    </div>
  );
}
