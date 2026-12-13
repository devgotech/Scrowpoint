"use client";

import { useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A section that didn't load: what failed, a reassurance, and "Try again". Never shown as ₦0 or an empty list. */
export function SectionError({
  title,
  description,
  onRetry,
  className,
}: {
  title: string;
  description: string;
  onRetry: () => Promise<void>;
  className?: string;
}) {
  const [retrying, setRetrying] = useState(false);
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col gap-4 rounded-card border border-state-error/30 bg-state-error/5 p-5 sm:flex-row sm:items-center sm:justify-between",
        className
      )}
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 size-5 shrink-0 text-state-error-strong" aria-hidden="true" />
        <div>
          <p className="text-base font-semibold text-ink">{title}</p>
          <p className="mt-0.5 text-sm text-ink-medium">{description}</p>
        </div>
      </div>
      <Button
        variant="secondary"
        className="shrink-0"
        leadingIcon={<RefreshCw />}
        loading={retrying}
        onClick={async () => {
          setRetrying(true);
          try {
            await onRetry();
          } finally {
            setRetrying(false);
          }
        }}
      >
        Try again
      </Button>
    </div>
  );
}
