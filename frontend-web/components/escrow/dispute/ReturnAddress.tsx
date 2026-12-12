"use client";

import React, { useEffect, useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import {
  CourierAddressFields,
  EMPTY_COURIER_ADDRESS,
  courierAddressErrors,
} from "@/components/delivery/courier";
import {
  disputesApi,
  type CourierAddressDTO,
  type ReturnAddressDTO,
} from "@/lib/api";
import {
  ErrorText,
  Note,
  primaryButton,
  secondaryButton,
  when,
} from "@/components/escrow/dispute/parts";

/** Longest note the seller can add to the return address (the API's limit). */
const MAX_NOTE = 300;
const ID_PREFIX = "return-address";

/**
 * The seller's return address, fetched when the seller has given one.
 * Personal data: fetched with no-store and never kept beyond the page.
 */
function useReturnAddress(disputeId: string, hasAddress: boolean, reload: number) {
  // What the last fetch got, for which dispute and reload; loading until it matches.
  const key = `${disputeId}:${reload}`;
  const [result, setResult] = useState<{ key: string; address: ReturnAddressDTO | null; error: string | null } | null>(
    null,
  );
  useEffect(() => {
    if (!hasAddress) return;
    let active = true;
    void disputesApi.returnAddress(disputeId).then((res) => {
      if (!active) return;
      if (!res.ok || !res.data) {
        setResult({
          key,
          address: null,
          error: res.error || "We couldn't load the return address. Refresh the page to try again.",
        });
        return;
      }
      setResult({ key, address: res.data.returnAddress, error: null });
    });
    return () => {
      active = false;
    };
  }, [disputeId, hasAddress, key]);
  const current = hasAddress && result?.key === key ? result : null;
  return {
    address: current?.address ?? null,
    loading: hasAddress && !current,
    error: current?.error ?? null,
  };
}

/** The address as the buyer, seller or staff read it. */
export function ReturnAddressDetails({ address }: { address: ReturnAddressDTO }) {
  return (
    <div className="space-y-1 text-sm text-ink">
      <p className="font-semibold">{address.name}</p>
      <p>{address.street}</p>
      <p>
        {address.city}, {address.state}
      </p>
      <p>
        Phone: <a href={`tel:${address.phone}`} className="underline underline-offset-4">{address.phone}</a>
      </p>
      {address.note && (
        <p className="text-ink/80 leading-relaxed">
          <span className="font-semibold text-ink">Seller&apos;s note:</span> {address.note}
        </p>
      )}
    </div>
  );
}

/** Buyer: where to send it back, above the tracking form. */
export function BuyerReturnAddress({ disputeId, hasAddress }: { disputeId: string; hasAddress: boolean }) {
  const { address, loading, error } = useReturnAddress(disputeId, hasAddress, 0);
  if (!hasAddress) return null;
  return (
    <Note>
      <div className="flex items-center gap-2 text-sm font-semibold text-ink">
        <MapPin className="h-4 w-4" aria-hidden="true" />
        <span>Send it back to</span>
      </div>
      {loading ? (
        <p className="text-sm text-ink/70">Loading the address…</p>
      ) : address ? (
        <ReturnAddressDetails address={address} />
      ) : (
        <ErrorText error={error} />
      )}
    </Note>
  );
}

/** Buyer: the return is waiting for the seller's address, so their clock hasn't started. */
export function WaitingForReturnAddress({ dueAt }: { dueAt: string }) {
  return (
    <Note>
      <p className="text-sm text-ink/80 leading-relaxed">
        Waiting for the seller&apos;s return address. Your 72 hours start once it&apos;s here; if they haven&apos;t
        given it by <span className="font-bold text-ink">{when(dueAt)}</span>, you&apos;re refunded and keep the
        gadget.
      </p>
    </Note>
  );
}

/**
 * Seller: give the return address (by dueAt), then see what they gave with
 * a Change button while the item hasn't been sent.
 */
export function SellerReturnAddress({
  disputeId,
  dueAt,
  hasAddress,
  onDone,
}: {
  disputeId: string;
  dueAt?: string;
  hasAddress: boolean;
  onDone: () => void;
}) {
  const [reload, setReload] = useState(0);
  const { address, loading, error: loadError } = useReturnAddress(disputeId, hasAddress, reload);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<CourierAddressDTO>(EMPTY_COURIER_ADDRESS);
  const [note, setNote] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const errors = showErrors ? courierAddressErrors(draft) : {};
  const noteError = showErrors && note.trim().length > MAX_NOTE ? `Keep the note to ${MAX_NOTE} characters` : undefined;
  const formOpen = !hasAddress || editing;

  const startEditing = () => {
    if (address) {
      setDraft({ name: address.name, phone: address.phone, street: address.street, city: address.city, state: address.state });
      setNote(address.note ?? "");
    }
    setShowErrors(false);
    setError(null);
    setEditing(true);
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = courierAddressErrors(draft);
    const first = (Object.keys(found) as (keyof CourierAddressDTO)[])[0];
    if (first || note.trim().length > MAX_NOTE) {
      setShowErrors(true);
      setError(null);
      document.getElementById(first ? `${ID_PREFIX}-${first}` : `${ID_PREFIX}-note`)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const res = await disputesApi.setReturnAddress(disputeId, {
      name: draft.name.trim(),
      phone: draft.phone.trim(),
      street: draft.street.trim(),
      city: draft.city.trim(),
      state: draft.state,
      note: note.trim() || undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "We couldn't save the address. Please try again.");
      return;
    }
    setEditing(false);
    setReload((n) => n + 1);
    onDone();
  };

  if (!formOpen) {
    return (
      <Note>
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <MapPin className="h-4 w-4" aria-hidden="true" />
          <span>Your return address</span>
        </div>
        {loading ? (
          <p className="text-sm text-ink/70">Loading the address…</p>
        ) : address ? (
          <ReturnAddressDetails address={address} />
        ) : (
          <ErrorText error={loadError} />
        )}
        <p className="text-sm text-ink/70">Only the buyer and Scrowpoint&apos;s mediators see it. We delete it 14 days after the order ends.</p>
        {address && (
          <button type="button" onClick={startEditing} className={secondaryButton}>
            Change
          </button>
        )}
      </Note>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate aria-labelledby="return-address-title">
      <div className="space-y-1.5">
        <p id="return-address-title" className="text-sm font-semibold text-ink">
          {editing ? "Change the return address" : "Where should the buyer send it back?"}
        </p>
        <p className="text-sm text-ink/80 leading-relaxed">
          {editing
            ? "The buyer gets 72 hours from now to send it to the new address."
            : "The buyer's 72 hours to send it start once you give it."}
          {!editing && dueAt ? (
            <>
              {" "}If we don&apos;t get a return address by <span className="font-bold text-ink">{when(dueAt)}</span>,
              the buyer is refunded and keeps the gadget.
            </>
          ) : null}
        </p>
      </div>
      <CourierAddressFields
        idPrefix={ID_PREFIX}
        value={draft}
        nameLabel="Name for the parcel"
        onChange={(next) => {
          setDraft(next);
          setError(null);
        }}
        errors={errors}
      />
      <Field
        label="Note for the buyer"
        id={`${ID_PREFIX}-note`}
        optional
        error={noteError}
        hint={`For example: "Or send it through Jibowu park, I'll collect." Up to ${MAX_NOTE} characters.`}
      >
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={MAX_NOTE} />
      </Field>
      <p className="text-sm text-ink/70">Only the buyer and Scrowpoint&apos;s mediators see it. We delete it 14 days after the order ends.</p>
      <ErrorText error={error} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <MapPin className="h-4 w-4 text-accent-orange" aria-hidden="true" />}
          <span>{busy ? "Saving…" : editing ? "Save the new address" : "Give the return address"}</span>
        </button>
        {editing && (
          <button type="button" disabled={busy} onClick={() => setEditing(false)} className={secondaryButton}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
