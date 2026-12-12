"use client";

import * as React from "react";
import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Field: a label, the control, a hint and an error, linked together (R0).
 *
 *   <Field label="Phone number" hint="We text you when it ships." error={errors.phone}>
 *     <Input type="tel" autoComplete="tel" inputMode="tel" />
 *   </Field>
 *
 * The control inside gets the id, aria-describedby and aria-invalid
 * automatically. Labels are sentence case; mark the rare optional field
 * with `optional`, not every required one with an asterisk.
 */

interface FieldContextValue {
  id: string;
  describedBy?: string;
  invalid: boolean;
  required: boolean;
}

const FieldContext = React.createContext<FieldContextValue | null>(null);

/** Used by Input, Textarea and Select to pick up their Field's wiring. */
export function useFieldControl(props: { id?: string; "aria-describedby"?: string; required?: boolean }) {
  const field = React.useContext(FieldContext);
  if (!field) return {} as { id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean; required?: boolean };
  const describedBy = [props["aria-describedby"], field.describedBy].filter(Boolean).join(" ") || undefined;
  return {
    id: props.id ?? field.id,
    "aria-describedby": describedBy,
    "aria-invalid": field.invalid || undefined,
    required: props.required ?? (field.required || undefined),
  };
}

export interface FieldProps {
  label: React.ReactNode;
  children: React.ReactNode;
  /** One short line under the control. Hidden while an error shows. */
  hint?: React.ReactNode;
  /** The error message. Says what to do, e.g. "Enter the 15-digit IMEI". */
  error?: React.ReactNode;
  /** Shows "(optional)" after the label. */
  optional?: boolean;
  required?: boolean;
  /** Hide the label visually but keep it for screen readers. */
  hideLabel?: boolean;
  /** Something on the right of the label row, e.g. a "Forgot password?" link. */
  labelAside?: React.ReactNode;
  id?: string;
  className?: string;
}

export function Field({
  label,
  children,
  hint,
  error,
  optional,
  required,
  hideLabel,
  labelAside,
  id: idProp,
  className,
}: FieldProps) {
  const autoId = React.useId();
  const id = idProp ?? `field-${autoId}`;
  const hintId = hint && !error ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const value: FieldContextValue = {
    id,
    describedBy: [hintId, errorId].filter(Boolean).join(" ") || undefined,
    invalid: Boolean(error),
    required: Boolean(required),
  };

  return (
    <FieldContext.Provider value={value}>
      <div className={cn("flex flex-col gap-2", className)}>
        <div className={cn("flex items-baseline justify-between gap-3", hideLabel && !labelAside && "sr-only")}>
          <label htmlFor={id} className={cn("font-secondary text-sm font-medium text-ink", hideLabel && "sr-only")}>
            {label}
            {optional && <span className="font-normal text-ink-medium"> (optional)</span>}
          </label>
          {labelAside}
        </div>
        {children}
        {error ? (
          <p id={errorId} className="flex items-start gap-1.5 font-secondary text-sm text-state-error-strong">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : hint ? (
          <p id={hintId} className="font-secondary text-sm text-ink-medium">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}

/**
 * A group of radio-like choices (Buy / Sell / Both, delivery methods).
 * Uses a fieldset and legend so the question is read with each choice.
 */
export function ChoiceGroup({
  legend,
  children,
  error,
  hint,
  optional,
  className,
}: {
  legend: React.ReactNode;
  children: React.ReactNode;
  error?: React.ReactNode;
  hint?: React.ReactNode;
  optional?: boolean;
  className?: string;
}) {
  const autoId = React.useId();
  const errorId = error ? `choice-${autoId}-error` : undefined;
  const hintId = hint && !error ? `choice-${autoId}-hint` : undefined;
  return (
    <fieldset className={cn("flex flex-col gap-2", className)} aria-describedby={errorId ?? hintId}>
      <legend className="mb-2 font-secondary text-sm font-medium text-ink">
        {legend}
        {optional && <span className="font-normal text-ink-medium"> (optional)</span>}
      </legend>
      {children}
      {error ? (
        <p id={errorId} className="flex items-start gap-1.5 font-secondary text-sm text-state-error-strong">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={hintId} className="font-secondary text-sm text-ink-medium">
          {hint}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * One choice inside a ChoiceGroup: a real radio or checkbox, styled as a card
 * with a title and an optional line under it. Keyboard and screen readers get
 * native behaviour (arrow keys move between radios).
 */
export function Choice({
  id,
  type = "radio",
  name,
  value,
  checked,
  onChange,
  title,
  description,
  disabled,
}: {
  /** On the input, so an error can move focus to it. */
  id?: string;
  type?: "radio" | "checkbox";
  name: string;
  value: string;
  checked: boolean;
  onChange: (value: string, checked: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex min-h-12 cursor-pointer items-start gap-3 rounded-ui border bg-surface px-4 py-3 transition-colors duration-200 ease-out has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
        checked ? "border-ink bg-paper" : "border-ink/30 hover:border-ink/60",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <input
        id={id}
        type={type}
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(value, event.target.checked)}
        className="mt-0.5 size-4.5 shrink-0 cursor-pointer accent-ink"
      />
      <span className="flex flex-col gap-0.5">
        <span className="font-secondary text-base font-medium text-ink">{title}</span>
        {description && <span className="font-secondary text-sm text-ink-medium">{description}</span>}
      </span>
    </label>
  );
}
