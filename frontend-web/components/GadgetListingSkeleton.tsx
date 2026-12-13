import * as React from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Same shape as GadgetListingCard, so nothing jumps when listings load. */
export interface GadgetListingSkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
}

export function GadgetListingSkeleton({ className, ...props }: GadgetListingSkeletonProps) {
  return (
    <div className={cn("flex flex-col overflow-hidden rounded-card border border-ink/15 bg-surface", className)} aria-hidden="true" {...props}>
      <Skeleton className="aspect-square w-full rounded-none" />
      <div className="p-3 sm:p-4">
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="mt-2 h-3.5 w-3/5" />
        <Skeleton className="mt-3 h-5 w-2/5" />
        <Skeleton className="mt-2 h-3.5 w-1/2" />
      </div>
    </div>
  );
}

export default GadgetListingSkeleton;
