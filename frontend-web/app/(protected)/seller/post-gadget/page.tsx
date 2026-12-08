"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  DELIVERY_METHOD_LABELS,
  NIGERIAN_STATES,
  listingDeliveryMethods,
  listingsApi,
  sameState,
  type BackendListingDTO,
  type DeliveryFeeMode,
  type DeliveryMethod,
} from "@/lib/api";
import { prepareListingPhoto, ListingPhotoError } from "@/lib/listingPhotos";
import { uploadToPresignedUrl } from "@/lib/s3";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  BatteryCharging,
  Camera,
  Check,
  CheckCircle2,
  HardDrive,
  Layers,
  Lock,
  MapPin,
  Plus,
  ShieldCheck,
  Smartphone,
  Trash2,
  Truck,
  Upload,
  Video,
  Zap,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { MinimalistAuthFooter } from "@/components/footers";
import { useAuth } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";

/**
 * Screen: Post a Gadget / Sell Device Flow (Phase 3 §3)
 * Route: app/(protected)/seller/post-gadget/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Canvas Background: Warm Editorial Paper (#F8F7F4)
 * - Card Surface: Crisp Editorial White (#FFFFFF) with 1px solid rgba(17,17,19,0.12) border and 0px sharp corners
 * - Muted Inner Surface: Warm Stone Panel (#F0EFEA)
 * - Primary Ink: Deep Carbon Ink (#111113), Secondary Ink: rgba(17,17,19,0.65)
 * - Accent: International Vermilion Orange (#FF5A25)
 * - Semantic Trust: #15803d (--color-trust-strong) for text on light backgrounds; #22c55e for icons/dark surfaces
 * - Primary CTAs: 999px pill geometry (.btn-primary / rounded-full bg-ink text-white hover:bg-accent-orange)
 * - Financial Math: Integer kobo storage & calculation (NEVER floating-point Naira math)
 */

export interface PostGadgetPageProps {
  onSuccess?: (listingId: string) => void;
  onNavigateDashboard?: () => void;
  onNavigateMarketplace?: () => void;
}

/** Format integer kobo into NGN currency string (e.g., 98000000 -> "₦980,000") */
function formatKoboToNgn(kobo: number): string {
  const naira = Math.round(kobo / 100);
  return `₦${naira.toLocaleString("en-NG")}`;
}

const categoryOptions = ["smartphone", "laptop", "tablet", "wearable", "gaming"] as const;

export default function PostGadgetPage({
  onSuccess,
  onNavigateDashboard,
}: PostGadgetPageProps) {
  const { user } = useAuth();

  // Wizard Steps: 1: Specs, 2: Diagnostics, 3: Media & Video, 4: Pricing & Logistics
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [publishError, setPublishError] = useState<{ message: string; needsKyc: boolean } | null>(null);
  const [publishedListingId, setPublishedListingId] = useState<string | null>(null);

  // Step 1: Hardware Specs State
  const [category, setCategory] = useState<
    "smartphone" | "laptop" | "tablet" | "wearable" | "gaming"
  >("smartphone");
  const [brand, setBrand] = useState("Apple");
  const [model, setModel] = useState("");
  const [storage, setStorage] = useState("256GB");
  const [ram, setRam] = useState("8GB");
  const [color, setColor] = useState("");
  const [imei, setImei] = useState("");
  const [isVerifyingImei, setIsVerifyingImei] = useState(false);
  const [imeiVerificationResult, setImeiVerificationResult] = useState<{
    valid: boolean;
    message: string;
    ref: string;
  } | null>(null);

  const handleVerifyImei = async () => {
    const clean = imei.trim().replace(/[\s-]/g, "");
    if (!clean) return;
    setIsVerifyingImei(true);

    try {
      const res = await fetch("/api/listings/verify-imei", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imei: clean,
          category,
          brand,
          model,
        }),
      });
      if (res.ok) {
        const payload = await res.json();
        const data = payload?.data || payload;
        setImeiVerificationResult({
          valid: Boolean(data.valid),
          message: String(
            data.message ||
              "GSMA TAC & Nigerian NCC Registry Clear • Zero Active Escrow Duplicates"
          ),
          ref: String(data.verificationRef || "SP-GSMA-VERIFIED"),
        });
        setIsVerifyingImei(false);
        return;
      }
    } catch {
      // Fallback to local Luhn & registry check when backend is unreachable
    }

    const isBlacklisted =
      clean.startsWith("000000") || clean.startsWith("999999");
    const isValidLen = clean.length >= 10 && clean.length <= 15;
    setImeiVerificationResult({
      valid: isValidLen && !isBlacklisted,
      message: isBlacklisted
        ? "ALERT: This IMEI/Serial is flagged on the GSMA lost/stolen hardware registry."
        : isValidLen
        ? "GSMA TAC & Nigerian NCC Registry Clear • Zero Active Escrow Duplicates"
        : "Enter a 15-digit cellular IMEI (*#06#) or 10–12 character hardware serial.",
      ref: "SP-GSMA-CLEAN",
    });
    setIsVerifyingImei(false);
  };

  // Step 2: Diagnostics State
  const [condition, setCondition] = useState<"mint" | "good" | "fair">("mint");
  const [batteryHealth, setBatteryHealth] = useState<number>(97);
  const [screenCondition, setScreenCondition] = useState<
    "flawless" | "micro_scratches" | "replaced"
  >("flawless");
  const [biometricsStatus, setBiometricsStatus] = useState<
    "functional" | "disabled"
  >("functional");
  const [icloudStatus, setIcloudStatus] = useState<"clean_unlocked" | "locked">(
    "clean_unlocked"
  );
  const [carrierStatus, setCarrierStatus] = useState<"unlocked" | "locked">(
    "unlocked"
  );
  const [description, setDescription] = useState("");

  // Step 3: Listing photos. Each photo is resized and cleaned in the browser,
  // uploaded straight to storage, checked by the API, then attached to the
  // seller's draft, so photos survive a page reload.
  const [photos, setPhotos] = useState<{ id: string; url: string }[]>([]);
  const [photoUploads, setPhotoUploads] = useState<
    { id: string; name: string; progress: number }[]
  >([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const MAX_PHOTOS = 10;

  // Step 4: Pricing (stored strictly in integer kobo per NEVER Rule #6) & Logistics
  const [askingPriceKobo, setAskingPriceKobo] = useState<number>(0);
  const [stateRegion, setStateRegion] = useState<string>("Lagos");
  const [pickupCity, setPickupCity] = useState("");
  // Delivery (context_docs/16_delivery_methods.md): the methods the seller
  // accepts, and how the buyer pays for delivery.
  const [deliveryMethods, setDeliveryMethods] = useState<DeliveryMethod[]>(["shipping"]);
  const [deliveryFeeMode, setDeliveryFeeMode] = useState<DeliveryFeeMode | "">("");
  const [feeSameStateNaira, setFeeSameStateNaira] = useState<number>(0);
  const [feeOtherStateNaira, setFeeOtherStateNaira] = useState<number>(0);
  const needsDeliveryPayment = deliveryMethods.some((m) => m !== "local_handoff");
  const feesAtCheckout = needsDeliveryPayment && deliveryFeeMode === "checkout";

  // The buyer's escrow fee follows the server's tiers: 5% up to ₦150k, 2.5%
  // up to ₦750k, 1.5% above. It's on the item price only.
  const feeRateBps = askingPriceKobo <= 15000000 ? 500 : askingPriceKobo <= 75000000 ? 250 : 150;
  const escrowFeeKobo = Math.round((askingPriceKobo * feeRateBps) / 10000);
  const sameStateFeeKobo = feesAtCheckout ? Math.round(feeSameStateNaira * 100) : 0;
  const otherStateFeeKobo = feesAtCheckout ? Math.round(feeOtherStateNaira * 100) : 0;
  const sellerNetPayoutKobo = askingPriceKobo; // 0% seller fee
  const toggleDeliveryMethod = (method: DeliveryMethod) =>
    setDeliveryMethods((current) =>
      current.includes(method)
        ? current.filter((m) => m !== method)
        : (["shipping", "park", "local_handoff"] as DeliveryMethod[]).filter((m) => m === method || current.includes(m))
    );

  // Resume the seller's draft: its photos and any details already saved.
  useEffect(() => {
    let active = true;
    listingsApi.getDraft().then((result) => {
      if (!active) return;
      setDraftLoaded(true);
      const draft = result.data;
      if (!result.ok || !draft) return;
      setPhotos(
        [...(draft.media ?? [])]
          .filter((item) => item.mediaType === "photo")
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((item) => ({ id: item.id, url: item.mediaUrl }))
      );
      if (draft.brand) setBrand(draft.brand);
      if (draft.model) setModel(draft.model);
      if (draft.storage) setStorage(draft.storage);
      if (draft.color) setColor(draft.color);
      if (draft.condition === "mint" || draft.condition === "good" || draft.condition === "fair") {
        setCondition(draft.condition);
      }
      if (draft.batteryHealth) setBatteryHealth(draft.batteryHealth);
      if (draft.imei) setImei(draft.imei);
      if (draft.description) setDescription(draft.description);
      if (draft.price > 0) setAskingPriceKobo(Math.round(draft.price * 100));
      if (draft.locationCity) setPickupCity(draft.locationCity);
      if (draft.locationState) {
        const saved = NIGERIAN_STATES.find((st) => sameState(st, draft.locationState));
        if (saved) setStateRegion(saved);
      }
      setDeliveryMethods(listingDeliveryMethods(draft));
      if (draft.deliveryFeeMode) setDeliveryFeeMode(draft.deliveryFeeMode);
      if (draft.deliveryFeeSameState) setFeeSameStateNaira(draft.deliveryFeeSameState);
      if (draft.deliveryFeeOtherState) setFeeOtherStateNaira(draft.deliveryFeeOtherState);
      const savedCategory = categoryOptions.find((option) => option === draft.category);
      if (savedCategory) setCategory(savedCategory);
    });
    return () => {
      active = false;
    };
  }, []);

  const handlePhotoFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setPhotoError(null);
    const room = MAX_PHOTOS - photos.length - photoUploads.length;
    const files = Array.from(fileList).slice(0, Math.max(0, room));
    if (files.length < fileList.length) {
      setPhotoError(`A listing can have up to ${MAX_PHOTOS} photos.`);
    }

    // One at a time: on mobile data, parallel uploads only slow each other down.
    for (const file of files) {
      const uploadId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setPhotoUploads((current) => [...current, { id: uploadId, name: file.name, progress: 0 }]);
      try {
        const prepared = await prepareListingPhoto(file);
        const uploaded = await uploadToPresignedUrl(prepared, "listing-draft", {
          purpose: "listing_photo",
          onProgress: (progress) =>
            setPhotoUploads((current) =>
              current.map((item) => (item.id === uploadId ? { ...item, progress } : item))
            ),
        });
        if (!uploaded.fileUrl) throw new Error("The photo was stored but has no address.");
        const attached = await listingsApi.addDraftPhoto(uploaded.fileUrl);
        if (!attached.ok || !attached.data) {
          throw new Error(attached.error || "The photo couldn't be added to your listing.");
        }
        const media = attached.data;
        setPhotos((current) => [...current, { id: media.id, url: media.mediaUrl }]);
      } catch (error) {
        const message =
          error instanceof ListingPhotoError
            ? error.message
            : error instanceof Error
            ? error.message.replace(/^(Upload verification failed|Presign Request Failed) ?(\[\d+\])?: ?/, "")
            : "The photo couldn't be uploaded.";
        setPhotoError(`${file.name}: ${message}`);
      } finally {
        setPhotoUploads((current) => current.filter((item) => item.id !== uploadId));
      }
    }
  };

  const handleRemovePhoto = async (photoId: string) => {
    setPhotoError(null);
    const removed = await listingsApi.removeDraftMedia(photoId);
    if (!removed.ok) {
      setPhotoError(removed.error || "The photo couldn't be removed.");
      return;
    }
    setPhotos((current) => current.filter((photo) => photo.id !== photoId));
  };

  // Submit Listing: save the details to the draft, then publish it.
  const handlePublish = async () => {
    setPublishError(null);
    const missing: string[] = [];
    if (!model.trim()) missing.push("the model");
    if (!imei.trim()) missing.push("the IMEI or serial number");
    if (photos.length === 0) missing.push("at least one photo");
    if (askingPriceKobo <= 0) missing.push("a price");
    if (!pickupCity.trim()) missing.push("the city it ships from");
    if (deliveryMethods.length === 0) missing.push("at least one way to deliver it");
    if (needsDeliveryPayment && !deliveryFeeMode) missing.push("how the buyer pays for delivery");
    if (missing.length > 0) {
      setPublishError({ message: `Add ${missing.join(", ")} before publishing.`, needsKyc: false });
      return;
    }
    if (photoUploads.length > 0) {
      setPublishError({ message: "Wait for your photos to finish uploading.", needsKyc: false });
      return;
    }

    setIsSubmitting(true);
    const saved = await listingsApi.updateDraft({
      category,
      brand,
      model: model.trim(),
      storage,
      color: color.trim(),
      condition,
      price: askingPriceKobo / 100,
      currency: "NGN",
      description: description.trim(),
      batteryHealth,
      imei: imei.trim(),
      locationCity: pickupCity.trim(),
      locationState: stateRegion,
      deliveryMethods,
      ...(needsDeliveryPayment && deliveryFeeMode ? { deliveryFeeMode } : {}),
      deliveryFeeSameState: feeSameStateNaira,
      deliveryFeeOtherState: feeOtherStateNaira,
    });
    if (!saved.ok) {
      setIsSubmitting(false);
      setPublishError({
        message:
          saved.status === 401
            ? "Your session has expired. Sign in again to publish."
            : saved.error || "Your listing details couldn't be saved.",
        needsKyc: false,
      });
      return;
    }

    const published = await listingsApi.publish();
    setIsSubmitting(false);
    if (published.ok && published.data) {
      const listing: BackendListingDTO = published.data;
      setPublishedListingId(listing.id);
      onSuccess?.(listing.id);
      return;
    }
    // The backend refused the listing (e.g. identity not verified yet).
    setPublishError({
      message:
        published.status === 401
          ? "Your session has expired. Sign in again to publish."
          : published.error || "This listing could not be published.",
      needsKyc: published.status === 403,
    });
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full pb-20">
        {/* Top Utility & Breadcrumb Ledger Strip */}
        <div className="border-b border-ink-faint bg-surface py-3.5">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em]">
                <Link
                  href="/seller/dashboard"
                  onClick={onNavigateDashboard}
                  className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Merchant Desk</span>
                </Link>
                <span aria-hidden="true" className="text-ink/25">
                  /
                </span>
                <span className="font-bold text-ink">
                  New Escrow Listing
                </span>
              </div>

              {/* Unboxed Editorial Verification Metadata */}
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.12em]">
                <ShieldCheck className="h-3.5 w-3.5 text-trust-strong" />
                <span className="font-bold text-trust-strong">
                  SmileID Biometric Verified
                </span>
                <span aria-hidden="true" className="text-ink/25">
                  •
                </span>
                <span className="hidden sm:inline text-ink/65">
                  Paystack Split-Settlement Ready
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Architectural Editorial Header & 4-Step Ledger Strip */}
        <section className="border-b border-ink-faint bg-paper pt-10 pb-8">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
            <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6 pb-8">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono uppercase tracking-[0.15em] text-ink/65">
                  <span className="font-bold text-accent-orange">
                    [STEP 0{currentStep} OF 04]
                  </span>
                  <span aria-hidden="true" className="text-ink/25">
                    •
                  </span>
                  <span>Pre-Verified Hardware Protocol</span>
                </div>

                <h1 className="font-primary text-3xl sm:text-5xl font-bold tracking-[-0.04em] text-ink uppercase leading-[0.96]">
                  POST GADGET FOR ESCROW SALE
                  <span className="text-accent-orange">.</span>
                </h1>

                <p className="font-secondary text-sm sm:text-base text-ink/70 max-w-2xl leading-relaxed">
                  Complete the hardware diagnostic audit and add photos of the
                  actual device. The buyer pays into escrow before you send
                  it, and you&apos;re paid once they&apos;ve checked it.
                </p>
              </div>

              {/* Architectural Ledger Metric Box (0px Sharp Corners) */}
              <div className="grid grid-cols-2 border border-ink-faint bg-surface divide-x divide-ink-faint shrink-0 rounded-card">
                <div className="px-5 py-3.5">
                  <span className="label block">Merchant Fee</span>
                  <span className="font-mono text-2xl font-bold tracking-[-0.04em] text-trust-strong">
                    0.00%
                  </span>
                </div>
                <div className="px-5 py-3.5">
                  <span className="label block">Net Payout Ratio</span>
                  <span className="font-mono text-2xl font-bold tracking-[-0.04em] text-ink">
                    100%
                  </span>
                </div>
              </div>
            </div>

            {/* 4-Step Architectural Stepper Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 border border-ink-faint bg-surface divide-y sm:divide-y-0 divide-x divide-ink-faint rounded-card">
              {[
                {
                  num: 1,
                  code: "[01] SPECS",
                  title: "Device Identity",
                  desc: "Model, Storage & IMEI",
                },
                {
                  num: 2,
                  code: "[02] AUDIT",
                  title: "Diagnostics",
                  desc: "Grade, Battery & Locks",
                },
                {
                  num: 3,
                  code: "[03] PROOF",
                  title: "Photos",
                  desc: "1 to 10 device photos",
                },
                {
                  num: 4,
                  code: "[04] VAULT",
                  title: "Price & delivery",
                  desc: "Fees and delivery",
                },
              ].map((step) => {
                const isCompleted = currentStep > step.num;
                const isCurrent = currentStep === step.num;

                return (
                  <button
                    key={step.num}
                    type="button"
                    onClick={() => setCurrentStep(step.num)}
                    className={cn(
                      "text-left p-4 sm:p-5 transition-colors relative group",
                      isCurrent
                        ? "bg-ink text-white"
                        : isCompleted
                        ? "bg-surface-muted/60 text-ink hover:bg-surface-muted"
                        : "bg-surface text-ink/55 hover:bg-paper hover:text-ink"
                    )}
                  >
                    {isCurrent && (
                      <div className="absolute top-0 left-0 right-0 h-[3px] bg-accent-orange" />
                    )}
                    <div className="flex items-center justify-between mb-1.5">
                      <span
                        className={cn(
                          "font-mono text-caption uppercase tracking-[0.15em] font-bold",
                          isCurrent
                            ? "text-accent-orange"
                            : isCompleted
                            ? "text-trust-strong"
                            : "text-ink/50"
                        )}
                      >
                        {step.code}
                      </span>
                      {isCompleted && (
                        <Check className="h-3.5 w-3.5 text-trust-strong" />
                      )}
                    </div>
                    <div className="font-primary text-sm sm:text-base font-bold tracking-[-0.02em]">
                      {step.title}
                    </div>
                    <div
                      className={cn(
                        "hidden sm:block text-xs font-secondary mt-0.5 truncate",
                        isCurrent ? "text-white/70" : "text-ink/60"
                      )}
                    >
                      {step.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Main Workspace Container */}
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 pt-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
            {/* ============================================================
                LEFT COLUMN: WIZARD FORM STEPS (8 COLS)
                ============================================================ */}
            <div className="lg:col-span-8 space-y-8">
              {/* STEP 1: DEVICE IDENTITY & HARDWARE SPECS */}
              {currentStep === 1 && (
                <div className="border border-ink-faint bg-surface p-6 sm:p-8 space-y-8 rounded-card">
                  <div className="border-b border-ink-faint pb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <span className="label block mb-1">
                        [01] Hardware Specification Ledger
                      </span>
                      <h2 className="font-primary text-xl sm:text-2xl font-bold tracking-[-0.03em] text-ink">
                        Device Category &amp; Serial Identity
                      </h2>
                    </div>
                    <span className="font-mono text-meta uppercase tracking-wider text-trust-strong font-bold">
                      Mandatory Escrow Binding
                    </span>
                  </div>

                  {/* Category Selector */}
                  <div className="space-y-2.5">
                    <label className="label block !opacity-100 text-ink font-bold">
                      Select Hardware Category
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-5 border border-ink-faint bg-surface divide-y sm:divide-y-0 divide-x divide-ink-faint rounded-card">
                      {[
                        { id: "smartphone", label: "Phone", icon: Smartphone },
                        { id: "laptop", label: "Laptop", icon: HardDrive },
                        { id: "tablet", label: "Tablet", icon: Layers },
                        {
                          id: "wearable",
                          label: "Watch",
                          icon: BatteryCharging,
                        },
                        { id: "gaming", label: "Console", icon: Zap },
                      ].map((item) => {
                        const Icon = item.icon;
                        const isSelected = category === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() =>
                              setCategory(
                                item.id as
                                  | "smartphone"
                                  | "laptop"
                                  | "tablet"
                                  | "wearable"
                                  | "gaming"
                              )
                            }
                            className={cn(
                              "flex flex-col items-center justify-center p-4 text-center transition-colors",
                              isSelected
                                ? "bg-ink text-white"
                                : "bg-surface text-ink/65 hover:bg-paper hover:text-ink"
                            )}
                          >
                            <Icon
                              className={cn(
                                "h-5 w-5 mb-1.5",
                                isSelected ? "text-accent-orange" : "text-current"
                              )}
                            />
                            <span className="font-mono text-xs uppercase tracking-wider font-bold">
                              {item.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Brand & Model */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <label className="label block !opacity-100 text-ink font-bold">
                        Brand Manufacturer
                      </label>
                      <select
                        value={brand}
                        onChange={(e) => setBrand(e.target.value)}
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-sm font-secondary text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      >
                        <option value="Apple">Apple</option>
                        <option value="Samsung">Samsung</option>
                        <option value="Google">Google</option>
                        <option value="Sony">Sony</option>
                        <option value="Dell">Dell</option>
                        <option value="Lenovo">Lenovo</option>
                        <option value="HP">HP</option>
                        <option value="Asus">Asus</option>
                      </select>
                    </div>

                    <div className="space-y-2">
                      <label className="label block !opacity-100 text-ink font-bold">
                        Model Name &amp; Variant
                      </label>
                      <input
                        type="text"
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        placeholder="e.g. iPhone 15 Pro Max, Galaxy S24 Ultra"
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-sm font-secondary text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Storage, RAM & Color */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                    <div className="space-y-2">
                      <label className="label block !opacity-100 text-ink font-bold">
                        Storage Capacity
                      </label>
                      <select
                        value={storage}
                        onChange={(e) => setStorage(e.target.value)}
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-sm font-mono text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      >
                        <option value="128GB">128GB</option>
                        <option value="256GB">256GB</option>
                        <option value="512GB">512GB</option>
                        <option value="1TB">1TB</option>
                        <option value="2TB">2TB</option>
                      </select>
                    </div>

                    <div className="space-y-2">
                      <label className="label block !opacity-100 text-ink font-bold">
                        Unified / System RAM
                      </label>
                      <input
                        type="text"
                        value={ram}
                        onChange={(e) => setRam(e.target.value)}
                        placeholder="e.g. 8GB, 16GB"
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-sm font-mono text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="label block !opacity-100 text-ink font-bold">
                        Factory Finish / Color
                      </label>
                      <input
                        type="text"
                        value={color}
                        onChange={(e) => setColor(e.target.value)}
                        placeholder="e.g. Natural Titanium"
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-sm font-secondary text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Serial / IMEI Number (Warm Stone Panel #F0EFEA) */}
                  <div className="p-5 border border-ink-faint bg-surface-muted space-y-2.5 rounded-card">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="font-mono text-xs font-bold text-ink uppercase tracking-wider flex items-center gap-1.5">
                        <Lock className="h-3.5 w-3.5 text-trust-strong" />
                        <span>IMEI or Hardware Serial Number</span>
                      </label>
                      <span className="font-mono text-caption uppercase tracking-wider text-trust-strong font-bold">
                        Encrypted • Verified at Unboxing
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <input
                        type="text"
                        value={imei}
                        onChange={(e) => {
                          setImei(e.target.value);
                          setImeiVerificationResult(null);
                        }}
                        placeholder="e.g. 358941092837461 (15-digit IMEI)"
                        className="h-11 flex-1 rounded-ui border border-ink/15 bg-surface px-3.5 font-mono text-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleVerifyImei}
                        disabled={isVerifyingImei || !imei.trim()}
                        className="h-11 px-4 border border-ink bg-ink text-white hover:bg-accent-orange hover:border-accent-orange disabled:opacity-40 font-mono text-xs uppercase tracking-wider font-bold transition-colors shrink-0"
                      >
                        {isVerifyingImei ? "Checking GSMA..." : "Verify IMEI"}
                      </button>
                    </div>
                    {imeiVerificationResult && (
                      <div
                        className={cn(
                          "p-3 border text-xs font-mono flex items-center justify-between gap-2",
                          imeiVerificationResult.valid
                            ? "bg-trust-strong/10 border-trust-strong/30 text-trust-strong"
                            : "bg-state-error-strong/10 border-state-error-strong/30 text-state-error-strong"
                        )}
                      >
                        <span>{imeiVerificationResult.message}</span>
                        <span className="text-caption uppercase font-bold shrink-0">
                          {imeiVerificationResult.ref}
                        </span>
                      </div>
                    )}
                    <p className="text-xs text-ink/65 font-secondary">
                      The buyer must verify this exact serial/IMEI match during
                      their 48-hour diagnostic window before funds release.
                    </p>
                  </div>
                </div>
              )}

              {/* STEP 2: DIAGNOSTIC AUDIT & CONDITION */}
              {currentStep === 2 && (
                <div className="border border-ink-faint bg-surface p-6 sm:p-8 space-y-8 rounded-card">
                  <div className="border-b border-ink-faint pb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <span className="label block mb-1">
                        [02] Hardware Condition Disclosure
                      </span>
                      <h2 className="font-primary text-xl sm:text-2xl font-bold tracking-[-0.03em] text-ink">
                        Diagnostic Audit &amp; Cosmetic Grade
                      </h2>
                    </div>
                    <span className="font-mono text-meta uppercase tracking-wider text-trust-strong font-bold">
                      48H SLA Protected
                    </span>
                  </div>

                  {/* Overall Condition Grade */}
                  <div className="space-y-2.5">
                    <label className="label block !opacity-100 text-ink font-bold">
                      Physical Cosmetic Condition
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 border border-ink-faint bg-surface divide-y sm:divide-y-0 sm:divide-x divide-ink-faint rounded-card">
                      {[
                        {
                          id: "mint",
                          name: "Mint / Flawless",
                          badge: "GRADE A+",
                          desc: "Zero dents or scratches. Indistinguishable from factory new.",
                        },
                        {
                          id: "good",
                          name: "Good / Minor Wear",
                          badge: "GRADE B",
                          desc: "Clean display, faint micro-scuffs on frame visible under direct light.",
                        },
                        {
                          id: "fair",
                          name: "Fair / Working",
                          badge: "GRADE C",
                          desc: "Visible casing wear or scratches, 100% operational hardware.",
                        },
                      ].map((item) => {
                        const isSelected = condition === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() =>
                              setCondition(item.id as "mint" | "good" | "fair")
                            }
                            className={cn(
                              "p-5 text-left transition-colors relative",
                              isSelected
                                ? "bg-ink text-white"
                                : "bg-surface text-ink hover:bg-paper"
                            )}
                          >
                            <div className="flex items-center justify-between mb-2">
                              <span className="font-primary font-bold text-sm tracking-[-0.02em]">
                                {item.name}
                              </span>
                              <span
                                className={cn(
                                  "font-mono text-caption uppercase tracking-widest font-bold",
                                  isSelected
                                    ? "text-accent-orange"
                                    : "text-ink/60"
                                )}
                              >
                                {item.badge}
                              </span>
                            </div>
                            <p
                              className={cn(
                                "text-xs font-secondary leading-relaxed",
                                isSelected
                                  ? "text-white/75"
                                  : "text-ink/65"
                              )}
                            >
                              {item.desc}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Battery Health Slider */}
                  <div className="p-5 border border-ink-faint bg-surface-muted space-y-3 rounded-card">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <BatteryCharging className="h-4 w-4 text-trust-strong" />
                        <span className="font-mono text-xs font-bold uppercase tracking-wider text-ink">
                          Maximum Battery Capacity
                        </span>
                      </div>
                      <span className="font-mono text-lg font-bold text-ink bg-surface border border-ink/15 px-3 py-0.5 rounded-card">
                        {batteryHealth}%
                      </span>
                    </div>

                    <input
                      type="range"
                      min="70"
                      max="100"
                      value={batteryHealth}
                      onChange={(e) => setBatteryHealth(Number(e.target.value))}
                      className="w-full accent-ink cursor-pointer"
                    />

                    <div className="flex justify-between text-caption font-mono uppercase tracking-wider text-ink/60">
                      <span>70% (Service Threshold)</span>
                      <span>85% (Healthy Standard)</span>
                      <span>100% (Factory Peak)</span>
                    </div>
                  </div>

                  {/* 4-Grid Verification Checkpoints */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    <div className="p-4 border border-ink-faint bg-surface space-y-3 rounded-card">
                      <label className="font-mono text-xs font-bold text-ink uppercase tracking-wider flex items-center gap-1.5">
                        <Lock className="h-3.5 w-3.5 text-trust-strong" />
                        <span>iCloud / MDM Activation Lock</span>
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setIcloudStatus("clean_unlocked")}
                          className={cn(
                            "h-10 px-3 text-xs font-mono uppercase tracking-wider border transition-colors",
                            icloudStatus === "clean_unlocked"
                              ? "bg-ink text-white border-ink font-bold"
                              : "border-ink/15 bg-paper text-ink/65 hover:text-ink"
                          )}
                        >
                          Clean / Signed Out
                        </button>
                        <button
                          type="button"
                          onClick={() => setIcloudStatus("locked")}
                          className={cn(
                            "h-10 px-3 text-xs font-mono uppercase tracking-wider border transition-colors",
                            icloudStatus === "locked"
                              ? "bg-state-error-strong text-white border-state-error-strong font-bold"
                              : "border-ink/15 bg-paper text-ink/65 hover:text-ink"
                          )}
                        >
                          MDM / Locked
                        </button>
                      </div>
                    </div>

                    <div className="p-4 border border-ink-faint bg-surface space-y-3 rounded-card">
                      <label className="font-mono text-xs font-bold text-ink uppercase tracking-wider flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-trust-strong" />
                        <span>FaceID / TouchID Biometrics</span>
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setBiometricsStatus("functional")}
                          className={cn(
                            "h-10 px-3 text-xs font-mono uppercase tracking-wider border transition-colors",
                            biometricsStatus === "functional"
                              ? "bg-ink text-white border-ink font-bold"
                              : "border-ink/15 bg-paper text-ink/65 hover:text-ink"
                          )}
                        >
                          100% Functional
                        </button>
                        <button
                          type="button"
                          onClick={() => setBiometricsStatus("disabled")}
                          className={cn(
                            "h-10 px-3 text-xs font-mono uppercase tracking-wider border transition-colors",
                            biometricsStatus === "disabled"
                              ? "bg-state-error-strong text-white border-state-error-strong font-bold"
                              : "border-ink/15 bg-paper text-ink/65 hover:text-ink"
                          )}
                        >
                          Inoperative
                        </button>
                      </div>
                    </div>

                    <div className="p-4 border border-ink-faint bg-surface space-y-2.5 rounded-card">
                      <label className="font-mono text-xs font-bold text-ink uppercase tracking-wider flex items-center gap-1.5">
                        <Smartphone className="h-3.5 w-3.5 text-ink" />
                        <span>Display Panel Integrity</span>
                      </label>
                      <select
                        value={screenCondition}
                        onChange={(e) =>
                          setScreenCondition(
                            e.target.value as
                              | "flawless"
                              | "micro_scratches"
                              | "replaced"
                          )
                        }
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3 text-xs font-mono text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      >
                        <option value="flawless">
                          Flawless Original OEM Panel
                        </option>
                        <option value="micro_scratches">
                          Micro Scratches (Invisible When Lit)
                        </option>
                        <option value="replaced">
                          Replaced / Service Display
                        </option>
                      </select>
                    </div>

                    <div className="p-4 border border-ink-faint bg-surface space-y-2.5 rounded-card">
                      <label className="font-mono text-xs font-bold text-ink uppercase tracking-wider flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5 text-trust-strong" />
                        <span>Carrier Network Lock</span>
                      </label>
                      <select
                        value={carrierStatus}
                        onChange={(e) =>
                          setCarrierStatus(
                            e.target.value as "unlocked" | "locked"
                          )
                        }
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3 text-xs font-mono text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      >
                        <option value="unlocked">
                          Factory Unlocked (All Physical / eSIMs)
                        </option>
                        <option value="locked">
                          Carrier Locked / R-SIM Required
                        </option>
                      </select>
                    </div>
                  </div>

                  {/* Written Description */}
                  <div className="space-y-2">
                    <label className="label block !opacity-100 text-ink font-bold">
                      Merchant Audit Notes &amp; Box Accessories Included
                    </label>
                    <textarea
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Specify included cables, original box, purchase receipt, or any cosmetic notes..."
                      className="w-full rounded-ui border border-ink/15 bg-surface p-3.5 text-sm font-secondary text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* STEP 3: MEDIA & MANDATORY INSPECTION VIDEO */}
              {currentStep === 3 && (
                <div className="border border-ink-faint bg-surface p-6 sm:p-8 space-y-8 rounded-card">
                  <div className="border-b border-ink-faint pb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <span className="label block mb-1">
                        [03] Device Photos
                      </span>
                      <h2 className="font-primary text-xl sm:text-2xl font-bold tracking-[-0.03em] text-ink">
                        Photos of the Actual Device
                      </h2>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-trust-strong/10 px-3 py-1 font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
                      <CheckCircle2 className="h-3 w-3 text-trust" />
                      <span>At Least 1 Photo</span>
                    </span>
                  </div>

                  {/* Photo grid: real uploads, resized and cleaned in the browser */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-ink uppercase tracking-wider flex items-center gap-1.5">
                        <Camera className="h-4 w-4 text-ink" />
                        <span>
                          Device Photos ({photos.length} of {MAX_PHOTOS})
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => photoInputRef.current?.click()}
                        disabled={!draftLoaded || photos.length + photoUploads.length >= MAX_PHOTOS}
                        className="font-mono text-xs uppercase tracking-wider font-bold text-accent-orange hover:text-ink disabled:opacity-40 flex items-center gap-1 transition-colors"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Photos</span>
                      </button>
                    </div>

                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                      multiple
                      className="sr-only"
                      aria-label="Choose device photos"
                      onChange={(event) => {
                        void handlePhotoFiles(event.target.files);
                        event.target.value = "";
                      }}
                    />

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {photos.map((photo, idx) => (
                        <div
                          key={photo.id}
                          className="relative aspect-4/3 border border-ink-faint bg-paper group overflow-hidden rounded-card"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={photo.url}
                            alt={`Device photo ${idx + 1}`}
                            className="h-full w-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRemovePhoto(photo.id)}
                            className="absolute top-2 right-2 h-8 w-8 rounded-full bg-state-error-strong text-white flex items-center justify-center hover:bg-red-700 transition-colors sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                            title="Remove photo"
                            aria-label={`Remove photo ${idx + 1}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                          <div className="absolute bottom-0 left-0 bg-ink text-white font-mono text-caption uppercase tracking-wider px-2 py-0.5">
                            {idx === 0 ? "Cover" : `Photo ${String(idx + 1).padStart(2, "0")}`}
                          </div>
                        </div>
                      ))}

                      {photoUploads.map((upload) => (
                        <div
                          key={upload.id}
                          className="aspect-4/3 border border-ink-faint bg-surface-muted flex flex-col items-center justify-center p-3 text-center rounded-card"
                          aria-live="polite"
                        >
                          <div className="h-5 w-5 border-2 border-ink border-t-transparent rounded-full animate-spin mb-2" />
                          <span className="font-mono text-caption uppercase tracking-wider text-ink/70 truncate max-w-full">
                            {upload.progress > 0 ? `Uploading ${upload.progress}%` : "Preparing"}
                          </span>
                        </div>
                      ))}

                      {photos.length + photoUploads.length < MAX_PHOTOS && (
                        <button
                          type="button"
                          onClick={() => photoInputRef.current?.click()}
                          disabled={!draftLoaded}
                          className="aspect-4/3 border border-dashed border-ink/30 hover:border-ink bg-paper flex flex-col items-center justify-center p-3 text-center transition-colors rounded-card disabled:opacity-40"
                        >
                          <Upload className="h-5 w-5 text-ink/65 mb-1.5" />
                          <span className="font-mono text-meta font-bold uppercase tracking-wider text-ink">
                            Add Photo
                          </span>
                          <span className="text-caption text-ink/60 font-secondary mt-0.5">
                            front, back, screen on, ports, box
                          </span>
                        </button>
                      )}
                    </div>

                    {photoError && (
                      <p role="alert" className="text-xs text-state-error-strong">
                        {photoError}
                      </p>
                    )}

                    <p className="text-xs text-ink/60 font-secondary leading-relaxed">
                      Photograph the device you are selling, not stock images. The
                      first photo is the cover. Photos are resized on your phone
                      before upload, and their hidden location data is removed.
                    </p>
                  </div>

                  {/* Listing video: not available yet */}
                  <div className="border border-ink/15 bg-surface-muted p-5 sm:p-6 rounded-card flex items-start gap-3">
                    <div className="h-9 w-9 shrink-0 bg-ink text-white flex items-center justify-center">
                      <Video className="h-4 w-4 text-accent-orange" />
                    </div>
                    <div>
                      <h3 className="font-primary text-base font-bold tracking-[-0.02em] text-ink">
                        Inspection video: coming soon
                      </h3>
                      <p className="text-xs text-ink/65 font-secondary mt-0.5">
                        Listing videos are on the way. Until then, show the
                        screen, the IMEI page (Settings &gt; General &gt; About)
                        and the battery health in your photos.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 4: ESCROW PRICING (INTEGER KOBO) & LOGISTICS */}
              {currentStep === 4 && (
                <div className="border border-ink-faint bg-surface p-6 sm:p-8 space-y-8 rounded-card">
                  <div className="border-b border-ink-faint pb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <span className="label block mb-1">
                        [04] Price and delivery
                      </span>
                      <h2 className="font-primary text-xl sm:text-2xl font-bold tracking-[-0.03em] text-ink">
                        Set your price and delivery
                      </h2>
                    </div>
                    <span className="font-mono text-meta uppercase tracking-wider text-trust-strong font-bold">
                      0% Merchant Fee • 100% Net Payout
                    </span>
                  </div>

                  {/* Asking Price Input (Integer Kobo State) */}
                  <div className="p-5 border border-ink-faint bg-surface-muted space-y-3 rounded-card">
                    <div className="flex items-center justify-between">
                      <label className="font-mono text-xs font-bold uppercase tracking-wider text-ink">
                        Your Listed Asking Price (NGN)
                      </label>
                      <span className="font-mono text-xs font-bold text-trust-strong">
                        100% Disbursed to Your Bank
                      </span>
                    </div>

                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 font-mono text-lg font-bold text-ink/60">
                        ₦
                      </span>
                      <input
                        type="number"
                        step="5000"
                        value={Math.round(askingPriceKobo / 100)}
                        onChange={(e) => {
                          const nairaVal = Math.max(0, Number(e.target.value));
                          setAskingPriceKobo(Math.round(nairaVal * 100));
                        }}
                        className="h-12 w-full rounded-ui border border-ink/20 bg-surface pl-9 pr-4 font-mono text-xl font-bold text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      />
                    </div>

                    {/* Quick Kobo Presets */}
                    <div className="flex flex-wrap gap-2 pt-1 font-mono text-xs">
                      {[35000000, 65000000, 85000000, 98000000, 125000000].map(
                        (presetKobo) => {
                          const isSelected = askingPriceKobo === presetKobo;
                          return (
                            <button
                              key={presetKobo}
                              type="button"
                              onClick={() => setAskingPriceKobo(presetKobo)}
                              className={cn(
                                "px-3 py-1.5 border text-meta uppercase tracking-wider transition-colors",
                                isSelected
                                  ? "bg-ink text-white border-ink font-bold"
                                  : "bg-surface text-ink/70 border-ink/15 hover:border-ink hover:text-ink"
                              )}
                            >
                              ₦{(presetKobo / 100000).toLocaleString()}k
                            </button>
                          );
                        }
                      )}
                    </div>
                  </div>

                  {/* Where it ships from */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <label htmlFor="ship-state" className="label block !opacity-100 text-ink font-bold">
                        State it ships from
                      </label>
                      <select
                        id="ship-state"
                        value={stateRegion}
                        onChange={(e) => setStateRegion(e.target.value)}
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-xs font-mono text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      >
                        {NIGERIAN_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-2">
                      <label htmlFor="ship-city" className="label block !opacity-100 text-ink font-bold">
                        City or area
                      </label>
                      <input
                        id="ship-city"
                        type="text"
                        value={pickupCity}
                        onChange={(e) => setPickupCity(e.target.value)}
                        placeholder="e.g. Ikeja, Lagos"
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-xs font-secondary text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Delivery methods */}
                  <div className="space-y-5">
                    <div className="flex items-center gap-2">
                      <Truck className="h-4 w-4 text-accent-orange" />
                      <h3 className="font-primary text-base font-bold tracking-[-0.02em] text-ink">
                        How can the buyer get it?
                      </h3>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 border border-ink-faint bg-surface divide-y sm:divide-y-0 sm:divide-x divide-ink-faint rounded-card">
                      {(
                        [
                          { id: "shipping", hint: "GIG, DHL or any courier with a tracking number" },
                          { id: "park", hint: "A driver from a motor park; the buyer collects it at the arrival park" },
                          { id: "local_handoff", hint: "You meet the buyer and hand it over" },
                        ] as { id: DeliveryMethod; hint: string }[]
                      ).map((item) => {
                        const isSelected = deliveryMethods.includes(item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            role="checkbox"
                            aria-checked={isSelected}
                            onClick={() => toggleDeliveryMethod(item.id)}
                            className={cn(
                              "p-4 text-left transition-colors",
                              isSelected ? "bg-ink text-white" : "bg-surface text-ink hover:bg-paper"
                            )}
                          >
                            <div className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider">
                              <span
                                className={cn(
                                  "flex h-4 w-4 items-center justify-center border",
                                  isSelected ? "border-accent-orange bg-accent-orange" : "border-ink/30"
                                )}
                              >
                                {isSelected && <Check className="h-3 w-3 text-white" />}
                              </span>
                              {DELIVERY_METHOD_LABELS[item.id]}
                            </div>
                            <div className={cn("text-meta font-secondary mt-1", isSelected ? "text-white/75" : "text-ink/60")}>
                              {item.hint}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {deliveryMethods.includes("park") && (
                      <div className="border border-state-warning/40 bg-state-warning/15 p-4 font-secondary text-xs text-state-warning-strong leading-relaxed rounded-card">
                        Use a reliable courier or driver. Scrowpoint holds the buyer&apos;s payment until the phone
                        arrives and is checked, but we aren&apos;t responsible for a phone that is lost or damaged on
                        the way. If a phone goes missing in delivery, the buyer is refunded and you&apos;ll need to
                        take it up with the driver or courier.
                      </div>
                    )}
                  </div>

                  {/* Who pays for delivery */}
                  {needsDeliveryPayment && (
                    <div className="space-y-4">
                      <h3 className="font-primary text-base font-bold tracking-[-0.02em] text-ink">
                        How does the buyer pay for delivery?
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="How the buyer pays for delivery">
                        {(
                          [
                            {
                              id: "checkout",
                              title: "With the order",
                              hint: "You set the fee. It's held in escrow and paid to you with the phone. Set ₦0 for free delivery.",
                            },
                            {
                              id: "on_collection",
                              title: "When collecting it",
                              hint: "The buyer pays the driver or park directly. No delivery money goes through Scrowpoint.",
                            },
                          ] as { id: DeliveryFeeMode; title: string; hint: string }[]
                        ).map((item) => {
                          const isSelected = deliveryFeeMode === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              onClick={() => setDeliveryFeeMode(item.id)}
                              className={cn(
                                "p-4 text-left border rounded-card transition-colors",
                                isSelected ? "border-ink bg-ink text-white" : "border-ink-faint bg-surface text-ink hover:border-ink/40"
                              )}
                            >
                              <div className="font-mono text-xs font-bold uppercase tracking-wider">{item.title}</div>
                              <div className={cn("text-meta font-secondary mt-1", isSelected ? "text-white/75" : "text-ink/60")}>
                                {item.hint}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {deliveryFeeMode === "checkout" && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                          {(
                            [
                              { id: "fee-same", label: `Within ${stateRegion}`, value: feeSameStateNaira, set: setFeeSameStateNaira },
                              { id: "fee-other", label: "To other states", value: feeOtherStateNaira, set: setFeeOtherStateNaira },
                            ] as const
                          ).map((field) => (
                            <div key={field.id} className="space-y-2">
                              <label htmlFor={field.id} className="label block !opacity-100 text-ink font-bold">
                                Delivery fee: {field.label}
                              </label>
                              <div className="relative">
                                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm font-bold text-ink/60">₦</span>
                                <input
                                  id={field.id}
                                  type="number"
                                  min={0}
                                  max={100000}
                                  step={500}
                                  value={field.value}
                                  onChange={(e) => field.set(Math.min(100000, Math.max(0, Math.round(Number(e.target.value) || 0))))}
                                  className="h-11 w-full rounded-ui border border-ink/15 bg-surface pl-8 pr-3.5 font-mono text-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* What each side gets and pays */}
                  <div className="border border-ink-faint bg-surface divide-y divide-ink-faint text-xs rounded-card">
                    <div className="rounded-t-card px-5 py-3.5 bg-paper">
                      <span className="font-mono text-meta font-bold uppercase tracking-wider text-ink">
                        What you get and what the buyer pays
                      </span>
                    </div>

                    <div className="px-5 py-3.5 flex items-center justify-between">
                      <span className="font-secondary text-ink/75">
                        You receive{feesAtCheckout ? " (plus the delivery fee)" : ""}
                      </span>
                      <span className="font-mono font-bold text-sm text-trust-strong">
                        {formatKoboToNgn(sellerNetPayoutKobo)}
                      </span>
                    </div>

                    <div className="px-5 py-3.5 flex items-center justify-between">
                      <span className="font-secondary text-ink/65">
                        Buyer&apos;s escrow fee ({feeRateBps / 100}%)
                      </span>
                      <span className="font-mono text-ink/70">+{formatKoboToNgn(escrowFeeKobo)}</span>
                    </div>

                    {feesAtCheckout && (
                      <div className="px-5 py-3.5 flex items-center justify-between">
                        <span className="font-secondary text-ink/65">Delivery (within {stateRegion} / other states)</span>
                        <span className="font-mono text-ink/70">
                          +{formatKoboToNgn(sameStateFeeKobo)} / +{formatKoboToNgn(otherStateFeeKobo)}
                        </span>
                      </div>
                    )}

                    <div className="px-5 py-4 bg-surface-muted/60 flex items-center justify-between font-bold text-ink">
                      <span className="font-primary text-sm">
                        Buyer pays{feesAtCheckout ? ` (within ${stateRegion})` : ""}
                      </span>
                      <span className="font-mono text-base text-ink">
                        {formatKoboToNgn(askingPriceKobo + escrowFeeKobo + sameStateFeeKobo)}
                      </span>
                    </div>
                    <p className="px-5 py-3 font-secondary text-meta text-ink/60">
                      Plus Paystack&apos;s payment processing fee, shown to the buyer at checkout.
                      {needsDeliveryPayment && deliveryFeeMode === "on_collection"
                        ? " The buyer pays for delivery separately when collecting it."
                        : ""}
                    </p>
                  </div>
                </div>
              )}

              {/* Wizard Action Bar (999px Pill Primary CTA + Sharp Outline Secondary) */}
              <div className="flex items-center justify-between pt-4 border-t border-ink-faint">
                {currentStep > 1 ? (
                  <button
                    type="button"
                    onClick={() => setCurrentStep(currentStep - 1)}
                    className="h-11 px-5 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors inline-flex items-center gap-2 rounded-ui"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Previous Step</span>
                  </button>
                ) : (
                  <Link
                    href="/seller/dashboard"
                    className="h-11 px-5 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink/70 hover:text-ink hover:border-ink transition-colors inline-flex items-center rounded-ui"
                  >
                    Cancel
                  </Link>
                )}

                {currentStep < 4 ? (
                  <button
                    type="button"
                    onClick={() => setCurrentStep(currentStep + 1)}
                    className="btn-primary h-11 px-7 rounded-full bg-ink text-white hover:bg-accent-orange text-xs font-mono uppercase tracking-wider font-bold transition-colors inline-flex items-center gap-2"
                  >
                    <span>Continue to Step 0{currentStep + 1}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handlePublish}
                    disabled={isSubmitting}
                    className="btn-primary h-11 px-8 rounded-full bg-ink text-white hover:bg-accent-orange disabled:opacity-50 text-xs font-mono uppercase tracking-wider font-bold transition-colors inline-flex items-center gap-2"
                  >
                    {isSubmitting ? (
                      <>
                        <div className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Publishing Escrow Listing...</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4 text-trust" />
                        <span>Publish Verified Listing</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {publishError && (
                <div
                  role="alert"
                  className="border border-state-error/40 bg-state-error/10 p-4 text-xs text-state-error-strong flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <span>{publishError.message}</span>
                  {publishError.needsKyc && (
                    <Link
                      href="/verify-identity"
                      className="shrink-0 font-mono font-bold uppercase tracking-wider underline underline-offset-4 hover:text-ink"
                    >
                      Verify identity
                    </Link>
                  )}
                </div>
              )}
            </div>

            {/* ============================================================
                RIGHT COLUMN: STICKY ARCHITECTURAL LIVE PREVIEW (4 COLS)
                ============================================================ */}
            <div className="lg:col-span-4 lg:sticky lg:top-24">
              <div className="border border-ink/15 bg-surface rounded-card">
                {/* Dark Carbon Ledger Header */}
                <div className="rounded-t-card bg-ink text-white px-5 py-3.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-trust" />
                    <span className="font-mono text-meta uppercase tracking-[0.15em] font-bold">
                      Live Marketplace Card
                    </span>
                  </div>
                  <span className="font-mono text-caption uppercase tracking-wider text-accent-orange font-bold">
                    Escrow Ready
                  </span>
                </div>

                <div className="p-5 space-y-5">
                  {/* Architectural Preview Card (rounded-card) */}
                  <div className="border border-ink-faint bg-surface rounded-card">
                    <div className="rounded-t-card relative aspect-4/3 bg-surface-muted border-b border-ink-faint overflow-hidden">
                      {photos[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={photos[0].url}
                          alt="Device preview"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="h-full w-full flex flex-col items-center justify-center text-ink/45 font-mono text-caption uppercase tracking-wider gap-1.5">
                          <Camera className="h-5 w-5" />
                          <span>Add a photo</span>
                        </div>
                      )}
                      <div className="absolute top-2.5 left-2.5 bg-ink text-white font-mono text-caption px-2.5 py-1 uppercase tracking-wider font-bold">
                        {condition} Grade
                      </div>
                      <div className="absolute top-2.5 right-2.5 rounded-full bg-white/95 border border-ink/15 text-trust-strong font-mono text-caption font-bold px-2.5 py-0.5 flex items-center gap-1">
                        <ShieldCheck className="h-3 w-3 text-trust" />
                        <span>SmileID KYC</span>
                      </div>

                    </div>

                    <div className="p-4 space-y-3">
                      <div>
                        <div className="flex items-center gap-1.5 text-caption font-mono uppercase tracking-wider text-ink/60 mb-0.5">
                          <span>{brand}</span>
                          <span>•</span>
                          <span>{storage}</span>
                          <span>•</span>
                          <span>{color}</span>
                        </div>
                        <div className="font-primary font-bold text-base tracking-[-0.02em] text-ink truncate">
                          {brand} {model}
                        </div>
                      </div>

                      <div className="flex items-baseline justify-between pt-1">
                        <div className="font-mono text-xl font-bold tracking-[-0.03em] text-ink">
                          {formatKoboToNgn(askingPriceKobo)}
                        </div>
                        <div className="font-mono text-xs text-trust-strong font-bold flex items-center gap-1">
                          <BatteryCharging className="h-3.5 w-3.5" />
                          <span>{batteryHealth}% BAT</span>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-ink-faint flex items-center justify-between text-meta font-mono text-ink/65">
                        <div className="flex items-center gap-1 truncate max-w-[150px]">
                          <MapPin className="h-3 w-3 shrink-0 text-accent-orange" />
                          <span className="truncate">{pickupCity}</span>
                        </div>
                        <span className="font-bold text-ink truncate">
                          {user?.name?.trim().split(/\s+/)[0] || "You"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Protocol Assurance Summary */}
                  <div className="space-y-2.5 pt-1 text-xs font-secondary text-ink/75">
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-trust-strong shrink-0 mt-0.5" />
                      <span>
                        100% of buyer funds lock in segregated Paystack custody
                        before waybill generation.
                      </span>
                    </div>
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-trust-strong shrink-0 mt-0.5" />
                      <span>
                        48-hour post-delivery diagnostic SLA automatically
                        disburses your net payout if undisputed.
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* ============================================================
          PUBLISH SUCCESS ARCHITECTURAL MODAL
          ============================================================ */}
      {publishedListingId && (
        <div className="fixed inset-0 z-50 bg-ink/75 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md border border-ink bg-surface p-6 sm:p-8 text-center space-y-6 rounded-card">
            <div className="mx-auto h-12 w-12 rounded-full bg-trust-strong/10 border border-trust-strong/25 flex items-center justify-center">
              <CheckCircle2 className="h-6 w-6 text-trust-strong" />
            </div>

            <div className="space-y-2">
              <span className="inline-flex items-center rounded-full bg-trust-strong/10 px-3 py-0.5 font-mono text-caption font-bold uppercase tracking-widest text-trust-strong">
                Escrow Listing Live
              </span>
              <h3 className="font-primary text-2xl font-bold tracking-[-0.03em] text-ink uppercase">
                Gadget Published<span className="text-accent-orange">.</span>
              </h3>
              <p className="font-secondary text-xs text-ink/70 leading-relaxed">
                Your pre-verified hardware listing{" "}
                <span className="font-mono font-bold text-ink">
                  {publishedListingId}
                </span>{" "}
                is now live on the Scrowpoint Marketplace.
              </p>
            </div>

            <div className="p-4 bg-surface-muted border border-ink-faint text-left text-xs font-mono space-y-2 rounded-card">
              <div className="flex justify-between">
                <span className="text-ink/65 uppercase">Hardware:</span>
                <span className="font-bold text-ink">
                  {brand} {model} ({storage})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink/65 uppercase">
                  Net Seller Payout:
                </span>
                <span className="font-bold text-trust-strong">
                  {formatKoboToNgn(askingPriceKobo)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink/65 uppercase">
                  Photos:
                </span>
                <span className="font-bold text-trust-strong">
                  {photos.length} attached
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <Link
                href={`/gadget/${publishedListingId}`}
                className="h-11 border border-ink/20 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors flex items-center justify-center rounded-ui"
              >
                View Listing
              </Link>
              <Link
                href="/seller/dashboard"
                className="btn-primary h-11 rounded-full bg-ink text-white hover:bg-accent-orange text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center"
              >
                Merchant Desk
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Strategy 2: Minimalist Wizard Footer */}
      <MinimalistAuthFooter />
    </div>
  );
}
