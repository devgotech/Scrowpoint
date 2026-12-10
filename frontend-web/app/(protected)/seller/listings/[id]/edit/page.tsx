"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { DeliverySettingsFields, toggleDeliveryMethod } from "@/components/seller/DeliverySettingsFields";
import {
  NIGERIAN_STATES,
  listingDeliveryMethods,
  listingsApi,
  type BackendListingDTO,
  type DeliveryFeeMode,
  type DeliveryMethod,
  type ListingDraftInput,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import ListingVideoField from "@/components/listing/ListingVideoField";
import { listingVideo, videoCodeFor } from "@/lib/listingVideo";

/**
 * Screen: Edit a listing (seller)
 * Route: app/(protected)/seller/listings/[id]/edit/page.tsx
 *
 * Price, condition, details, where it ships from and delivery. The device
 * itself (brand, model, IMEI) and its photos stay as published.
 */

type Condition = NonNullable<ListingDraftInput["condition"]>;

const CONDITIONS: { id: Condition; label: string }[] = [
  { id: "mint", label: "Mint" },
  { id: "good", label: "Good" },
  { id: "fair", label: "Fair" },
  { id: "salvage", label: "For parts" },
];

const inputClass =
  "h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none";

export default function EditListingPage() {
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  const id = params?.id ?? "";

  const [listing, setListing] = useState<BackendListingDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [price, setPrice] = useState(0);
  const [condition, setCondition] = useState<Condition>("good");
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
      const found = res.ok ? (res.data ?? []).find((l) => l.id === id) : undefined;
      if (!found || found.status === "draft") {
        setLoadError(res.ok ? "We couldn't find that listing." : res.error || "We couldn't load the listing.");
        return;
      }
      setListing(found);
      setPrice(found.price);
      setCondition(found.condition);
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
  }, [id]);

  const locked = listing && listing.status !== "live" && listing.status !== "removed";
  const needsPayment = methods.some((m) => m !== "local_handoff");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!listing) return;
    setSaveError(null);
    if (!(price > 0)) return setSaveError("Enter a price above ₦0.");
    if (!city.trim()) return setSaveError("Add the city or area it ships from.");
    if (methods.length === 0) return setSaveError("Choose at least one way the buyer can get it.");
    if (needsPayment && !feeMode) return setSaveError("Choose how the buyer pays for delivery.");
    const batteryValue = battery.trim() === "" ? undefined : Number(battery);
    if (batteryValue !== undefined && (!Number.isInteger(batteryValue) || batteryValue < 1 || batteryValue > 100)) {
      return setSaveError("Battery health is a percentage from 1 to 100.");
    }

    setSaving(true);
    const res = await listingsApi.update(listing.id, {
      price,
      condition,
      storage: storage.trim() || undefined,
      color: color.trim() || undefined,
      // 0 clears a saved figure; a console has no battery to report.
      batteryHealth: listing.category === "gaming" ? 0 : batteryValue ?? 0,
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
      setSaveError(res.error || "We couldn't save your changes. Please try again.");
      return;
    }
    router.push("/seller/listings");
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-3xl px-4 sm:px-8 space-y-8">
          <div className="pb-6 border-b border-ink-faint">
            <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em] mb-2">
              <Link
                href="/seller/listings"
                className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>My listings</span>
              </Link>
              <span aria-hidden="true" className="text-ink/25">
                /
              </span>
              <span className="font-bold text-ink">Edit</span>
            </div>
            <h1 className="font-primary text-3xl font-bold tracking-[-0.04em] text-ink">
              {listing ? [listing.brand, listing.model].filter(Boolean).join(" ") : "Edit listing"}
            </h1>
            <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
              Changes apply to new orders. The phone itself, its IMEI and photos stay as published; to change those,
              delete this listing and post it again. You can add or replace the inspection video at any time.
            </p>
          </div>

          {loadError ? (
            <div role="alert" className="border border-state-error/40 bg-state-error/10 p-4 text-xs text-state-error-strong rounded-card">
              {loadError}{" "}
              <Link href="/seller/listings" className="font-bold underline">
                Back to my listings
              </Link>
            </div>
          ) : !listing ? (
            <p className="font-mono text-xs uppercase tracking-wider text-ink/55">Loading the listing…</p>
          ) : locked ? (
            <div role="status" className="border border-ink-faint bg-surface p-5 text-sm text-ink/75 rounded-card">
              {listing.status === "sold"
                ? "This gadget has been sold, so the listing can't be changed."
                : "A buyer has an open order on this listing, so it can't be changed until that order is cancelled or completed."}
            </div>
          ) : (
            <>
            <form onSubmit={save} className="border border-ink-faint bg-surface p-6 sm:p-8 space-y-8 rounded-card">
              <section className="space-y-5">
                <span className="label block">[01] Price and condition</span>
                <div className="space-y-2">
                  <label htmlFor="edit-price" className="label block !opacity-100 text-ink font-bold">
                    Price (₦)
                  </label>
                  <input
                    id="edit-price"
                    type="number"
                    min={1}
                    step={1}
                    value={price || ""}
                    onChange={(e) => setPrice(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                    className={cn(inputClass, "font-mono text-lg font-bold")}
                  />
                </div>
                <div className="space-y-2">
                  <span className="label block !opacity-100 text-ink font-bold">Condition</span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="radiogroup" aria-label="Condition">
                    {CONDITIONS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={condition === c.id}
                        onClick={() => setCondition(c.id)}
                        className={cn(
                          "h-10 border font-mono text-xs uppercase tracking-wider rounded-ui transition-colors",
                          condition === c.id ? "bg-ink text-white border-ink font-bold" : "bg-surface text-ink/70 border-ink/15 hover:border-ink"
                        )}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              <section className="space-y-5">
                <span className="label block">[02] Details</span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <label htmlFor="edit-storage" className="label block !opacity-100 text-ink font-bold">
                      Storage
                    </label>
                    <input id="edit-storage" value={storage} onChange={(e) => setStorage(e.target.value)} placeholder="e.g. 256GB" className={inputClass} />
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="edit-color" className="label block !opacity-100 text-ink font-bold">
                      Colour
                    </label>
                    <input id="edit-color" value={color} onChange={(e) => setColor(e.target.value)} className={inputClass} />
                  </div>
                  {listing.category !== "gaming" && (
                  <div className="space-y-2">
                    <label htmlFor="edit-battery" className="label block !opacity-100 text-ink font-bold">
                      Battery health (%)
                    </label>
                    <input
                      id="edit-battery"
                      type="number"
                      min={1}
                      max={100}
                      value={battery}
                      onChange={(e) => setBattery(e.target.value)}
                      className={inputClass}
                    />
                    <p className="text-xs text-ink/65">Leave it empty if the device doesn&apos;t show it.</p>
                  </div>
                  )}
                </div>
                <div className="space-y-2">
                  <label htmlFor="edit-description" className="label block !opacity-100 text-ink font-bold">
                    Description
                  </label>
                  <textarea
                    id="edit-description"
                    rows={4}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full rounded-ui border border-ink/15 bg-surface px-3.5 py-3 text-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                  />
                </div>
              </section>

              <section className="space-y-6">
                <span className="label block">[03] Delivery</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label htmlFor="edit-state" className="label block !opacity-100 text-ink font-bold">
                      State it ships from
                    </label>
                    <select id="edit-state" value={stateName} onChange={(e) => setStateName(e.target.value)} className={inputClass}>
                      {NIGERIAN_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="edit-city" className="label block !opacity-100 text-ink font-bold">
                      City or area
                    </label>
                    <input id="edit-city" value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Ikeja" className={inputClass} />
                  </div>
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
              </section>

              {saveError && (
                <div role="alert" className="border border-state-error/40 bg-state-error/10 p-4 text-xs text-state-error-strong rounded-card">
                  {saveError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-ink-faint">
                <button
                  type="submit"
                  disabled={saving}
                  className="h-11 px-6 rounded-full bg-accent-orange hover:bg-accent-orange/90 text-white font-primary font-bold text-sm transition-colors disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save changes"}
                </button>
                <Link href="/seller/listings" className="h-11 px-4 inline-flex items-center font-mono text-xs uppercase tracking-wider text-ink/70 hover:text-ink">
                  Cancel
                </Link>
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
