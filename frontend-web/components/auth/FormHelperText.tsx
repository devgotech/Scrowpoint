import React from "react";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * One line of help or feedback under a control, with an icon so the meaning
 * doesn't rest on colour alone. Inside a form, prefer the `hint` and `error`
 * of <Field> (components/ui/field), which also link the text to the input.
 */

export interface FormHelperTextProps {
  children: React.ReactNode;
  variant?: "default" | "error" | "success" | "warning";
  className?: string;
  icon?: boolean;
}

const STYLES = {
  default: { text: "text-ink-medium", Icon: Info },
  error: { text: "text-state-error-strong", Icon: AlertCircle },
  success: { text: "text-trust-strong", Icon: CheckCircle2 },
  warning: { text: "text-state-warning-strong", Icon: AlertCircle },
};

export function FormHelperText({ children, variant = "default", className, icon = true }: FormHelperTextProps) {
  const { text, Icon } = STYLES[variant];
  return (
    <p className={cn("mt-1.5 flex items-start gap-1.5 font-secondary text-sm", text, className)}>
      {icon && <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
      <span>{children}</span>
    </p>
  );
}

export default FormHelperText;
