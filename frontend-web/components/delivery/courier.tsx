"use client";

import React, { useEffect, useState } from "react";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { NIGERIAN_STATES, couriersApi, type CourierAddressDTO } from "@/lib/api";

/**
 * Courier via Scrowpoint (card D6, context_docs/16_delivery_methods.md).
 * Off unless the server has a courier provider; then nothing here shows.
 */

let statusCache: Promise<boolean> | null = null;

/** Whether courier via Scrowpoint is switched on; null while asking. Asked once per page load. */
export function useCourierEnabled(): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    if (!statusCache) {
      statusCache = couriersApi
        .status()
        .then((res) => Boolean(res.ok && res.data?.enabled))
        .catch(() => false);
    }
    void statusCache.then((on) => {
      if (!on) statusCache = null; // ask again next time; it may have been a blip
      if (active) setEnabled(on);
    });
    return () => {
      active = false;
    };
  }, []);
  return enabled;
}

export const EMPTY_COURIER_ADDRESS: CourierAddressDTO = { name: "", phone: "", street: "", city: "", state: "" };

/** What's missing from an address, by field, in plain words. */
export function courierAddressErrors(a: CourierAddressDTO): Partial<Record<keyof CourierAddressDTO, string>> {
  const errors: Partial<Record<keyof CourierAddressDTO, string>> = {};
  if (!a.name.trim()) errors.name = "Enter the name the courier asks for";
  const digits = a.phone.replace(/\D/g, "");
  if (!/^(0[789]\d{9}|234[789]\d{9})$/.test(digits)) errors.phone = "Enter a mobile number, like 08031234567";
  if (!a.street.trim()) errors.street = "Enter the street address";
  if (!a.city.trim()) errors.city = "Enter the city or town";
  if (!a.state) errors.state = "Choose the state";
  return errors;
}

/** Name, phone, street, city and state for the courier. */
export function CourierAddressFields({
  idPrefix,
  value,
  onChange,
  errors = {},
  nameLabel = "Full name",
}: {
  idPrefix: string;
  value: CourierAddressDTO;
  onChange: (next: CourierAddressDTO) => void;
  errors?: Partial<Record<keyof CourierAddressDTO, string>>;
  nameLabel?: string;
}) {
  const set = (key: keyof CourierAddressDTO) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    onChange({ ...value, [key]: e.target.value });
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label={nameLabel} id={`${idPrefix}-name`} error={errors.name} required>
        <Input value={value.name} onChange={set("name")} autoComplete="name" maxLength={80} />
      </Field>
      <Field label="Phone number" id={`${idPrefix}-phone`} error={errors.phone} hint="The courier calls this number." required>
        <Input value={value.phone} onChange={set("phone")} type="tel" inputMode="tel" autoComplete="tel" maxLength={20} />
      </Field>
      <Field label="Street address" id={`${idPrefix}-street`} error={errors.street} className="sm:col-span-2" required>
        <Input value={value.street} onChange={set("street")} autoComplete="street-address" maxLength={160} />
      </Field>
      <Field label="City or town" id={`${idPrefix}-city`} error={errors.city} required>
        <Input value={value.city} onChange={set("city")} autoComplete="address-level2" maxLength={60} />
      </Field>
      <Field label="State" id={`${idPrefix}-state`} error={errors.state} required>
        <Select value={value.state} onChange={set("state")} placeholder="Choose the state">
          {NIGERIAN_STATES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
