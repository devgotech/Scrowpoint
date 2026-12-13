"use client";

import { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { useAuth } from "@/components/providers/AuthContext";
import { reviewsApi } from "@/lib/api";
import { GadgetListingCard, type DeviceCondition } from "@/components/GadgetListingCard";
import type { PostGadgetForm } from "./usePostGadget";

/** "How buyers will see it": the real marketplace card, plus how payment works. */
export function ListingPreview({ form }: { form: PostGadgetForm }) {
  const { user } = useAuth();
  // The seller's real rating, so the card shows what buyers see (not "New seller" for someone with reviews).
  const [rating, setRating] = useState<{ sellerId: string; avg: number; count: number } | null>(null);
  const sellerId = user?.id;
  useEffect(() => {
    if (!sellerId) return;
    let live = true;
    void reviewsApi.forSeller(sellerId).then((res) => {
      if (live && res.ok && res.data) setRating({ sellerId, avg: res.data.ratingAvg, count: res.data.ratingCount });
    });
    return () => {
      live = false;
    };
  }, [sellerId]);
  const own = rating && rating.sellerId === sellerId ? rating : null;
  const { title, cat, brand, model, category, askingPriceKobo, condition, orderedPhotos, pickupCity, stateRegion, batteryNumber, storage } =
    form;

  return (
    <>
      <div inert className="mx-auto max-w-72 lg:max-w-none">
        <GadgetListingCard
          showSaveButton={false}
          href="#"
          listing={{
            id: "preview",
            title: title || `Your ${cat.noun}`,
            brand: brand || undefined,
            model: model.trim() || (brand ? undefined : `Your ${cat.noun}`),
            category,
            price: askingPriceKobo,
            condition: (condition || "") as DeviceCondition,
            images: orderedPhotos[0] ? [orderedPhotos[0].url] : [],
            location: [pickupCity.trim(), stateRegion].filter(Boolean).join(", "),
            batteryHealth: batteryNumber,
            storage: storage || undefined,
            sellerName: user?.name?.trim().split(/\s+/)[0],
            sellerRating: own?.avg,
            sellerRatingCount: own?.count,
          }}
        />
      </div>
      <ul className="mt-5 space-y-2.5 text-sm text-ink-medium">
        <li className="flex items-start gap-2">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-trust-strong" aria-hidden="true" />
          <span>The buyer pays first. Send it only when your order page says the payment is held.</span>
        </li>
        <li className="flex items-start gap-2">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-trust-strong" aria-hidden="true" />
          <span>You&apos;re paid when the buyer accepts it, or when their 48 hours to check it end with no problem reported.</span>
        </li>
      </ul>
    </>
  );
}
