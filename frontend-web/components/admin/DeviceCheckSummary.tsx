import React from "react";
import { ScanLine } from "lucide-react";
import { ProofPhotos } from "@/components/escrow/DeviceCheckPanel";
import type { DeviceCheckDTO } from "@/lib/api";

function Ending({ last4 }: { last4?: string }) {
  return last4 ? (
    <span className="font-mono font-bold text-ink tracking-wider">••••&thinsp;{last4}</span>
  ) : (
    <span className="text-ink/55">—</span>
  );
}

/**
 * For the mediator: the device's IMEI or serial at each step (listing,
 * packing, return), side by side, with the photos taken at each step.
 */
export function DeviceCheckSummary({ check }: { check: DeviceCheckDTO }) {
  const returned = check.dispute?.returnCheck;
  const columns = [
    { label: "Listed", value: <Ending last4={check.listingImeiLast4} />, photos: [] },
    { label: "Packed by seller", value: <Ending last4={check.shippedImeiLast4} />, photos: check.packingPhotos },
    {
      label: "Sent back by buyer",
      value: check.dispute?.returnShippedAt ? <span className="text-ink/75">sent</span> : <span className="text-ink/55">—</span>,
      photos: check.returnPhotos,
    },
    {
      label: "Found by seller",
      value: returned ? (
        <span>
          <Ending last4={returned.imeiFoundLast4} />{" "}
          <span className={returned.imeiMatches ? "text-trust-strong" : "text-state-error-strong"}>
            {returned.imeiMatches ? "matches" : "doesn't match"}
          </span>
          {!returned.conditionOk && <span className="text-state-warning-strong">, condition disputed</span>}
        </span>
      ) : (
        <span className="text-ink/55">—</span>
      ),
      photos: check.returnCheckPhotos,
    },
  ];

  return (
    <div className="border border-ink-faint bg-surface p-6 space-y-4 rounded-card">
      <div className="flex items-center gap-2.5 pb-3 border-b border-ink-faint">
        <ScanLine className="h-4 w-4 text-accent-orange" />
        <span className="font-primary text-sm font-bold tracking-[-0.02em] text-ink">Device check</span>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {columns.map((column) => (
          <div key={column.label} className="space-y-1.5">
            <dt className="font-mono text-caption uppercase tracking-wider text-ink/60">{column.label}</dt>
            <dd className="text-xs space-y-2">
              <div>{column.value}</div>
              <ProofPhotos photos={column.photos} label={column.label} />
            </dd>
          </div>
        ))}
      </dl>
      {returned?.notes && (
        <p className="font-secondary text-xs text-ink/80 leading-relaxed">
          Seller on the return: &ldquo;{returned.notes}&rdquo;
        </p>
      )}
    </div>
  );
}
