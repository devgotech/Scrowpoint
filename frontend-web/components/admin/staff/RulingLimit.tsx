"use client";

import { useState } from "react";
import { adminApi, type StaffMemberDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/components/admin/list/format";

/** A mediator's ruling limit, with a small form to change it. */
export function RulingLimit({ member, onSaved }: { member: StaffMemberDTO; onSaved: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(member.rulingLimit ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    const amount = Number(value.replace(/[^0-9.]/g, "")) || 0;
    const result = await adminApi.setRulingLimit(member.id, amount);
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error || "Could not save the limit.");
      return;
    }
    setEditing(false);
    onSaved(`${member.name} can now rule on cases up to ${formatMoney(result.data.staff.rulingLimit ?? amount)}.`);
  };

  if (!editing) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2">
        <span className="tabular-nums">Up to {formatMoney(member.rulingLimit ?? 0)}</span>
        <Button variant="link" className="min-h-11" onClick={() => setEditing(true)} aria-label={`Change ${member.name}'s ruling limit`}>
          Change
        </Button>
      </span>
    );
  }
  return (
    <div className="w-56 space-y-2">
      <Field label={`Ruling limit for ${member.name}`} hideLabel hint="0 restores the default (₦500,000)." error={error ?? undefined}>
        <Input inputMode="numeric" leading="₦" value={value} onChange={(event) => setValue(event.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button loading={busy} onClick={() => void save()}>
          Save
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
