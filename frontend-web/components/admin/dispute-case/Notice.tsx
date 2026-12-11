import { forwardRef, type ReactNode } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * What happened after an action: "ok" is announced politely (role=status),
 * "error" at once (role=alert). An icon and the words carry it, not colour alone.
 */
export const Notice = forwardRef<HTMLDivElement, { tone: "ok" | "error"; children: ReactNode; className?: string }>(
  function Notice({ tone, children, className }, ref) {
    const Icon = tone === "ok" ? CheckCircle2 : AlertCircle;
    return (
      <div
        ref={ref}
        tabIndex={-1}
        role={tone === "ok" ? "status" : "alert"}
        className={cn(
          "flex items-start gap-3 rounded-xl border px-4 py-3 font-secondary text-sm leading-relaxed text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink",
          tone === "ok" ? "border-trust-strong/35 bg-trust/10" : "border-state-error-strong/35 bg-state-error/10",
          className
        )}
      >
        <Icon
          className={cn("mt-0.5 size-4 shrink-0", tone === "ok" ? "text-trust-strong" : "text-state-error-strong")}
          aria-hidden="true"
        />
        <div className="min-w-0">{children}</div>
      </div>
    );
  }
);
