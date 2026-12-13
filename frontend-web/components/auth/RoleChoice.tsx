"use client";

import { ChoiceGroup } from "@/components/ui/field";
import type { UserRole } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";

export type SignUpChoice = "buy" | "sell" | "both";

const CHOICES: { value: SignUpChoice; label: string }[] = [
  { value: "buy", label: "Buy" },
  { value: "sell", label: "Sell" },
  { value: "both", label: "Both" },
];

/**
 * The API has buyer and seller accounts, and a seller account can also buy,
 * so "Both" is a seller account.
 */
export function roleForChoice(choice: SignUpChoice): UserRole {
  return choice === "buy" ? "buyer" : "seller";
}

/**
 * Buy / Sell / Both as one pill, like the waitlist. Real radio buttons, so
 * arrow keys move between them and screen readers say "1 of 3".
 */
export function RoleChoice({ value, onChange }: { value: SignUpChoice; onChange: (value: SignUpChoice) => void }) {
  return (
    <ChoiceGroup
      legend="I want to"
      hint={value === "buy" ? undefined : "You'll verify your ID before you post your first gadget."}
    >
      <div className="grid grid-cols-3 gap-1 rounded-full border border-ink/50 bg-surface p-1">
        {CHOICES.map((choice) => (
          <label
            key={choice.value}
            className={cn(
              "flex h-11 cursor-pointer items-center justify-center rounded-full font-secondary text-sm font-medium transition-colors duration-200 ease-out motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
              value === choice.value ? "bg-ink text-surface" : "text-ink-medium hover:bg-ink/5 hover:text-ink",
            )}
          >
            <input
              type="radio"
              name="signup-role"
              value={choice.value}
              checked={value === choice.value}
              onChange={() => onChange(choice.value)}
              className="sr-only"
            />
            {choice.label}
          </label>
        ))}
      </div>
    </ChoiceGroup>
  );
}
