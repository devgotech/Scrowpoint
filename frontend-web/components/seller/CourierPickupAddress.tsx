"use client";

import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CourierAddressFields, EMPTY_COURIER_ADDRESS, courierAddressErrors } from "@/components/delivery/courier";
import { couriersApi, type CourierAddressDTO } from "@/lib/api";

/**
 * The seller's courier pickup address (card D6). Needed before a listing can
 * use Courier via Scrowpoint. Saved on the profile, sent to the courier only;
 * buyers never see it.
 */
export function CourierPickupAddress() {
  const [address, setAddress] = useState<CourierAddressDTO>(EMPTY_COURIER_ADDRESS);
  const [saved, setSaved] = useState<CourierAddressDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    couriersApi
      .pickupAddress()
      .then((res) => {
        if (!active) return;
        const a = res.ok ? res.data?.address : null;
        if (a) {
          setAddress({ ...EMPTY_COURIER_ADDRESS, ...a });
          setSaved(a);
        }
      })
      .catch(() => undefined)
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  const errors = showErrors ? courierAddressErrors(address) : {};
  const unchanged =
    saved !== null &&
    (["name", "phone", "street", "city", "state"] as const).every((k) => (saved[k] ?? "") === (address[k] ?? ""));

  const save = async () => {
    setShowErrors(true);
    setMessage(null);
    if (Object.keys(courierAddressErrors(address)).length > 0) return;
    setSaving(true);
    try {
      const res = await couriersApi.savePickupAddress(address);
      if (!res.ok || !res.data?.address) throw new Error(res.error || "We couldn't save the address.");
      setAddress({ ...EMPTY_COURIER_ADDRESS, ...res.data.address });
      setSaved(res.data.address);
      setMessage({ kind: "ok", text: "Pickup address saved." });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "We couldn't save the address." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 rounded-card border border-ink-faint bg-surface p-4 sm:p-5">
      <div className="space-y-1">
        <h4 className="font-primary text-sm font-bold text-ink">Where should the courier collect it?</h4>
        <p className="text-sm text-ink-medium">
          Your pickup address goes to the courier only. Buyers don&apos;t see it. It&apos;s used for all your courier
          listings.
        </p>
      </div>
      {loading ? (
        <p role="status" className="text-sm text-ink-medium">
          Loading your pickup address…
        </p>
      ) : (
        <>
          <CourierAddressFields idPrefix="pickup" value={address} onChange={setAddress} errors={errors} />
          {message && (
            <p
              role={message.kind === "error" ? "alert" : "status"}
              className={message.kind === "error" ? "text-sm text-state-error-strong" : "text-sm text-trust-strong"}
            >
              {message.text}
            </p>
          )}
          <Button type="button" variant="secondary" onClick={() => void save()} loading={saving} disabled={unchanged}>
            {saved ? (unchanged ? "Pickup address saved" : "Save pickup address") : "Save pickup address"}
          </Button>
        </>
      )}
    </div>
  );
}
