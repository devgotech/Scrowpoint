"use client";

import { useState } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { saveFriendCode } from "@/components/referrals/ReferralCapture";
import { authTextLink } from "@/components/auth/AuthCard";

/**
 * A friend's referral code on sign-up: filled in from `?ref=` or an earlier
 * visit, shown as a line with "Change", or a link that opens the field.
 */
export function FriendCodeField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);

  if (value && !open) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 font-secondary text-sm text-ink-medium">
        Friend&apos;s invite code
        <span className="font-mono font-medium text-ink" translate="no">
          {value}
        </span>
        <button type="button" onClick={() => setOpen(true)} className={authTextLink}>
          Change
        </button>
      </p>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${authTextLink} self-start`}>
        Have a friend&apos;s invite code?
      </button>
    );
  }

  return (
    <Field label="Friend's invite code" optional hint="You'll get 50% off the escrow fee on your first purchase.">
      <Input
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value.toUpperCase().replace(/\s+/g, ""))}
        onBlur={() => saveFriendCode(value)}
        placeholder="SP-XXXX-XXXXXX"
        maxLength={40}
        className="font-mono"
        translate="no"
      />
    </Field>
  );
}
