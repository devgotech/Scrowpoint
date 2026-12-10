"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  NIGERIAN_STATES,
  listingDeliveryMethods,
  listingsApi,
  sameState,
  type BackendListingDTO,
  type DeliveryFeeMode,
  type DeliveryMethod,
  type ListingDraftInput,
  type ListingMediaDTO,
} from "@/lib/api";
import { prepareListingPhoto, ListingPhotoError } from "@/lib/listingPhotos";
import { uploadToPresignedUrl } from "@/lib/s3";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Gamepad2,
  Laptop,
  Plus,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Upload,
  Watch,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { MinimalistAuthFooter } from "@/components/footers";
import { useAuth } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";
import { DeliverySettingsFields, toggleDeliveryMethod } from "@/components/seller/DeliverySettingsFields";
import ListingVideoField from "@/components/listing/ListingVideoField";
import { listingVideo, videoCodeFor } from "@/lib/listingVideo";
import { Field, ChoiceGroup } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Button, ButtonLink } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { GadgetListingCard, type DeviceCondition } from "@/components/GadgetListingCard";
import {
  CATEGORIES,
  OTHER_BRAND,
  categoryConfig,
  LISTING_CONDITIONS,
  cleanDeviceNumber,
  deviceNumberProblem,
  type ListingCategory,
} from "@/lib/listingCategories";

/**
 * Sell a gadget: a four-step form (details, condition, photos, price and
 * delivery) that saves into the seller's draft and publishes it.
 *
 * The questions follow the category: a laptop is asked for its serial
 * number and Apple ID or Microsoft account, a console for its account, a
 * phone for its IMEI and iCloud or Google. Nothing about the condition is
 * pre-filled, so a listing only says what the seller chose to say.
 * Money is kept in integer kobo.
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

const CATEGORY_ICONS: Record<ListingCategory, React.ComponentType<{ className?: string }>> = {
  smartphone: Smartphone,
  laptop: Laptop,
  tablet: Tablet,
  wearable: Watch,
  gaming: Gamepad2,
};

const CONDITIONS = LISTING_CONDITIONS;

const STEPS = [
  { num: 1, title: "Details", desc: "Model, storage, serial" },
  { num: 2, title: "Condition", desc: "Wear, battery, account" },
  { num: 3, title: "Photos", desc: "1 to 10, video optional" },
  { num: 4, title: "Price and delivery", desc: "What you get" },
];

type FieldKey = "brand" | "model" | "storage" | "number" | "condition" | "battery" | "lock" | "notes";
type Errors = Partial<Record<FieldKey, string>>;

/** The element to focus for each field when it has an error. */
const FIELD_IDS: Record<FieldKey, string> = {
  brand: "sell-brand",
  model: "sell-model",
  storage: "sell-storage",
  number: "sell-number",
  condition: "sell-condition-mint",
  battery: "sell-battery",
  lock: "sell-lock-yes",
  notes: "sell-notes",
};

export default function PostGadgetPage({ onSuccess, onNavigateDashboard }: PostGadgetPageProps) {
  const { user } = useAuth();

  const router = useRouter();
  const [currentStep, setCurrentStep] = useState<number>(1);
  /** Steps whose errors are showing (after Continue was pressed on them). */
  const [checkedSteps, setCheckedSteps] = useState<number[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [publishError, setPublishError] = useState<{
    message: string;
    needsKyc: boolean;
    /** The first thing to fix: the step it is on and the id of its field. */
    target?: { step: number; id: string };
  } | null>(null);
  const [publishedListingId, setPublishedListingId] = useState<string | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const publishErrorRef = useRef<HTMLDivElement>(null);

  // Step 1: what it is.
  const [category, setCategory] = useState<ListingCategory>("smartphone");
  const cat = categoryConfig(category);
  const [brandChoice, setBrandChoice] = useState("");
  const [brandOther, setBrandOther] = useState("");
  const brand = brandChoice === OTHER_BRAND ? brandOther.trim() : brandChoice;
  const [model, setModel] = useState("");
  const [storage, setStorage] = useState("");
  const [color, setColor] = useState("");
  const [imei, setImei] = useState("");
  const [isVerifyingImei, setIsVerifyingImei] = useState(false);
  const [imeiVerificationResult, setImeiVerificationResult] = useState<{ valid: boolean; message: string } | null>(null);

  // Step 2: its condition. Nothing is chosen until the seller chooses it.
  const [condition, setCondition] = useState<DeviceCondition | "">("");
  const [battery, setBattery] = useState("");
  const [accountLock, setAccountLock] = useState<"" | "signed_out" | "locked">("");
  const [description, setDescription] = useState("");

  // Step 3: Listing photos. Each photo is resized and cleaned in the browser,
  // uploaded straight to storage, checked by the API, then attached to the
  // seller's draft, so photos survive a page reload.
  const [photos, setPhotos] = useState<{ id: string; url: string }[]>([]);
  const [photoUploads, setPhotoUploads] = useState<{ id: string; name: string; progress: number }[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  // Photos that failed to upload, each with its own reason and a way to retry it.
  const [photoFailures, setPhotoFailures] = useState<{ id: string; file: File; message: string }[]>([]);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  // The optional inspection video, recorded in the browser.
  const [draftId, setDraftId] = useState<string | null>(null);
  const [video, setVideo] = useState<ListingMediaDTO | undefined>(undefined);
  const MAX_PHOTOS = 10;

  // Step 4: Pricing (integer kobo) and delivery.
  const [askingPriceKobo, setAskingPriceKobo] = useState<number>(0);
  const [stateRegion, setStateRegion] = useState<string>("");
  const [pickupCity, setPickupCity] = useState("");
  // Delivery (context_docs/16_delivery_methods.md): the methods the seller
  // accepts, and how the buyer pays for delivery.
  const [deliveryMethods, setDeliveryMethods] = useState<DeliveryMethod[]>([]);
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

  const batteryNumber = cat.hasBattery && battery.trim() ? Number(battery) : null;
  // Storage sizes for this category, plus a saved size that isn't listed.
  const storageOptions = storage && !cat.storages.includes(storage) ? [storage, ...cat.storages] : cat.storages;

  // Resume the seller's draft: its photos and any details already saved.
  useEffect(() => {
    let active = true;
    listingsApi.getDraft().then((result) => {
      if (!active) return;
      setDraftLoaded(true);
      const draft = result.data;
      if (!result.ok || !draft) return;
      setDraftId(draft.id);
      setVideo(listingVideo(draft));
      setPhotos(
        [...(draft.media ?? [])]
          .filter((item) => item.mediaType === "photo")
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((item) => ({ id: item.id, url: item.mediaUrl }))
      );
      const savedCategory = CATEGORIES.find((option) => option.id === draft.category);
      if (savedCategory) setCategory(savedCategory.id);
      const brands = (savedCategory ?? CATEGORIES[0]).brands;
      if (draft.brand) {
        if (brands.includes(draft.brand)) {
          setBrandChoice(draft.brand);
        } else {
          setBrandChoice(OTHER_BRAND);
          setBrandOther(draft.brand);
        }
      }
      if (draft.model) setModel(draft.model);
      if (draft.storage) setStorage(draft.storage);
      if (draft.color) setColor(draft.color);
      // A new draft starts as "good" on the server; only trust the condition
      // once the seller has saved details of their own.
      if (draft.model && draft.condition) setCondition(draft.condition);
      if (draft.batteryHealth) setBattery(String(draft.batteryHealth));
      if (draft.imei) setImei(draft.imei);
      if (draft.description) setDescription(draft.description);
      if (draft.price > 0) setAskingPriceKobo(Math.round(draft.price * 100));
      if (draft.locationCity) setPickupCity(draft.locationCity);
      if (draft.locationState) {
        const saved = NIGERIAN_STATES.find((st) => sameState(st, draft.locationState));
        if (saved) setStateRegion(saved);
      }
      // The server defaults a new draft to shipping; only trust that once the
      // seller has saved details of their own.
      if (draft.deliveryMethods && draft.deliveryMethods.length > 0) {
        setDeliveryMethods(draft.deliveryMethods);
      } else if (draft.model) {
        setDeliveryMethods(listingDeliveryMethods(draft));
      }
      if (draft.deliveryFeeMode) setDeliveryFeeMode(draft.deliveryFeeMode);
      if (draft.deliveryFeeSameState) setFeeSameStateNaira(draft.deliveryFeeSameState);
      if (draft.deliveryFeeOtherState) setFeeOtherStateNaira(draft.deliveryFeeOtherState);
    });
    return () => {
      active = false;
    };
  }, []);

  // Save the details a moment after the seller stops typing, and when they
  // leave, so their progress is kept and Your listings reminds them to finish.
  // The server rejects a bad IMEI or battery figure, so those wait until valid.
  const cleanImei = cleanDeviceNumber(imei);
  const autosaveKey = JSON.stringify({
    category,
    brand,
    model: model.trim(),
    storage,
    color: color.trim(),
    condition: condition || undefined,
    price: askingPriceKobo / 100,
    currency: "NGN",
    description: description.trim(),
    ...(batteryNumber !== null && batteryNumber >= 0 && batteryNumber <= 100 ? { batteryHealth: batteryNumber } : {}),
    ...(cleanImei && !deviceNumberProblem(cat, imei) ? { imei: cleanImei } : {}),
    locationCity: pickupCity.trim(),
    locationState: stateRegion,
    deliveryMethods,
    ...(needsDeliveryPayment && deliveryFeeMode ? { deliveryFeeMode } : {}),
    deliveryFeeSameState: feeSameStateNaira,
    deliveryFeeOtherState: feeOtherStateNaira,
  } satisfies ListingDraftInput);
  const savedKey = useRef<string | null>(null);
  const unsavedKey = useRef<string | null>(null);
  const discardedRef = useRef(false);

  useEffect(() => {
    if (!draftLoaded || publishedListingId || discardedRef.current) return;
    // The first run is the draft as loaded: nothing new to save.
    if (savedKey.current === null) {
      savedKey.current = autosaveKey;
      return;
    }
    if (autosaveKey === savedKey.current) {
      unsavedKey.current = null;
      return;
    }
    unsavedKey.current = autosaveKey;
    const timer = window.setTimeout(() => {
      savedKey.current = autosaveKey;
      unsavedKey.current = null;
      void listingsApi.updateDraft(JSON.parse(autosaveKey) as ListingDraftInput);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [autosaveKey, draftLoaded, publishedListingId]);

  // Leaving the page (a link, the back button, closing the tab) saves at once.
  useEffect(() => {
    const flush = () => {
      const key = unsavedKey.current;
      if (!key || discardedRef.current) return;
      unsavedKey.current = null;
      savedKey.current = key;
      void listingsApi.updateDraft(JSON.parse(key) as ListingDraftInput, { keepalive: true });
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  // Cancel on the first step: with anything filled in, ask whether to keep the
  // draft for later or throw it away; with nothing, just leave.
  const [cancelOpen, setCancelOpen] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const hasProgress = Boolean(
    brand || model.trim() || askingPriceKobo > 0 || imei.trim() || description.trim() || pickupCity.trim() || photos.length || video,
  );

  const cancel = () => {
    if (hasProgress) setCancelOpen(true);
    else router.push("/seller/dashboard");
  };

  const discardListing = async () => {
    setDiscarding(true);
    setDiscardError(null);
    // Stop autosave first, so leaving the page doesn't save the draft again.
    discardedRef.current = true;
    unsavedKey.current = null;
    const res = await listingsApi.discardDraft();
    if (!res.ok) {
      discardedRef.current = false;
      setDiscarding(false);
      setDiscardError(res.error || "We couldn't discard it. Try again.");
      return;
    }
    router.push("/seller/listings");
  };

  const changeCategory = (next: ListingCategory) => {
    if (next === category) return;
    const nextCat = categoryConfig(next);
    setCategory(next);
    if (brandChoice !== OTHER_BRAND && !nextCat.brands.includes(brandChoice)) setBrandChoice("");
    if (!nextCat.storages.includes(storage)) setStorage("");
    if (!nextCat.hasBattery) setBattery("");
    setAccountLock("");
    setImeiVerificationResult(null);
    // The condition step asks new questions: don't show errors before Continue.
    setCheckedSteps((current) => current.filter((step) => step !== 2));
  };

  /** What's missing or wrong on a step, by field. */
  const stepErrors = (step: number): Errors => {
    const e: Errors = {};
    if (step === 1) {
      if (!brandChoice) e.brand = "Choose the brand.";
      else if (brandChoice === OTHER_BRAND && !brandOther.trim()) e.brand = "Type the brand.";
      if (!model.trim()) e.model = `Enter the ${cat.noun}'s model.`;
      if (!storage) e.storage = "Choose the storage size.";
      const numberProblem = deviceNumberProblem(cat, imei);
      if (numberProblem) e.number = numberProblem;
    }
    if (step === 2) {
      if (!condition) e.condition = "Choose the condition.";
      if (batteryNumber !== null && (!Number.isInteger(batteryNumber) || batteryNumber < 1 || batteryNumber > 100)) {
        e.battery = "Enter a whole number from 1 to 100, or leave it empty.";
      }
      if (!accountLock) e.lock = "Answer this so buyers know they can use it.";
      else if (accountLock === "locked") e.lock = cat.lockHelp;
      if (condition === "salvage" && !description.trim()) e.notes = "Say what doesn't work.";
    }
    return e;
  };

  const shownErrors: Errors = checkedSteps.includes(currentStep) ? stepErrors(currentStep) : {};

  const goToStep = (step: number) => {
    setCurrentStep(step);
    setPublishError(null);
    requestAnimationFrame(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
      stepHeadingRef.current?.focus({ preventScroll: true });
    });
  };

  /** Move to a step; going forward checks every step on the way. */
  const tryStep = (target: number) => {
    if (target <= currentStep) {
      goToStep(target);
      return;
    }
    for (let step = 1; step < target; step++) {
      const errors = stepErrors(step);
      const first = (Object.keys(errors) as FieldKey[])[0];
      if (first) {
        setCheckedSteps((current) => (current.includes(step) ? current : [...current, step]));
        if (step !== currentStep) setCurrentStep(step);
        requestAnimationFrame(() => document.getElementById(FIELD_IDS[first])?.focus());
        return;
      }
    }
    goToStep(target);
  };

  const handleVerifyImei = async () => {
    const clean = cleanDeviceNumber(imei);
    if (!clean) return;
    const problem = deviceNumberProblem(cat, imei);
    if (problem) {
      setImeiVerificationResult({ valid: false, message: problem });
      return;
    }
    setIsVerifyingImei(true);
    try {
      const res = await fetch("/api/listings/verify-imei", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imei: clean, category, brand, model }),
      });
      if (res.ok) {
        const payload = await res.json();
        const data = payload?.data || payload;
        // A pass is said briefly: the hint under the field already explains where to find the number.
        setImeiVerificationResult({
          valid: Boolean(data.valid),
          message: data.valid
            ? "Looks valid and isn't on another live listing."
            : String(data.message || "We couldn't check that number."),
        });
        setIsVerifyingImei(false);
        return;
      }
    } catch {
      // Network error: say so rather than guess a result.
    }
    setImeiVerificationResult({
      valid: false,
      message: "We couldn't check the number right now. You can still continue; we check it again when you publish.",
    });
    setIsVerifyingImei(false);
  };

  /** Resizes, uploads and attaches one photo. A failure is kept with its file so it can be retried. */
  const uploadOnePhoto = async (file: File) => {
    const uploadId = crypto.randomUUID();
    setPhotoUploads((current) => [...current, { id: uploadId, name: file.name, progress: 0 }]);
    try {
      const prepared = await prepareListingPhoto(file);
      const uploaded = await uploadToPresignedUrl(prepared, "listing-draft", {
        purpose: "listing_photo",
        onProgress: (progress) =>
          setPhotoUploads((current) => current.map((item) => (item.id === uploadId ? { ...item, progress } : item))),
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
      setPhotoFailures((current) => [...current, { id: uploadId, file, message }]);
    } finally {
      setPhotoUploads((current) => current.filter((item) => item.id !== uploadId));
    }
  };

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
      await uploadOnePhoto(file);
    }
  };

  const retryPhoto = (failureId: string) => {
    const failure = photoFailures.find((item) => item.id === failureId);
    if (!failure) return;
    setPhotoFailures((current) => current.filter((item) => item.id !== failureId));
    void uploadOnePhoto(failure.file);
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
    for (const step of [1, 2]) {
      if (Object.keys(stepErrors(step)).length > 0) {
        tryStep(3);
        return;
      }
    }
    const missing: { text: string; step: number; id: string }[] = [];
    if (photos.length === 0) missing.push({ text: "Add at least one photo.", step: 3, id: "sell-photos" });
    if (askingPriceKobo <= 0) missing.push({ text: "Add your price.", step: 4, id: "sell-price" });
    if (!pickupCity.trim()) missing.push({ text: "Add the city or area it ships from.", step: 4, id: "ship-city" });
    if (!stateRegion) missing.push({ text: "Choose the state it ships from.", step: 4, id: "ship-state" });
    if (deliveryMethods.length === 0) {
      missing.push({ text: "Choose how you'll deliver the gadget.", step: 4, id: "delivery-method-shipping" });
    } else if (needsDeliveryPayment && !deliveryFeeMode) {
      missing.push({ text: "Add how the buyer pays for delivery.", step: 4, id: "delivery-fee-checkout" });
    }
    if (missing.length > 0) {
      setPublishError({
        message: `${missing.map((item) => item.text).join(" ")} Then publish.`,
        needsKyc: false,
        target: { step: missing[0].step, id: missing[0].id },
      });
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
      condition: condition || undefined,
      price: askingPriceKobo / 100,
      currency: "NGN",
      description: description.trim(),
      // 0 clears a figure saved earlier; buyers see no battery line.
      batteryHealth: batteryNumber ?? 0,
      imei: cleanDeviceNumber(imei),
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

  // A new publish error is scrolled into view and given focus, so it is never off screen.
  useEffect(() => {
    if (!publishError) return;
    const node = publishErrorRef.current;
    if (!node) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    node.focus({ preventScroll: true });
  }, [publishError]);

  /** Takes the seller to the first thing the publish error asks them to fix. */
  const goToPublishProblem = () => {
    const target = publishError?.target;
    if (!target) return;
    if (target.step !== currentStep) goToStep(target.step);
    else requestAnimationFrame(() => document.getElementById(target.id)?.focus());
  };

  const title = [brand, model.trim()].filter(Boolean).join(" ");
  const stepInfo = STEPS[currentStep - 1];

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />

      <main className="w-full flex-1 pb-20">
        <div className="mx-auto max-w-6xl px-4 pt-6 sm:px-8 sm:pt-10">
          <Link
            href="/seller/dashboard"
            onClick={onNavigateDashboard}
            className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-ui px-2 text-sm text-ink-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Selling
          </Link>
          <h1 className="mt-2 font-primary text-3xl font-semibold leading-[1.1] tracking-[-0.035em] sm:text-4xl">
            Sell a gadget
          </h1>
          <p className="mt-2 max-w-2xl text-base leading-relaxed text-ink-medium">
            Describe it, add photos of the real thing and set your price. The buyer pays into escrow before you send
            it, and you&apos;re paid once they&apos;ve checked it.
          </p>

          {/* Steps */}
          <nav aria-label="Steps" className="mt-6">
            <ol className="grid grid-cols-4 gap-2">
              {STEPS.map((step) => {
                const isCurrent = currentStep === step.num;
                const isDone = currentStep > step.num;
                return (
                  <li key={step.num}>
                    <button
                      type="button"
                      onClick={() => tryStep(step.num)}
                      aria-current={isCurrent ? "step" : undefined}
                      className="group flex w-full flex-col gap-2 rounded-ui pt-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "h-1 w-full rounded-full transition-colors",
                          isCurrent ? "bg-ink" : isDone ? "bg-ink/60" : "bg-ink/15 group-hover:bg-ink/30"
                        )}
                      />
                      <span className="flex items-center gap-1.5 text-sm">
                        {isDone ? (
                          <Check className="size-4 shrink-0 text-trust-strong" aria-hidden="true" />
                        ) : (
                          <span className={cn("tabular-nums", isCurrent ? "font-semibold" : "text-ink-medium")}>
                            {step.num}
                          </span>
                        )}
                        <span className={cn("hidden sm:inline", isCurrent ? "font-semibold" : "text-ink-medium")}>
                          {step.title}
                        </span>
                        <span className="sr-only">
                          {" "}
                          {step.title}
                          {isDone ? ", done" : isCurrent ? ", current step" : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <div className="mt-8 grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="space-y-6 lg:col-span-8">
              <section aria-labelledby="step-heading" className="space-y-8 rounded-card border border-ink/15 bg-surface p-5 shadow-soft-sm sm:p-8">
                <div>
                  <p className="text-sm text-ink-medium">
                    Step {currentStep} of 4
                  </p>
                  <h2
                    id="step-heading"
                    ref={stepHeadingRef}
                    tabIndex={-1}
                    className="mt-1 font-primary text-2xl font-semibold tracking-[-0.03em] focus:outline-none"
                  >
                    {currentStep === 1
                      ? "What are you selling?"
                      : currentStep === 2
                      ? `What condition is the ${cat.noun} in?`
                      : currentStep === 3
                      ? `Photos of your ${cat.noun}`
                      : stepInfo.title}
                  </h2>
                </div>

                {/* STEP 1: WHAT IT IS */}
                {currentStep === 1 && (
                  <>
                    <fieldset>
                      <legend className="mb-2 text-sm font-medium">Category</legend>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                        {CATEGORIES.map((item) => {
                          const Icon = CATEGORY_ICONS[item.id];
                          const isSelected = category === item.id;
                          return (
                            <label
                              key={item.id}
                              className={cn(
                                "flex min-h-20 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-ui border px-2 py-3 text-center text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
                                isSelected ? "border-ink bg-ink text-surface" : "border-ink/25 bg-surface hover:border-ink/60"
                              )}
                            >
                              <input
                                type="radio"
                                name="sell-category"
                                value={item.id}
                                checked={isSelected}
                                onChange={() => changeCategory(item.id)}
                                className="sr-only"
                              />
                              <Icon className="size-5" aria-hidden="true" />
                              <span className="font-medium">{item.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>

                    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                      <div className="space-y-3">
                        <Field label="Brand" error={shownErrors.brand && brandChoice !== OTHER_BRAND ? shownErrors.brand : undefined} id="sell-brand" required>
                          <Select value={brandChoice} onChange={(e) => setBrandChoice(e.target.value)} placeholder="Choose a brand">
                            {cat.brands.map((b) => (
                              <option key={b} value={b}>
                                {b}
                              </option>
                            ))}
                            <option value={OTHER_BRAND}>Another brand</option>
                          </Select>
                        </Field>
                        {brandChoice === OTHER_BRAND && (
                          <Field label="Brand name" error={shownErrors.brand} id="sell-brand-other" required>
                            <Input value={brandOther} onChange={(e) => setBrandOther(e.target.value)} autoComplete="off" />
                          </Field>
                        )}
                      </div>

                      <Field label="Model" hint={cat.modelExample} error={shownErrors.model} id="sell-model" required>
                        <Input value={model} onChange={(e) => setModel(e.target.value)} autoComplete="off" />
                      </Field>
                    </div>

                    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                      <Field label="Storage" error={shownErrors.storage} id="sell-storage" required>
                        <Select value={storage} onChange={(e) => setStorage(e.target.value)} placeholder="Choose a size">
                          {storageOptions.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </Select>
                      </Field>

                      <Field label="Colour" hint={cat.colorExample} optional id="sell-color">
                        <Input value={color} onChange={(e) => setColor(e.target.value)} autoComplete="off" />
                      </Field>
                    </div>

                    <div className="space-y-3 rounded-card border border-ink/10 bg-paper p-4 sm:p-5">
                      <Field
                        label={cat.numberLabel}
                        hint={cat.numberHint}
                        error={shownErrors.number}
                        id="sell-number"
                        required
                        labelAside={
                          <InfoTip label={`Why we ask for the ${cat.numberLabel.toLowerCase()}`} title="Why we ask">
                            Buyers see only the last 4 characters. The buyer checks the number on the {cat.noun} when it
                            arrives, so they know it&apos;s the one in the photos. We also make sure it isn&apos;t on
                            another listing. We can&apos;t check whether a device is reported stolen.
                          </InfoTip>
                        }
                      >
                        <div className="flex flex-col gap-2.5 sm:flex-row">
                          <Input
                            id="sell-number"
                            value={imei}
                            onChange={(e) => {
                              setImei(e.target.value);
                              setImeiVerificationResult(null);
                            }}
                            inputMode={cat.needsImei ? "numeric" : "text"}
                            autoComplete="off"
                            autoCapitalize="characters"
                            spellCheck={false}
                            className="flex-1 font-mono"
                          />
                          <Button
                            variant="secondary"
                            onClick={handleVerifyImei}
                            disabled={isVerifyingImei || !imei.trim()}
                            loading={isVerifyingImei}
                            className="h-12"
                          >
                            {isVerifyingImei ? "Checking" : "Check number"}
                          </Button>
                        </div>
                      </Field>
                      <div aria-live="polite">
                        {imeiVerificationResult && (
                          <p
                            className={cn(
                              "flex items-start gap-1.5 text-sm",
                              imeiVerificationResult.valid ? "text-trust-strong" : "text-state-error-strong"
                            )}
                          >
                            {imeiVerificationResult.valid ? (
                              <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            ) : (
                              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            )}
                            <span>{imeiVerificationResult.message}</span>
                          </p>
                        )}
                      </div>
                    </div>
                  </>
                )}

                {/* STEP 2: CONDITION */}
                {currentStep === 2 && (
                  <>
                    <ChoiceGroup legend="Condition" error={shownErrors.condition}>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {CONDITIONS.map((item, idx) => (
                          <ConditionChoice
                            key={item.id}
                            id={idx === 0 ? "sell-condition-mint" : undefined}
                            value={item.id}
                            checked={condition === item.id}
                            onChange={() => setCondition(item.id)}
                            title={item.title}
                            description={item.description}
                          />
                        ))}
                      </div>
                    </ChoiceGroup>

                    {cat.hasBattery && (
                      <Field label="Battery health" hint={cat.batteryHint} error={shownErrors.battery} optional id="sell-battery">
                        <div className="relative max-w-40">
                          <Input
                            id="sell-battery"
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

                    <ChoiceGroup legend={cat.lockQuestion} error={shownErrors.lock}>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <ConditionChoice
                          id="sell-lock-yes"
                          value="signed_out"
                          checked={accountLock === "signed_out"}
                          onChange={() => setAccountLock("signed_out")}
                          title={cat.lockYes}
                          name="sell-lock"
                        />
                        <ConditionChoice
                          value="locked"
                          checked={accountLock === "locked"}
                          onChange={() => setAccountLock("locked")}
                          title={cat.lockNo}
                          name="sell-lock"
                        />
                      </div>
                      {accountLock === "locked" && !shownErrors.lock && (
                        <p role="alert" className="flex items-start gap-1.5 text-sm text-state-error-strong">
                          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          <span>{cat.lockHelp}</span>
                        </p>
                      )}
                    </ChoiceGroup>

                    <Field
                      label="Notes for the buyer"
                      hint="What's in the box (charger, cables, receipt), any repairs, and anything a buyer should know."
                      error={shownErrors.notes}
                      optional={condition !== "salvage"}
                      id="sell-notes"
                    >
                      <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
                    </Field>
                  </>
                )}

                {/* STEP 3: PHOTOS AND THE OPTIONAL INSPECTION VIDEO */}
                {currentStep === 3 && (
                  <>
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-sm font-medium">
                          Photos <span className="font-normal text-ink-medium">({photos.length} of {MAX_PHOTOS})</span>
                        </p>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => photoInputRef.current?.click()}
                          disabled={!draftLoaded || photos.length + photoUploads.length >= MAX_PHOTOS}
                          leadingIcon={<Plus aria-hidden="true" />}
                        >
                          Add photos
                        </Button>
                      </div>

                      <input
                        ref={photoInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                        multiple
                        className="sr-only"
                        aria-label="Choose photos"
                        tabIndex={-1}
                        onChange={(event) => {
                          void handlePhotoFiles(event.target.files);
                          event.target.value = "";
                        }}
                      />

                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {photos.map((photo, idx) => (
                          <div key={photo.id} className="group relative aspect-4/3 overflow-hidden rounded-card border border-ink/10 bg-paper">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={photo.url} alt={`Photo ${idx + 1}`} className="h-full w-full object-cover" />
                            <button
                              type="button"
                              onClick={() => void handleRemovePhoto(photo.id)}
                              className="absolute right-1 top-1 flex size-11 items-center justify-center rounded-full focus-visible:outline-none sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                              aria-label={`Remove photo ${idx + 1}`}
                            >
                              <span className="flex size-8 items-center justify-center rounded-full bg-ink/80 text-surface ring-offset-2 group-focus-visible:ring-2">
                                <Trash2 className="size-4" aria-hidden="true" />
                              </span>
                            </button>
                            {idx === 0 && (
                              <span className="absolute bottom-2 left-2 rounded-full bg-ink/80 px-2 py-0.5 text-xs font-medium text-surface">
                                Cover
                              </span>
                            )}
                          </div>
                        ))}

                        {photoUploads.map((upload) => (
                          <div
                            key={upload.id}
                            className="flex aspect-4/3 flex-col items-center justify-center rounded-card border border-ink/10 bg-paper p-3 text-center"
                            aria-live="polite"
                          >
                            <div className="mb-2 size-5 animate-spin rounded-full border-2 border-ink border-t-transparent motion-reduce:animate-none" aria-hidden="true" />
                            <span className="max-w-full truncate text-xs text-ink-medium">
                              {upload.progress > 0 ? `Uploading ${upload.progress}%` : "Preparing"}
                            </span>
                          </div>
                        ))}

                        {photos.length + photoUploads.length < MAX_PHOTOS && (
                          <button
                            type="button"
                            onClick={() => photoInputRef.current?.click()}
                            disabled={!draftLoaded}
                            className="flex aspect-4/3 flex-col items-center justify-center rounded-card border border-dashed border-ink/35 bg-paper p-3 text-center transition-colors hover:border-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-40"
                          >
                            <Upload className="mb-1.5 size-5 text-ink-medium" aria-hidden="true" />
                            <span className="text-sm font-medium">Add a photo</span>
                            <span className="mt-0.5 text-xs text-ink-medium">front, back, screen on, ports, box</span>
                          </button>
                        )}
                      </div>

                      {photoError && (
                        <p role="alert" className="flex items-start gap-1.5 text-sm text-state-error-strong">
                          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          <span>{photoError}</span>
                        </p>
                      )}

                      {photoFailures.length > 0 && (
                        <ul role="alert" className="space-y-2">
                          {photoFailures.map((failure) => (
                            <li
                              key={failure.id}
                              className="flex flex-col gap-2 rounded-ui border border-state-error-strong/30 bg-state-error-strong/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                            >
                              <span className="flex min-w-0 items-start gap-1.5 text-state-error-strong">
                                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                                <span className="min-w-0">
                                  <span className="block truncate font-medium">{failure.file.name}</span>
                                  <span className="block">{failure.message}</span>
                                </span>
                              </span>
                              <span className="flex shrink-0 gap-2">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => retryPhoto(failure.id)}
                                  disabled={photos.length + photoUploads.length >= MAX_PHOTOS}
                                  aria-label={`Try again: ${failure.file.name}`}
                                >
                                  Try again
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setPhotoFailures((current) => current.filter((item) => item.id !== failure.id))}
                                  aria-label={`Dismiss: ${failure.file.name}`}
                                >
                                  Dismiss
                                </Button>
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <p className="text-sm leading-relaxed text-ink-medium">
                        Photograph the {cat.noun} you are selling, not stock images. The first photo is the cover.
                        Photos are resized before upload, and their hidden location data is removed.
                      </p>
                    </div>

                    {draftId && (
                      <ListingVideoField
                        video={video}
                        code={videoCodeFor(draftId)}
                        attach={(url, seconds) => listingsApi.setDraftVideo(url, seconds)}
                        remove={() =>
                          video ? listingsApi.removeDraftMedia(video.id) : Promise.resolve({ ok: true, data: null })
                        }
                        onChange={setVideo}
                      />
                    )}
                  </>
                )}

                {/* STEP 4: PRICE (INTEGER KOBO) AND DELIVERY */}
                {currentStep === 4 && (
                  <>
                    <Field label="Your price" hint="All of it is paid to you. The buyer pays the escrow fee on top." id="sell-price" required>
                      <Input
                        id="sell-price"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={1000}
                        leading="₦"
                        value={askingPriceKobo > 0 ? Math.round(askingPriceKobo / 100) : ""}
                        onChange={(e) => {
                          const nairaVal = Math.max(0, Number(e.target.value));
                          setAskingPriceKobo(Math.round(nairaVal * 100));
                        }}
                        className="font-semibold tabular-nums"
                      />
                    </Field>

                    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                      <Field label="State it ships from" id="ship-state" required>
                        <Select value={stateRegion} onChange={(e) => setStateRegion(e.target.value)} placeholder="Choose a state">
                          {NIGERIAN_STATES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="City or area" hint="e.g. Ikeja" id="ship-city" required>
                        <Input value={pickupCity} onChange={(e) => setPickupCity(e.target.value)} autoComplete="address-level2" />
                      </Field>
                    </div>

                    <DeliverySettingsFields
                      methods={deliveryMethods}
                      onToggleMethod={(m) => setDeliveryMethods((current) => toggleDeliveryMethod(current, m))}
                      feeMode={deliveryFeeMode}
                      onFeeModeChange={setDeliveryFeeMode}
                      feeSameState={feeSameStateNaira}
                      onFeeSameStateChange={setFeeSameStateNaira}
                      feeOtherState={feeOtherStateNaira}
                      onFeeOtherStateChange={setFeeOtherStateNaira}
                      stateName={stateRegion}
                    />

                    <div className="divide-y divide-ink/10 rounded-card border border-ink/15 text-sm">
                      <h3 className="rounded-t-card bg-paper px-5 py-3.5 font-semibold">What you get and what the buyer pays</h3>
                      <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                        <span className="text-ink-medium">You get{feesAtCheckout ? " (plus the delivery fee)" : ""}</span>
                        <span className="font-semibold tabular-nums text-trust-strong">{formatKoboToNgn(sellerNetPayoutKobo)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                        <span className="text-ink-medium">Buyer&apos;s escrow fee ({feeRateBps / 100}%)</span>
                        <span className="tabular-nums text-ink-medium">+{formatKoboToNgn(escrowFeeKobo)}</span>
                      </div>
                      {feesAtCheckout && (
                        <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                          <span className="text-ink-medium">Delivery (within {stateRegion || "your state"} / other states)</span>
                          <span className="text-right tabular-nums text-ink-medium">
                            +{formatKoboToNgn(sameStateFeeKobo)} / +{formatKoboToNgn(otherStateFeeKobo)}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-4 px-5 py-4 font-semibold">
                        <span>Buyer pays{feesAtCheckout ? ` (within ${stateRegion || "your state"})` : ""}</span>
                        <span className="tabular-nums">{formatKoboToNgn(askingPriceKobo + escrowFeeKobo + sameStateFeeKobo)}</span>
                      </div>
                      <p className="px-5 py-3 text-xs text-ink-medium">
                        Plus Paystack&apos;s payment processing fee, shown to the buyer at checkout.
                        {needsDeliveryPayment && deliveryFeeMode === "on_collection"
                          ? " The buyer pays for delivery separately when collecting it."
                          : ""}
                      </p>
                    </div>
                  </>
                )}
              </section>

              {/* Back and next */}
              <div className="flex items-center justify-between gap-3">
                {currentStep > 1 ? (
                  <Button variant="secondary" onClick={() => goToStep(currentStep - 1)} leadingIcon={<ArrowLeft aria-hidden="true" />}>
                    Back
                  </Button>
                ) : (
                  <Button variant="ghost" onClick={cancel}>
                    Cancel
                  </Button>
                )}

                {currentStep < 4 ? (
                  <Button onClick={() => tryStep(currentStep + 1)} trailingIcon={<ArrowRight aria-hidden="true" />}>
                    Continue
                  </Button>
                ) : (
                  <Button
                    onClick={handlePublish}
                    loading={isSubmitting}
                    disabled={isSubmitting}
                    leadingIcon={isSubmitting ? undefined : <ShieldCheck aria-hidden="true" />}
                  >
                    {isSubmitting ? "Publishing" : "Publish listing"}
                  </Button>
                )}
              </div>

              {publishError && (
                <div
                  ref={publishErrorRef}
                  tabIndex={-1}
                  role="alert"
                  className="flex flex-col justify-between gap-3 rounded-card border border-state-error-strong/30 bg-state-error-strong/5 p-4 text-sm text-state-error-strong sm:flex-row sm:items-center"
                >
                  <span className="flex items-start gap-1.5">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {publishError.message}
                  </span>
                  {publishError.target && (
                    <Button variant="secondary" size="sm" onClick={goToPublishProblem} className="shrink-0">
                      {publishError.target.step === currentStep ? "Go to it" : "Go to that step"}
                    </Button>
                  )}
                  {publishError.needsKyc && (
                    <Link href="/verify-identity" className="shrink-0 font-semibold underline underline-offset-4 hover:text-ink">
                      Verify your identity
                    </Link>
                  )}
                </div>
              )}
            </div>

            {/* Preview: the real marketplace card */}
            <aside aria-labelledby="preview-heading" className="lg:sticky lg:top-24 lg:col-span-4">
              <h2 id="preview-heading" className="mb-3 text-sm font-medium text-ink-medium">
                How buyers will see it
              </h2>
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
                    images: photos[0] ? [photos[0].url] : [],
                    location: [pickupCity.trim(), stateRegion].filter(Boolean).join(", "),
                    batteryHealth: batteryNumber,
                    storage: storage || undefined,
                    sellerName: user?.name?.trim().split(/\s+/)[0],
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
            </aside>
          </div>
        </div>
      </main>

      {/* Published */}
      <Dialog open={cancelOpen} onOpenChange={(open) => !discarding && setCancelOpen(open)}>
        <DialogContent>
          <DialogTitle>Discard this listing?</DialogTitle>
          <DialogDescription>
            Its details and photos will be deleted. Or save it for later: Your listings will remind you to finish it.
          </DialogDescription>
          {discardError && (
            <p role="alert" className="mt-4 rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
              {discardError}
            </p>
          )}
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <ButtonLink href="/seller/listings" variant="secondary">
              Save for later
            </ButtonLink>
            <Button variant="danger" onClick={() => void discardListing()} loading={discarding}>
              Discard listing
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(publishedListingId)} onOpenChange={() => {}}>
        <DialogContent showCloseButton={false} className="text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-trust-strong/10" aria-hidden="true">
            <CheckCircle2 className="size-6 text-trust-strong" />
          </div>
          <div className="space-y-2">
            <DialogTitle className="font-primary text-2xl font-semibold tracking-[-0.03em]">Your {cat.noun} is for sale</DialogTitle>
            <DialogDescription className="text-sm text-ink-medium">
              {title} is now on the marketplace. We&apos;ll email you when someone pays for it.
            </DialogDescription>
          </div>
          <dl className="space-y-2 rounded-card bg-paper p-4 text-left text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-ink-medium">Your price</dt>
              <dd className="font-semibold tabular-nums">{formatKoboToNgn(askingPriceKobo)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-medium">Photos</dt>
              <dd className="font-semibold">{photos.length}</dd>
            </div>
          </dl>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ButtonLink href={publishedListingId ? `/gadget/${publishedListingId}` : "/seller/dashboard"} variant="secondary">
              See the listing
            </ButtonLink>
            <ButtonLink href="/seller/dashboard">Go to Selling</ButtonLink>
          </div>
        </DialogContent>
      </Dialog>

      <MinimalistAuthFooter />
    </div>
  );
}

/** A radio styled as a card, with an optional id for focusing it on error. */
function ConditionChoice({
  id,
  name = "sell-condition",
  value,
  checked,
  onChange,
  title,
  description,
}: {
  id?: string;
  name?: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  description?: string;
}) {
  return (
    <label
      className={cn(
        "flex min-h-12 cursor-pointer items-start gap-3 rounded-ui border bg-surface px-4 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
        checked ? "border-ink bg-paper" : "border-ink/30 hover:border-ink/60"
      )}
    >
      <input
        id={id}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        className="mt-0.5 size-4.5 shrink-0 cursor-pointer accent-ink"
      />
      <span className="flex flex-col gap-0.5">
        <span className="text-base font-medium">{title}</span>
        {description && <span className="text-sm text-ink-medium">{description}</span>}
      </span>
    </label>
  );
}
