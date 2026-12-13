"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";

/**
 * A "Copy" button for one value (an account ID, an invite link). It says
 * "Copied" for a moment, and announces it to screen readers; if the browser
 * blocks copying it says so, so the person can select the text instead.
 */
export function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  srLabel,
  variant = "secondary",
  size = "sm",
  className,
}: {
  text: string;
  label?: string;
  copiedLabel?: string;
  /** What is being copied, for screen readers, e.g. "Copy account ID". */
  srLabel?: string;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
  className?: string;
}) {
  const [state, setState] = React.useState<"idle" | "copied" | "blocked">("idle");
  const timer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    const ok = await copyText(text);
    setState(ok ? "copied" : "blocked");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), ok ? 2000 : 5000);
  };

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        variant={variant}
        size={size}
        onClick={() => void copy()}
        aria-label={srLabel}
        leadingIcon={state === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        className={className}
        disabled={!text}
      >
        {state === "copied" ? copiedLabel : label}
      </Button>
      <span role="status" className={state === "blocked" ? "text-sm text-state-error-strong" : "sr-only"}>
        {state === "copied" ? copiedLabel : state === "blocked" ? "Copying is blocked here. Select the text and copy it." : ""}
      </span>
    </span>
  );
}

/**
 * An icon-only copy button for tight spots (the account menu). 44px to tap;
 * the icon turns into a tick and "Copied" is announced.
 */
export function CopyIconButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [state, setState] = React.useState<"idle" | "copied" | "blocked">("idle");
  const timer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    const ok = await copyText(text);
    setState(ok ? "copied" : "blocked");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), ok ? 2000 : 4000);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={label}
        title={state === "blocked" ? "Copying is blocked here" : label}
        className={
          "-m-2.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-medium transition-colors hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-6px] focus-visible:outline-ink " +
          (className ?? "")
        }
      >
        {state === "copied" ? <Check className="size-4 text-trust-strong" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      </button>
      <span role="status" className="sr-only">
        {state === "copied" ? "Copied" : state === "blocked" ? "Copying is blocked here" : ""}
      </span>
    </>
  );
}
