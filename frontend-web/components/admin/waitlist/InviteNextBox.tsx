"use client";

import { useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

const MAX_BATCH = 200;

/** "Invite the next N": founding-group invites for whoever is next in the queue. */
export function InviteNextBox({ disabled, busy, onInvite }: { disabled: boolean; busy: boolean; onInvite: (count: number) => void }) {
  const [batchSize, setBatchSize] = useState("50");
  const [error, setError] = useState<string | null>(null);

  const invite = () => {
    const count = Math.floor(Number(batchSize));
    if (!Number.isFinite(count) || count < 1 || count > MAX_BATCH) {
      setError(`Invite between 1 and ${MAX_BATCH} people at a time.`);
      return;
    }
    setError(null);
    onInvite(count);
  };

  return (
    <section aria-labelledby="invite-next-heading" className="flex flex-col gap-4 rounded-card border border-ink-faint bg-surface p-4 sm:p-5 md:flex-row md:items-end">
      <div className="flex-1">
        <h2 id="invite-next-heading" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
          Invite to the founding group
        </h2>
        <p className="mt-0.5 text-sm text-ink/65">
          Emails each person a link to create their account. Their first purchase is fee-free (up to ₦3,000) within 90 days.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Next in queue" error={error ?? undefined} className="w-32">
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_BATCH}
            value={batchSize}
            onChange={(e) => setBatchSize(e.target.value)}
            className="text-right tabular-nums"
          />
        </Field>
        <Button className="mb-0.5" leadingIcon={<Mail />} loading={busy} disabled={disabled} onClick={invite}>
          Invite next
        </Button>
      </div>
    </section>
  );
}
