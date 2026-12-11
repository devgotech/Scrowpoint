"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFieldControl } from "@/components/ui/field";

/**
 * Text inputs (R0, context_docs/17_ui_redesign.md).
 *
 * 16px text on every screen size, so iOS doesn't zoom in on focus. 48px tall,
 * above the 44px tap target. Put them inside <Field> to get a linked label,
 * hint and error; outside a Field, pass aria-label.
 *
 * WCAG 2.2 AA: borders are 3:1 against white (1.4.11), placeholders 4.5:1
 * (1.4.3), and the visible label is the accessible name (2.5.3).
 */
const controlBase =
  "w-full rounded-ui border bg-surface px-4 font-secondary text-base text-ink transition-colors duration-200 ease-out motion-reduce:transition-none placeholder:text-ink/60 focus-visible:border-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60";

const controlBorder = (invalid: boolean) =>
  invalid ? "border-state-error-strong focus-visible:border-state-error-strong focus-visible:ring-state-error-strong" : "border-ink/50 hover:border-ink/75";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** Marks the input invalid. Inside a <Field>, its error does this for you. */
  error?: boolean;
  /** Text or icon fixed at the start, e.g. "₦". */
  leading?: React.ReactNode;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = "text", error, leading, ...props }, ref) => {
    const field = useFieldControl(props);
    const invalid = Boolean(error || field["aria-invalid"]);
    const input = (
      <input
        ref={ref}
        type={type}
        {...props}
        {...field}
        aria-invalid={invalid || undefined}
        className={cn(controlBase, "h-12", controlBorder(invalid), leading ? "pl-9" : undefined, className)}
      />
    );
    if (!leading) return input;
    return (
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-base text-ink-medium" aria-hidden="true">
          {leading}
        </span>
        {input}
      </div>
    );
  },
);
Input.displayName = "Input";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, error, rows = 4, ...props }, ref) => {
    const field = useFieldControl(props);
    const invalid = Boolean(error || field["aria-invalid"]);
    return (
      <textarea
        ref={ref}
        rows={rows}
        {...props}
        {...field}
        aria-invalid={invalid || undefined}
        className={cn(controlBase, "min-h-28 py-3 leading-relaxed", controlBorder(invalid), className)}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  error?: boolean;
  /** Shown first and selected when value is "", so nothing is chosen for the user. */
  placeholder?: string;
}

/** A native select: it gets the phone's own picker, which beats any custom one on mobile. */
const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, error, placeholder, children, ...props }, ref) => {
    const field = useFieldControl(props);
    const invalid = Boolean(error || field["aria-invalid"]);
    const empty = props.value === "" || (props.value === undefined && props.defaultValue === undefined);
    return (
      <div className="relative">
        <select
          ref={ref}
          {...props}
          {...field}
          aria-invalid={invalid || undefined}
          className={cn(
            controlBase,
            "h-12 cursor-pointer appearance-none pr-10",
            controlBorder(invalid),
            placeholder && empty ? "text-ink/60" : undefined,
            className,
          )}
        >
          {placeholder !== undefined && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {children}
        </select>
        <ChevronDown className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-ink/50" aria-hidden="true" />
      </div>
    );
  },
);
Select.displayName = "Select";

export { Input, Textarea, Select };
