"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input, type InputProps } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface PasswordInputProps extends Omit<InputProps, "type"> {
  /** Shown as text. Pass with onVisibleChange to share one toggle between fields. */
  visible?: boolean;
  onVisibleChange?: (visible: boolean) => void;
  /** Hide the eye button (e.g. on a confirm field that follows another's toggle). */
  hideToggle?: boolean;
}

/**
 * A password input with a show/hide button. Paste stays allowed. Put it inside
 * a <Field> for the label and error.
 */
export const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ visible: visibleProp, onVisibleChange, hideToggle, className, ...props }, ref) => {
    const [ownVisible, setOwnVisible] = React.useState(false);
    const visible = visibleProp ?? ownVisible;
    const toggle = () => {
      if (onVisibleChange) onVisibleChange(!visible);
      else setOwnVisible(!visible);
    };

    return (
      <div className="relative">
        <Input
          ref={ref}
          type={visible ? "text" : "password"}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          {...props}
          className={cn(!hideToggle && "pr-13", className)}
        />
        {!hideToggle && (
          <button
            type="button"
            onClick={toggle}
            aria-pressed={visible}
            className="absolute right-0.5 top-0.5 inline-flex size-11 items-center justify-center rounded-ui text-ink-medium transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink motion-reduce:transition-none"
          >
            {visible ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
            <span className="sr-only">Show password</span>
          </button>
        )}
      </div>
    );
  },
);
PasswordInput.displayName = "PasswordInput";
