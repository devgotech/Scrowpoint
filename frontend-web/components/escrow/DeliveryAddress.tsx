"use client";

import React, { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { ordersApi, type CourierAddressDTO } from "@/lib/api";

/**
 * The buyer's delivery address when the seller sends it with their own
 * courier, or because the one Scrowpoint books isn't coming
 * (context_docs/16_delivery_methods.md). The server decides who may
 * see it: the buyer, the seller once it's paid, and admins; it's gone 14
 * days after the order ends. Anything else (other delivery methods, before
 * payment for the seller, deleted) shows nothing here.
 */
export function DeliveryAddress({
  orderId,
  title,
  note,
  refreshKey,
}: {
  orderId: string;
  title: string;
  note?: string;
  refreshKey?: string;
}) {
  const [loaded, setLoaded] = useState<{ key: string; address: CourierAddressDTO | null } | null>(null);
  const key = `${orderId}|${refreshKey ?? ""}`;

  useEffect(() => {
    let active = true;
    ordersApi
      .deliveryAddress(orderId)
      .then((res) => active && setLoaded({ key, address: res.ok && res.data ? res.data.deliveryAddress : null }))
      .catch(() => active && setLoaded({ key, address: null }));
    return () => {
      active = false;
    };
  }, [orderId, key]);

  const address = loaded?.key === key ? loaded.address : null;
  if (!address) return null;
  return (
    <section aria-label={title} className="space-y-2 rounded-ui border border-ink/15 bg-surface-muted p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
        <MapPin className="size-4 text-ink-medium" aria-hidden="true" />
        {title}
      </h3>
      <address className="space-y-0.5 text-sm not-italic">
        <span className="block font-medium">{address.name}</span>
        <span className="block tabular-nums">
          <a href={`tel:${address.phone}`} className="underline underline-offset-4">
            {address.phone}
          </a>
        </span>
        <span className="block">{address.street}</span>
        <span className="block">{[address.city, address.state].filter(Boolean).join(", ")}</span>
      </address>
      {note && <p className="text-sm text-ink-medium">{note}</p>}
    </section>
  );
}
