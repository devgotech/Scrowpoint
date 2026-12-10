"use client";

import React, { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { DeliverySettingsFields, toggleDeliveryMethod } from "@/components/seller/DeliverySettingsFields";
import { PageHeading } from "@/components/ui/page-heading";
import { Button, ButtonLink } from "@/components/ui/button";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { ListSkeleton, LoadError } from "@/components/ui/states";
import {
  NIGERIAN_STATES,
  listingDeliveryMethods,
  listingsApi,
  type BackendListingDTO,
  type DeliveryFeeMode,
  type DeliveryMethod,
} from "@/lib/api";
import { LISTING_CONDITIONS, asCategory, categoryConfig, type ListingCondition } from "@/lib/listingCategories";
import { listingPhotoUrls } from "@/lib/listingView";
import ListingVideoField from "@/components/listing/ListingVideoField";
import { listingVideo, videoCodeFor } from "@/lib/listingVideo";

/**
 * Screen: Edit a listing (seller)
 * Route: app/(protected)/seller/listings/[id]/edit/page.tsx
 *
 * Price, condition, details, where it ships from and delivery, with the same
 * fields as the sell form. The gadget itself (brand, model, IMEI) and its
 * photos stay as published.
 */

type FieldKey = "price" | "battery" | "notes" | "city" | "delivery";

export default function EditListingPage() {
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  const id = params?.id ?? "";

  const [listing, setListing] = useState<BackendListingDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const formRef = useRef<HTMLFormElement>(null);

  const [price, setPrice] = useState(0);
  const [condition, setCondition] = useState<ListingCondition>("good");
  const [storage, setStorage] = useState("");
  const [color, setColor] = useState("");
  const [battery, setBattery] = useState<string>("");
  const [description, setDescription] = useState("");
  const [stateName, setStateName] = useState("Lagos");
  const [city, setCity] = useState("");
  const [methods, setMethods] = useState<DeliveryMethod[]>(["shipping"]);
  const [feeMode, setFeeMode] = useState<DeliveryFeeMode | "">("");
  const [feeSame, setFeeSame] = useState(0);
  const [feeOther, setFeeOther] = useState(0);

  useEffect(() => {
    let active = true;
    listingsApi.mine().then((res) => {
      if (!active) return;
      if (!res.ok) {
        setLoadError(res.error || "Check your connection and try again.");
        return;
      }
      const found = (res.data ?? []).find((l) => l.id === id);
      if (!found || found.status === "draft") {
        setLoadError("We couldn't find that listing among yours.");
        return;
      }
      setLoadError(null);
      setListing(found);
      setPrice(found.price);
      setCondition(found.condition as ListingCondition);
      setStorage(found.storage ?? "");
      setColor(found.color ?? "");
      setBattery(found.batteryHealth ? String(found.batteryHealth) : "");
      setDescription(found.description ?? "");
      setStateName(found.locationState || "Lagos");
      setCity(found.locationCity ?? "");
      setMethods(listingDeliveryMethods(found));
      setFeeMode(found.deliveryFeeMode ?? "");
      setFeeSame(found.deliveryFeeSameState ?? 0);
      setFeeOther(found.deliveryFeeOtherState ?? 0);
    });
    return () => {
      active = false;
    };
  }, [id, version]);

  const cat = categoryConfig(asCategory(listing?.category));
  const storageOptions = storage && !cat.storages.includes(storage) ? [storage, ...cat.storages] : cat.storages;
  const locked = listing && listing.status !== "live" && listing.status !== "removed";
  const needsPayment = methods.some((m) => m !== "local_handoff");
  const title = listing ? [listing.brand, listing.model].filter(Boolean).join(" ") : "Edit listing";
  const photos = listing ? listingPhotoUrls(listing, 240) : [];

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!listing) return;
    setSaveError(null);
    const batteryValue = cat.hasBattery && battery.trim() !== "" ? Number(battery) : undefined;
    const next: Partial<Record<FieldKey, string>> = {};
    if (!(price > 0)) next.price = "Enter a price above ₦0.";
    if (batteryValue !== undefined && (!Number.isInteger(batteryValue) || batteryValue < 1 || batteryValue > 100)) {
      next.battery = "Enter a whole number from 1 to 100, or leave it empty.";
    }
    if (condition === "salvage" && !description.trim()) next.notes = "Say what doesn't work.";
    if (!city.trim()) next.city = "Add the city or area it ships from.";
    if (methods.length === 0) next.delivery = "Choose at least one way the buyer can get it.";
    else if (needsPayment && !feeMode) next.delivery = "Choose how the buyer pays for delivery.";
    setErrors(next);
    if (Object.keys(next).length > 0) {
      // Take the seller to the first problem.
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>("[aria-invalid='true'], [data-error]")?.focus());
      return;
    }

    setSaving(true);
    const res = await listingsApi.update(listing.id, {
      price,
      condition,
      storage: storage.trim() || undefined,
      color: color.trim() || undefined,
      // 0 clears a saved figure; a gadget without a battery figure reports none.
      batteryHealth: batteryValue ?? 0,
      description: description.trim() || undefined,
      locationState: stateName,
      locationCity: city.trim(),
      deliveryMethods: methods,
      deliveryFeeMode: needsPayment && feeMode ? feeMode : undefined,
      deliveryFeeSameState: feeMode === "checkout" ? feeSame : undefined,
      deliveryFeeOtherState: feeMode === "checkout" ? feeOther : undefined,
    });
    setSaving(false);
    if (!res.ok) {
      setSaveError(res.error || "We couldn't save your changes. Try again.");
      return;
    }
    router.push("/seller/listings");
  };

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />

      <main className="w-full flex-1 py-8 sm:py-12">
        <div className="mx-auto max-w-3xl space-y-6 px-4 sm:px-8">
          <PageHeading
            back={{ href: "/seller/listings", label: "Your listings" }}
            title={title}
            description="Changes apply to new orders. A buyer who has already ordered keeps the price and delivery they agreed to."
          />

          {loadError ? (
            <LoadError title="We couldn't load this listing" description={loadError} onRetry={() => setVersion((v) => v + 1)} />
          ) : !listing ? (
            <ListSkeleton rows={3} />
          ) : locked ? (
            <div role="status" className="space-y-4 rounded-card border border-ink/15 bg-surface p-6">
              <p className="text-base">
                {listing.status === "sold"
                  ? "This gadget has been sold, so the listing can't be changed."
                  : "A buyer has an open order on this listing, so it can't be changed until that order is cancelled or finished."}
              </p>
              <ButtonLink href="/seller/listings" variant="secondary">
                Back to your listings
              </ButtonLink>
            </div>
          ) : (
            <>
              {/* What can't change, and why. */}
              <section aria-labelledby="fixed-title" className="rounded-card border border-ink/15 bg-surface p-5 sm:p-6">
                <h2 id="fixed-title" className="flex items-center gap-2 text-base font-semibold">
                  <Lock className="size-4 text-ink-medium" aria-hidden="true" />
                  Stays as published
                </h2>
                <p className="mt-1 text-sm text-ink-medium">
                  The gadget, its IMEI or serial, and its photos can&apos;t change, so buyers know they&apos;re getting what
                  they saw. To change them, delete this listing and post it again.
                </p>
                <div className="mt-4 flex items-center gap-3">
                  <div className="flex gap-2 overflow-x-auto">
                    {photos.slice(0, 5).map((src, i) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={src} src={src} alt={`Photo ${i + 1}`} className="size-16 shrink-0 rounded-ui border border-ink/10 object-cover" />
                    ))}
                  </div>
                  {listing.imeiLast4 && (
                    <p className="ms-auto shrink-0 text-sm text-ink-medium">
                      IMEI or serial ending <span className="font-mono text-ink">{listing.imeiLast4}</span>
                    </p>
                  )}
                </div>
              </section>

              <form ref={formRef} onSubmit={save} noValidate className="space-y-10 rounded-card border border-ink/15 bg-surface p-5 sm:p-8">
                <section aria-labelledby="price-title" className="space-y-6">
                  <h2 id="price-title" className="font-primary text-xl font-semibold tracking-[-0.02em]">
                    Price and condition
                  </h2>
                  <Field label="Your price" hint="All of it is paid to you. The buyer pays the escrow fee on top." error={errors.price} id="edit-price" required>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1000}
                      leading="₦"
                      value={price || ""}
                      onChange={(e) => setPrice(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                      className="font-semibold tabular-nums"
                    />
                  </Field>
                  <ChoiceGroup legend="Condition">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {LISTING_CONDITIONS.map((item) => (
                        <Choice
                          key={item.id}
                          name="edit-condition"
                          value={item.id}
                          checked={condition === item.id}
                          onChange={() => setCondition(item.id)}
                          title={item.title}
                          description={item.description}
                        />
                      ))}
                    </div>
                  </ChoiceGroup>
                </section>

                <section aria-labelledby="details-title" className="space-y-6">
                  <h2 id="details-title" className="font-primary text-xl font-semibold tracking-[-0.02em]">
                    Details
                  </h2>
                  <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                    <Field label="Storage" id="edit-storage" optional>
                      <Select value={storage} onChange={(e) => setStorage(e.target.value)} placeholder="Choose a size">
                        {storageOptions.map((size) => (
                          <option key={size} value={size}>
                            {size}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Colour" hint={cat.colorExample} id="edit-color" optional>
                      <Input value={color} onChange={(e) => setColor(e.target.value)} />
                    </Field>
                  </div>
                  {cat.hasBattery && (
                    <Field label="Battery health" hint={cat.batteryHint} error={errors.battery} id="edit-battery" optional>
                      <div className="relative max-w-40">
                        <Input
                          id="edit-battery"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={100}
                          value={battery}
                          onChange={(e) => setBattery(e.target.value)}
                          className="pr-10"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-ink/55" aria-hidden="true">
                          %
                        </span>
                      </div>
                    </Field>
                  )}
                  <Field
                    label="Notes for the buyer"
                    hint="What's in the box (charger, cables, receipt), any repairs, and anything a buyer should know."
                    error={errors.notes}
                    optional={condition !== "salvage"}
                    required={condition === "salvage"}
                    id="edit-notes"
                  >
                    <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
                  </Field>
                </section>

                <section aria-labelledby="delivery-title" className="space-y-6">
                  <h2 id="delivery-title" className="font-primary text-xl font-semibold tracking-[-0.02em]">
                    Where it ships from and delivery
                  </h2>
                  <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                    <Field label="State it ships from" id="edit-state" required>
                      <Select value={stateName} onChange={(e) => setStateName(e.target.value)}>
                        {NIGERIAN_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="City or area" hint="e.g. Ikeja" error={errors.city} id="edit-city" required>
                      <Input value={city} onChange={(e) => setCity(e.target.value)} autoComplete="address-level2" />
                    </Field>
                  </div>
                  <DeliverySettingsFields
                    methods={methods}
                    onToggleMethod={(m) => setMethods((current) => toggleDeliveryMethod(current, m))}
                    feeMode={feeMode}
                    onFeeModeChange={setFeeMode}
                    feeSameState={feeSame}
                    onFeeSameStateChange={setFeeSame}
                    feeOtherState={feeOther}
                    onFeeOtherStateChange={setFeeOther}
                    stateName={stateName}
                  />
                  {errors.delivery && (
                    <p role="alert" data-error tabIndex={-1} className="text-sm text-state-error-strong focus:outline-none">
                      {errors.delivery}
                    </p>
                  )}
                </section>

                {saveError && (
                  <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
                    {saveError}
                  </p>
                )}

                <div className="flex flex-col-reverse gap-3 border-t border-ink/10 pt-6 sm:flex-row sm:justify-end">
                  <ButtonLink href="/seller/listings" variant="secondary">
                    Cancel
                  </ButtonLink>
                  <Button type="submit" loading={saving} disabled={saving}>
                    {saving ? "Saving" : "Save changes"}
                  </Button>
                </div>
              </form>

              {/* The video saves on its own, without "Save changes". */}
              <ListingVideoField
                video={listingVideo(listing)}
                code={videoCodeFor(listing.id)}
                attach={(url, seconds) => listingsApi.setVideo(listing.id, url, seconds)}
                remove={() => listingsApi.removeVideo(listing.id)}
                onChange={(video) =>
                  setListing((current) =>
                    current
                      ? { ...current, media: [...(current.media ?? []).filter((m) => m.mediaType !== "video"), ...(video ? [video] : [])] }
                      : current
                  )
                }
              />
            </>
          )}
        </div>
      </main>

      <DashboardUtilityBar />
    </div>
  );
}
