import * as React from "react";
import { AlertCircle } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

/**
 * The frame every auth screen sits in (R3): one white card, centred on wider
 * screens and full width on phones, with a sentence-case heading.
 */
export function AuthCard({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-md flex-col gap-6 rounded-card border border-ink-faint bg-surface p-5 sm:p-8",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function AuthHeading({ title, description }: { title: React.ReactNode; description?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h1 tabIndex={-1} data-auth-heading className="font-primary outline-none text-2xl font-semibold leading-tight tracking-[-0.035em] text-ink sm:text-3xl">{title}</h1>
      {description && <p className="font-secondary text-base text-ink-medium">{description}</p>}
    </div>
  );
}

/**
 * Moves focus to the screen's heading when `step` changes (not on first
 * load), so screen readers hear the new screen and keyboard users start at
 * its top.
 */
export function useFocusHeadingOnChange(step: string) {
  const previous = React.useRef(step);
  React.useEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    document.querySelector<HTMLElement>("[data-auth-heading]")?.focus();
  }, [step]);
}

/**
 * An error that isn't about one field (wrong email or password, no
 * connection). Field errors go under their own field.
 */
export function FormAlert({ children }: { children: React.ReactNode }) {
  return (
    <Alert variant="destructive" className="rounded-ui p-3 [&>svg]:left-3 [&>svg]:top-3.5 [&>svg~*]:pl-7">
      <AlertCircle className="size-4" aria-hidden="true" />
      <p className="font-secondary text-sm text-state-error-strong">{children}</p>
    </Alert>
  );
}

/** A calm status line (a code was sent, a link is on its way). Read out politely. */
export function FormNotice({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="rounded-ui border border-ink-faint bg-paper px-3 py-2.5 font-secondary text-sm text-ink">
      {children}
    </p>
  );
}

/** Small text links under a form ("Use a different email", "Back to sign in"). */
export const authTextLink =
  "inline-flex min-h-11 items-center font-secondary text-sm font-medium text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink rounded-ui disabled:cursor-not-allowed disabled:text-ink-medium disabled:no-underline";
