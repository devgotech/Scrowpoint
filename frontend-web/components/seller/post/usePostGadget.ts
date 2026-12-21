"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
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
import { uploadErrorText } from "@/lib/uploadErrors";
import { uploadPhoto } from "@/components/upload/uploadCore";
import { listingVideo } from "@/lib/listingVideo";
import type { DeviceCondition } from "@/components/GadgetListingCard";
import {
  EMPTY_DETAILS,
  conditionErrors,
  detailFieldId,
  detailsForCategory,
  detailsFromListing,
  detailsPayload,
  hardwareErrors,
  type ListingDetailsState,
} from "@/lib/listingDetailsForm";
import {
  CATEGORIES,
  OTHER_BRAND,
  categoryConfig,
  cleanDeviceNumber,
  deviceNumberProblem,
  type ListingCategory,
} from "@/lib/listingCategories";

/**
 * Everything behind the Sell a gadget page: the form's state, resuming and
 * autosaving the seller's draft, checking each step, photo uploads (with the
 * five guided photo slots) and publishing. The step components only render.
 *
 * Money is kept in integer kobo.
 */

export interface PostGadgetPageProps {
  onSuccess?: (listingId: string) => void;
  onNavigateDashboard?: () => void;
  onNavigateMarketplace?: () => void;
}

export const STEPS = [
  { num: 1, title: "Details", short: "Details" },
  { num: 2, title: "Condition", short: "Condition" },
  { num: 3, title: "Photos", short: "Photos" },
  { num: 4, title: "Price and delivery", short: "Price" },
] as const;

export const MAX_PHOTOS = 10;

/** Format integer kobo into NGN currency string (e.g., 98000000 -> "₦980,000") */
export function formatKoboToNgn(kobo: number): string {
  const naira = Math.round(kobo / 100);
  return `₦${naira.toLocaleString("en-NG")}`;
}

/** "2:14 pm" */
export function formatSavedTime(date: Date): string {
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? "am" : "pm"}`;
}

/** Errors by field: this page's own fields, and the details questions ("origin", "spec.ram" and so on). */
export type Errors = Record<string, string>;

/** The element to focus for each field when it has an error. */
const FIELD_IDS: Record<string, string> = {
  brand: "sell-brand",
  model: "sell-model",
  storage: "sell-storage",
  number: "sell-number",
  condition: "sell-condition-mint",
  notes: "sell-notes",
};

export const fieldId = (key: string) => FIELD_IDS[key] ?? detailFieldId("sell", key);

/* ------------------------------------------------------------------ */
/* Photo slots                                                         */
/* ------------------------------------------------------------------ */

export type PhotoSlotKind = "front" | "back" | "screen" | "number" | "about" | "sticker" | "ports" | "strap";

export interface PhotoSlot {
  kind: PhotoSlotKind;
  label: string;
  /** The IMEI or serial photo: stored privately, never on the public listing. */
  private?: boolean;
  /** The label inside a sentence. */
  short: string;
}

/** Who sees the private IMEI photo. */
export const PRIVATE_PHOTO_HINT = "Not on your public listing. Only the buyer, after paying, and our team can see it.";

/** The id the private IMEI photo goes by on the page (it isn't a listing photo). */
export const IMEI_PHOTO_ID = "imei-photo";

export const SLOT_COUNT = 5;
/** The private IMEI or serial photo's place among the slots, in every category. */
const PRIVATE_SLOT = 3;
/** The order the photos are asked for: the private one comes last, to be checked against the number. */
export const SHOT_ORDER = [0, 1, 2, 4, PRIVATE_SLOT];

/** The five photos asked for, in cover-first order. The 4th and 5th follow the category. */
export function photoSlotsFor(category: ListingCategory): PhotoSlot[] {
  const number = (kind: PhotoSlotKind, short: string): PhotoSlot => ({
    kind,
    label: `${short.charAt(0).toUpperCase()}${short.slice(1)} (private)`,
    short,
    private: true,
  });
  const fourth =
    category === "laptop" || category === "wearable"
      ? number("about", "serial number")
      : category === "gaming"
      ? number("sticker", "serial number")
      : category === "tablet"
      ? number("number", "serial or IMEI")
      : number("number", "IMEI");
  const fifth: PhotoSlot =
    category === "wearable"
      ? { kind: "strap", label: "Strap and sensor", short: "strap and sensor" }
      : { kind: "ports", label: "Ports", short: "ports" };
  return [
    { kind: "front", label: "Front", short: "front" },
    { kind: "back", label: "Back", short: "back" },
    { kind: "screen", label: "Screen on", short: "screen" },
    fourth,
    fifth,
  ];
}

/** Which slot each photo fills is kept on this device, so it survives a reload. */
const slotStorageKey = (draftId: string) => `sp.sell.photoSlots.${draftId}`;

function readSavedSlots(draftId: string, photoIds: string[]): Record<string, number> | null {
  try {
    const raw = window.localStorage.getItem(slotStorageKey(draftId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    const used = new Set<number>();
    for (const id of photoIds) {
      const slot = saved[id];
      if (typeof slot === "number" && Number.isInteger(slot) && slot >= 0 && slot < SLOT_COUNT && !used.has(slot)) {
        out[id] = slot;
        used.add(slot);
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** Photos without a saved slot fill the public slots in order. */
function slotsByOrder(photoIds: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  photoIds.slice(0, SLOT_COUNT - 1).forEach((id, idx) => {
    // The fourth slot is the private photo's, so public photos skip it.
    out[id] = idx < PRIVATE_SLOT ? idx : idx + 1;
  });
  return out;
}

export type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; at: Date } | { kind: "error" };

export interface PhotoUpload {
  id: string;
  name: string;
  progress: number;
  /** The guided slot it goes into; none for an extra photo. */
  slot?: number;
}

export interface PhotoFailure {
  id: string;
  file: File;
  message: string;
  slot?: number;
  /** The photo it was meant to replace. */
  replacing?: string;
}

/** Keeps a request in `pending` until it settles. */
function trackWrite<T>(pending: Set<Promise<unknown>>, request: Promise<T>): Promise<T> {
  pending.add(request);
  const done = () => void pending.delete(request);
  request.then(done, done);
  return request;
}

export function usePostGadget({ onSuccess }: Pick<PostGadgetPageProps, "onSuccess">) {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState<number>(1);
  /** The furthest step reached; steps after it can't be jumped to from the steps bar. */
  const [furthestStep, setFurthestStep] = useState<number>(1);
  /** Steps whose errors are showing (after Continue was pressed on them). */
  const [checkedSteps, setCheckedSteps] = useState<number[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAdvancing, setIsAdvancing] = useState(false);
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
  // Where it's from, faults, repairs, the box, the warranty, and the answers
  // per type of gadget (the account lock is one of them).
  const [details, setDetails] = useState<ListingDetailsState>(EMPTY_DETAILS);
  const changeDetails = (patch: Partial<ListingDetailsState>) => setDetails((current) => ({ ...current, ...patch }));
  const [description, setDescription] = useState("");

  // Step 3: Listing photos. Each photo is resized and cleaned in the browser,
  // uploaded straight to storage, checked by the API, then attached to the
  // seller's draft, so photos survive a page reload.
  const [photos, setPhotos] = useState<{ id: string; url: string }[]>([]);
  /** The guided slot (0 to 4) each photo fills; photos without one are extras. */
  const [slotOf, setSlotOf] = useState<Record<string, number>>({});
  const [photoUploads, setPhotoUploads] = useState<PhotoUpload[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  // Photos that failed to upload, each with its own reason and a way to retry it.
  const [photoFailures, setPhotoFailures] = useState<PhotoFailure[]>([]);
  // The IMEI screen photo: uploaded to private storage and kept apart from
  // the listing photos, so it never appears on the public listing. The link
  // to it lasts a few minutes; empty when it couldn't be made.
  const [imeiPhoto, setImeiPhoto] = useState<{ id: string; url: string } | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);
  /** The photo the seller put first, when it isn't the front photo. */
  const [coverChoice, setCoverChoice] = useState<string | null>(null);
  // The guided photos: one slot on screen at a time, or the review of them all.
  const [photoView, setPhotoView] = useState<number | "review">("review");
  const [openedFromReview, setOpenedFromReview] = useState(false);
  /** The picked file of each slot, shown at once while it uploads. */
  const [localPreviews, setLocalPreviews] = useState<Record<number, string>>({});
  const previewUrls = useRef<string[]>([]);
  useEffect(() => {
    const urls = previewUrls.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  /** The number the seller said matches their private photo. */
  const [matchedNumber, setMatchedNumber] = useState("");
  const [numberDraft, setNumberDraft] = useState<string | null>(null);
  const [numberDraftError, setNumberDraftError] = useState<string | null>(null);
  // The optional inspection video, recorded in the browser.
  const [draftId, setDraftId] = useState<string | null>(null);
  const [video, setVideo] = useState<ListingMediaDTO | undefined>(undefined);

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

  const batteryNumber = cat.hasBattery && battery.trim() && !Number.isNaN(Number(battery)) ? Number(battery) : null;
  // Storage sizes for this category, plus a saved size that isn't listed.
  const storageOptions = storage && !cat.storages.includes(storage) ? [storage, ...cat.storages] : cat.storages;

  /* ---------------------------- photo order ---------------------------- */

  const slots = photoSlotsFor(category);
  /** The private IMEI slot, or -1 for categories without one. */
  const privateSlot = slots.findIndex((slot) => slot.private);
  /** The public listing photo in each guided slot, in slot order (none in the private slot). */
  const publicSlotPhotos = useMemo(
    () =>
      Array.from({ length: SLOT_COUNT }, (_, idx) =>
        idx === privateSlot ? null : photos.find((photo) => slotOf[photo.id] === idx) ?? null,
      ),
    [photos, slotOf, privateSlot],
  );
  /** The photo in each guided slot, in slot order: the private slot shows the IMEI photo. */
  const slotPhotos = useMemo(
    () => publicSlotPhotos.map((photo, idx) => (idx === privateSlot ? imeiPhoto : photo)),
    [publicSlotPhotos, privateSlot, imeiPhoto],
  );
  // A public photo saved in the private slot (a draft started before the IMEI
  // photo was private) is shown with the extras, where it can be removed.
  const extraPhotos = useMemo(
    () => photos.filter((photo) => slotOf[photo.id] === undefined || slotOf[photo.id] === privateSlot),
    [photos, slotOf, privateSlot],
  );
  /** The cover the seller chose, then the slots in order, then the extras: the order buyers see. */
  const orderedPhotos = useMemo(() => {
    const inOrder = [...publicSlotPhotos.filter((photo): photo is { id: string; url: string } => photo !== null), ...extraPhotos];
    const cover = inOrder.find((photo) => photo.id === coverChoice);
    return cover ? [cover, ...inOrder.filter((photo) => photo !== cover)] : inOrder;
  }, [publicSlotPhotos, extraPhotos, coverChoice]);
  const filledSlots = slotPhotos.filter(Boolean).length;
  const photoOrderKey = orderedPhotos.map((photo) => photo.id).join(",");
  /** The order last sent to (or loaded from) the server. */
  const serverOrderRef = useRef<string | null>(null);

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
      if (draft.hasImeiPhoto) setImeiPhoto({ id: IMEI_PHOTO_ID, url: draft.imeiPhotoUrl ?? "" });
      const loadedPhotos = [...(draft.media ?? [])]
        .filter((item) => item.mediaType === "photo")
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((item) => ({ id: item.id, url: item.mediaUrl }));
      setPhotos(loadedPhotos);
      const ids = loadedPhotos.map((photo) => photo.id);
      const savedSlots = readSavedSlots(draft.id, ids);
      const slotsNow = savedSlots && Object.keys(savedSlots).length > 0 ? savedSlots : slotsByOrder(ids);
      setSlotOf(slotsNow);
      // Something other than the front photo comes first: the seller chose that cover.
      if (ids.length > 0 && slotsNow[ids[0]] !== 0 && Object.values(slotsNow).includes(0)) setCoverChoice(ids[0]);
      // A new draft starts at the first photo; one with photos opens on the review.
      setPhotoView(ids.length > 0 || draft.hasImeiPhoto ? "review" : 0);
      serverOrderRef.current = ids.join(",");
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
      // A new draft has no answers, so restoring them is always safe.
      setDetails(detailsFromListing(draft));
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

  // Remember which slot each photo fills, on this device.
  useEffect(() => {
    if (!draftId) return;
    try {
      window.localStorage.setItem(slotStorageKey(draftId), JSON.stringify(slotOf));
    } catch {
      // Storage full or blocked: slots fall back to the photo order.
    }
  }, [draftId, slotOf]);

  /** The draft is thrown away or being published: nothing may save it now. */
  const discardedRef = useRef(false);
  /** Saves still on their way to the server; publishing waits for them all. */
  const pendingWrites = useRef(new Set<Promise<unknown>>());

  // Keep the server's photo order the same as the slots (the first photo is
  // the cover). The server adds each new photo at the end, so this runs after
  // adds, removals and replacements.
  useEffect(() => {
    if (!draftLoaded || serverOrderRef.current === null || publishedListingId) return;
    if (photoOrderKey === serverOrderRef.current) return;
    const ids = photoOrderKey ? photoOrderKey.split(",") : [];
    if (ids.length < 2) {
      serverOrderRef.current = photoOrderKey;
      return;
    }
    const timer = window.setTimeout(() => {
      if (discardedRef.current) return;
      void trackWrite(pendingWrites.current, listingsApi.reorderDraftMedia(ids)).then((res) => {
        if (res.ok) serverOrderRef.current = photoOrderKey;
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [photoOrderKey, draftLoaded, publishedListingId]);

  /* ---------------------------- autosave ---------------------------- */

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
    // The detail answers, half-answered or not: the server only checks they're
    // complete at publish. Answers that wouldn't be accepted are left out.
    ...detailsPayload(category, brand, details, battery),
    locationCity: pickupCity.trim(),
    locationState: stateRegion,
    // An empty list means "clear them", which the API refuses; leave it out until one is picked.
    ...(deliveryMethods.length > 0 ? { deliveryMethods } : {}),
    ...(needsDeliveryPayment && deliveryFeeMode ? { deliveryFeeMode } : {}),
    deliveryFeeSameState: feeSameStateNaira,
    deliveryFeeOtherState: feeOtherStateNaira,
  } satisfies ListingDraftInput);
  /** The last key the server confirmed saving. */
  const savedKey = useRef<string | null>(null);
  /** A key not yet confirmed by the server, saved at once if the page closes. */
  const unsavedKey = useRef<string | null>(null);
  const saveSeq = useRef(0);
  const [saveState, setSaveState] = useState<SaveState>({ kind: "idle" });

  /** Saves one version of the draft and reports it in the save status. */
  const saveDraft = async (key: string): Promise<boolean> => {
    if (discardedRef.current) return false;
    const seq = ++saveSeq.current;
    setSaveState({ kind: "saving" });
    const res = await trackWrite(pendingWrites.current, listingsApi.updateDraft(JSON.parse(key) as ListingDraftInput));
    // A newer save has started: let it report.
    if (seq !== saveSeq.current) return res.ok;
    if (res.ok) {
      savedKey.current = key;
      if (unsavedKey.current === key) unsavedKey.current = null;
      setSaveState({ kind: "saved", at: new Date() });
    } else {
      setSaveState({ kind: "error" });
    }
    return res.ok;
  };

  /** What's on screen now, for a publish that started before the last edit. */
  const latestKey = useRef(autosaveKey);
  useEffect(() => {
    latestKey.current = autosaveKey;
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
      if (autosaveKey === savedKey.current) return;
      void saveDraft(autosaveKey);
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

  /** Saves what's on screen now (Continue, and the retry in the save status). */
  const saveNow = async (): Promise<boolean> => {
    if (!draftLoaded || publishedListingId || discardedRef.current) return true;
    if (autosaveKey === savedKey.current && saveState.kind !== "error") {
      if (saveState.kind === "idle") setSaveState({ kind: "saved", at: new Date() });
      return true;
    }
    return saveDraft(autosaveKey);
  };

  /* ---------------------------- leaving ---------------------------- */

  // Cancel on the first step: with anything filled in, ask whether to keep the
  // draft for later or throw it away; with nothing, just leave.
  const [cancelOpen, setCancelOpen] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const hasProgress = Boolean(
    brand || model.trim() || askingPriceKobo > 0 || imei.trim() || description.trim() || pickupCity.trim() || photos.length || video || imeiPhoto,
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
    if (draftId) {
      try {
        window.localStorage.removeItem(slotStorageKey(draftId));
      } catch {
        // Nothing to clean up.
      }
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
    // Keep the answers that still make sense; the account question is asked again.
    setDetails((current) => detailsForCategory(current, next));
    setImeiVerificationResult(null);
    // The steps ask new questions: don't show errors before Continue.
    setCheckedSteps((current) => current.filter((step) => step !== 1 && step !== 2));
  };

  /* ---------------------------- steps ---------------------------- */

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
      Object.assign(e, hardwareErrors(category, brand, details, true));
    }
    if (step === 2) {
      const { origin, ...rest } = conditionErrors(category, brand, details, battery, true);
      if (origin) e.origin = origin;
      if (!condition) e.condition = "Choose the condition.";
      Object.assign(e, rest);
      if (condition === "salvage" && !description.trim()) e.notes = "Say what doesn't work.";
    }
    return e;
  };

  const shownErrors: Errors = checkedSteps.includes(currentStep) ? stepErrors(currentStep) : {};

  const goToStep = (step: number, focusId?: string) => {
    setCurrentStep(step);
    setFurthestStep((current) => Math.max(current, step));
    setPublishError(null);
    requestAnimationFrame(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const field = focusId ? document.getElementById(focusId) : null;
      if (field) {
        field.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
        field.focus({ preventScroll: true });
        return;
      }
      // The photo step opens on the photo itself, so its buttons are in view on a phone.
      const photosTop = step === 3 ? document.getElementById("sell-photos-top") : null;
      if (photosTop) photosTop.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
      else window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
      stepHeadingRef.current?.focus({ preventScroll: true });
    });
  };

  /**
   * Checks every step before `target`. On the first problem it shows that
   * step's errors, moves there and focuses the field, and returns false.
   */
  const checkStepsBefore = (target: number): boolean => {
    for (let step = 1; step < target; step++) {
      const errors = stepErrors(step);
      const first = Object.keys(errors)[0];
      if (first) {
        setCheckedSteps((current) => (current.includes(step) ? current : [...current, step]));
        if (step !== currentStep) setCurrentStep(step);
        requestAnimationFrame(() => document.getElementById(fieldId(first))?.focus());
        return false;
      }
    }
    return true;
  };

  /** Move to a step; going forward checks every step on the way. */
  const tryStep = (target: number) => {
    if (target <= currentStep) {
      goToStep(target);
      return;
    }
    if (checkStepsBefore(target)) goToStep(target);
  };

  /**
   * Continue (and jumping ahead in the steps bar): check the steps on the way,
   * save the draft and wait for it, then move on. A failed save still moves
   * on; the save status says so and offers to try again.
   */
  const goForward = async (target: number) => {
    if (target <= currentStep) {
      goToStep(target);
      return;
    }
    if (!checkStepsBefore(target)) return;
    setIsAdvancing(true);
    await saveNow();
    setIsAdvancing(false);
    goToStep(target);
  };

  /* ---------------------------- IMEI ---------------------------- */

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

  /* ---------------------------- photos ---------------------------- */

  const removeFromState = (photoId: string) => {
    setPhotos((current) => current.filter((photo) => photo.id !== photoId));
    setSlotOf((current) => {
      if (current[photoId] === undefined) return current;
      const next = { ...current };
      delete next[photoId];
      return next;
    });
  };

  /**
   * Resizes, uploads and attaches one photo, into a guided slot or as an
   * extra. Replacing a photo removes the old one once the new one is in (or
   * first, when the listing is already full). A failure is kept with its file
   * so it can be retried.
   */
  const uploadOnePhoto = async (file: File, options: { slot?: number; replacing?: string } = {}) => {
    const { slot, replacing } = options;
    const uploadId = crypto.randomUUID();
    setPhotoUploads((current) => [...current, { id: uploadId, name: file.name, progress: 0, slot }]);
    let oldRemoved = false;
    try {
      if (replacing && photos.length >= MAX_PHOTOS) {
        const removed = await listingsApi.removeDraftMedia(replacing);
        if (!removed.ok) throw new Error(removed.error || "The old photo couldn't be removed.");
        removeFromState(replacing);
        oldRemoved = true;
      }
      const { result: uploaded } = await uploadPhoto(file, "listing-draft", "listing_photo", (progress) =>
        setPhotoUploads((current) => current.map((item) => (item.id === uploadId ? { ...item, progress } : item)))
      );
      if (!uploaded.fileUrl) throw new Error("The photo was stored but has no address.");
      const attached = await listingsApi.addDraftPhoto(uploaded.fileUrl);
      if (!attached.ok || !attached.data) {
        throw new Error(attached.error || "The photo couldn't be added to your listing.");
      }
      const media = attached.data;
      if (replacing && !oldRemoved) {
        const removed = await listingsApi.removeDraftMedia(replacing);
        if (removed.ok) {
          removeFromState(replacing);
        } else {
          // Keep the old photo as an extra rather than lose track of it.
          setSlotOf((current) => {
            const next = { ...current };
            delete next[replacing];
            return next;
          });
          setPhotoError(removed.error || "The old photo couldn't be removed. It's now with your extra photos.");
        }
      }
      setPhotos((current) => [...current, { id: media.id, url: media.mediaUrl }]);
      // A new version of the chosen cover stays the cover.
      if (replacing) setCoverChoice((current) => (current === replacing ? media.id : current));
      if (slot !== undefined) {
        setSlotOf((current) => {
          // Another photo got there first: this one becomes an extra.
          const taken = Object.entries(current).some(([id, s]) => s === slot && id !== replacing);
          return taken ? current : { ...current, [media.id]: slot };
        });
      }
    } catch (error) {
      const message = uploadErrorText(error, "photo", "The photo couldn't be uploaded.");
      setPhotoFailures((current) => [
        ...current,
        { id: uploadId, file, message, slot, replacing: oldRemoved ? undefined : replacing },
      ]);
    } finally {
      setPhotoUploads((current) => current.filter((item) => item.id !== uploadId));
    }
  };

  /**
   * The IMEI screen photo: resized and cleaned like the others, uploaded to
   * private storage, and put on the draft apart from the listing photos.
   */
  const uploadImeiPhoto = async (file: File, slot: number) => {
    const uploadId = crypto.randomUUID();
    setPhotoUploads((current) => [...current, { id: uploadId, name: file.name, progress: 0, slot }]);
    try {
      const { result: uploaded } = await uploadPhoto(file, "listing-draft", "imei_photo", (progress) =>
        setPhotoUploads((current) => current.map((item) => (item.id === uploadId ? { ...item, progress } : item)))
      );
      const attached = await listingsApi.setDraftImeiPhoto(uploaded.s3Key);
      if (!attached.ok || !attached.data) {
        throw new Error(attached.error || "The photo couldn't be added to your listing.");
      }
      setImeiPhoto({ id: IMEI_PHOTO_ID, url: attached.data.imeiPhotoUrl ?? "" });
    } catch (error) {
      const message = uploadErrorText(error, "photo", "The photo couldn't be uploaded.");
      setPhotoFailures((current) => [...current, { id: uploadId, file, message, slot }]);
    } finally {
      setPhotoUploads((current) => current.filter((item) => item.id !== uploadId));
    }
  };

  // The private IMEI photo doesn't count towards the listing's photos.
  const roomLeft = MAX_PHOTOS - photos.length - photoUploads.filter((upload) => upload.slot !== privateSlot).length;

  /** Extra photos: several at once, one upload at a time. */
  const handleExtraFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    setPhotoError(null);
    const files = Array.from(fileList).slice(0, Math.max(0, roomLeft));
    if (files.length < fileList.length) {
      setPhotoError(`A listing can have up to ${MAX_PHOTOS} photos.`);
    }

    // One at a time: on mobile data, parallel uploads only slow each other down.
    for (const file of files) {
      await uploadOnePhoto(file);
    }
  };

  /** Shows a picked photo straight away, before it has uploaded. */
  const showLocally = (slot: number, file: File) => {
    const url = URL.createObjectURL(file);
    previewUrls.current.push(url);
    setLocalPreviews((current) => ({ ...current, [slot]: url }));
  };
  const forgetLocal = (slot: number) =>
    setLocalPreviews((current) => {
      const next = { ...current };
      delete next[slot];
      return next;
    });

  /** One photo for a guided slot: fills it, or replaces the photo in it. */
  const handleSlotFile = async (slot: number, file: File | undefined) => {
    if (!file) return;
    setPhotoError(null);
    // This photo replaces any earlier try at the same slot.
    setPhotoFailures((current) => current.filter((item) => item.slot !== slot));
    if (slot === privateSlot) {
      setMatchedNumber("");
      showLocally(slot, file);
      await uploadImeiPhoto(file, slot);
      return;
    }
    const current = slotPhotos[slot];
    if (!current && roomLeft <= 0) {
      setPhotoError(`A listing can have up to ${MAX_PHOTOS} photos. Remove an extra photo first.`);
      return;
    }
    showLocally(slot, file);
    await uploadOnePhoto(file, { slot, replacing: current?.id });
  };

  /** Another photo in place of an extra one. */
  const replaceExtra = async (photoId: string, file: File | undefined) => {
    if (!file) return;
    setPhotoError(null);
    await uploadOnePhoto(file, { replacing: photoId });
  };

  /** A new link to the private photo: each one works for a few minutes. */
  const refreshImeiPhoto = async (): Promise<boolean> => {
    if (!draftId) return false;
    const res = await listingsApi.imeiPhoto(draftId);
    const url = res.ok ? res.data?.url : undefined;
    if (!url) return false;
    setImeiPhoto((current) => (current ? { ...current, url } : current));
    return true;
  };

  /* ------------------------- one photo at a time ------------------------- */

  const slotUploading = (slot: number) => photoUploads.some((upload) => upload.slot === slot);
  const slotFilled = (slot: number) => Boolean(slotPhotos[slot]) || slotUploading(slot);
  const missingSlots = SHOT_ORDER.filter((slot) => !slotFilled(slot));
  const numberMatched = matchedNumber !== "" && matchedNumber === cleanImei;

  const openPhotoView = (view: number | "review", fromReview = false) => {
    setPhotoView(view);
    setOpenedFromReview(fromReview);
    setNumberDraft(null);
    setNumberDraftError(null);
    requestAnimationFrame(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const heading = document.getElementById("sell-photos");
      heading?.focus({ preventScroll: true });
      document.getElementById("sell-photos-top")?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    });
  };

  /** On to the next photo still to take, then the review. */
  const nextPhoto = () => {
    if (photoView === "review") return;
    const rest = SHOT_ORDER.slice(SHOT_ORDER.indexOf(photoView) + 1);
    const next = rest.find((slot) => !slotFilled(slot) || (slot === privateSlot && !openedFromReview && !numberMatched));
    openPhotoView(next ?? "review", next !== undefined && openedFromReview);
  };

  const previousPhoto = () => {
    if (photoView === "review") return;
    if (openedFromReview) {
      openPhotoView("review");
      return;
    }
    const at = SHOT_ORDER.indexOf(photoView);
    if (at === 0) goToStep(2);
    else openPhotoView(SHOT_ORDER[at - 1]);
  };

  /** "Yes, they match": the number typed is the one in the private photo. */
  const confirmNumber = () => {
    setMatchedNumber(cleanImei);
    openPhotoView("review");
  };

  const saveNumber = () => {
    const problem = deviceNumberProblem(cat, numberDraft ?? "");
    if (problem) {
      setNumberDraftError(problem);
      document.getElementById("sell-number-fix")?.focus();
      return;
    }
    setImei(numberDraft ?? "");
    setImeiVerificationResult(null);
    setNumberDraft(null);
    setNumberDraftError(null);
  };

  const retryPhoto = (failureId: string) => {
    const failure = photoFailures.find((item) => item.id === failureId);
    if (!failure) return;
    setPhotoFailures((current) => current.filter((item) => item.id !== failureId));
    const slot = failure.slot;
    if (slot === undefined) {
      void uploadOnePhoto(failure.file);
      return;
    }
    if (slot === privateSlot) {
      // Never into the public photos: it shows the full IMEI.
      if (!photoUploads.some((upload) => upload.slot === slot)) void uploadImeiPhoto(failure.file, slot);
      return;
    }
    const inSlot = slotPhotos[slot];
    const slotBusy = photoUploads.some((upload) => upload.slot === slot);
    if (!inSlot && !slotBusy) void uploadOnePhoto(failure.file, { slot });
    else if (inSlot && failure.replacing === inSlot.id && !slotBusy) void uploadOnePhoto(failure.file, { slot, replacing: inSlot.id });
    else void uploadOnePhoto(failure.file);
  };

  const dismissFailure = (failureId: string) =>
    setPhotoFailures((current) => current.filter((item) => item.id !== failureId));

  /** Takes a photo off the draft. Returns whether it went (so focus can move only then). */
  const handleRemovePhoto = async (photoId: string): Promise<boolean> => {
    setPhotoError(null);
    if (photoId === IMEI_PHOTO_ID) {
      const removed = await listingsApi.removeDraftImeiPhoto();
      if (!removed.ok && removed.status !== 404) {
        setPhotoError(removed.error || "The photo couldn't be removed.");
        return false;
      }
      setImeiPhoto(null);
      setMatchedNumber("");
      forgetLocal(privateSlot);
      return true;
    }
    const removed = await listingsApi.removeDraftMedia(photoId);
    if (!removed.ok) {
      setPhotoError(removed.error || "The photo couldn't be removed.");
      return false;
    }
    const slot = slotOf[photoId];
    if (slot !== undefined) forgetLocal(slot);
    removeFromState(photoId);
    return true;
  };

  /* ---------------------------- publish ---------------------------- */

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
    if (missingSlots.length > 0) {
      const names = missingSlots.map((slot) => slots[slot].short);
      const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
      missing.push({ text: `Add ${names.length > 1 ? "these photos" : "this photo"}: ${list}.`, step: 3, id: "sell-photos" });
    }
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
    // Stop autosave first. A save that reached the server after publishing
    // would start a new draft with this listing's details.
    discardedRef.current = true;
    unsavedKey.current = null;
    await Promise.allSettled([...pendingWrites.current]);
    const publishingKey = autosaveKey;
    /** Publishing didn't happen: autosave takes over again, with anything typed meanwhile. */
    const resumeAutosave = (detailsSaved: boolean) => {
      discardedRef.current = false;
      if (detailsSaved) savedKey.current = publishingKey;
      const key = latestKey.current;
      if (key !== savedKey.current) {
        unsavedKey.current = key;
        void saveDraft(key);
      }
      setIsSubmitting(false);
    };
    // Make sure the server has the cover first before publishing.
    const orderIds = orderedPhotos.map((photo) => photo.id);
    if (orderIds.length > 1 && photoOrderKey !== serverOrderRef.current) {
      const reordered = await listingsApi.reorderDraftMedia(orderIds);
      if (reordered.ok) serverOrderRef.current = photoOrderKey;
    }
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
      ...detailsPayload(category, brand, details, battery),
      imei: cleanDeviceNumber(imei),
      locationCity: pickupCity.trim(),
      locationState: stateRegion,
      deliveryMethods,
      ...(needsDeliveryPayment && deliveryFeeMode ? { deliveryFeeMode } : {}),
      deliveryFeeSameState: feeSameStateNaira,
      deliveryFeeOtherState: feeOtherStateNaira,
    });
    if (!saved.ok) {
      resumeAutosave(false);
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
    if (published.ok && published.data) {
      setIsSubmitting(false);
      const listing: BackendListingDTO = published.data;
      setPublishedListingId(listing.id);
      if (draftId) {
        try {
          window.localStorage.removeItem(slotStorageKey(draftId));
        } catch {
          // Nothing to clean up.
        }
      }
      onSuccess?.(listing.id);
      return;
    }
    // The backend refused the listing (e.g. identity not verified yet).
    resumeAutosave(true);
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
    if (target.step === 3) {
      if (currentStep !== 3) goToStep(3);
      openPhotoView(missingSlots[0] ?? "review", true);
      return;
    }
    if (target.step !== currentStep) goToStep(target.step, target.id);
    else requestAnimationFrame(() => document.getElementById(target.id)?.focus());
  };

  const title = [brand, model.trim()].filter(Boolean).join(" ");

  return {
    // navigation
    currentStep,
    furthestStep,
    goToStep,
    goForward,
    tryStep,
    isAdvancing,
    stepHeadingRef,
    shownErrors,
    // saving
    saveState,
    saveNow,
    draftLoaded,
    draftId,
    // leaving
    cancel,
    cancelOpen,
    setCancelOpen,
    discarding,
    discardError,
    discardListing,
    // step 1
    category,
    cat,
    changeCategory,
    brandChoice,
    setBrandChoice,
    brandOther,
    setBrandOther,
    brand,
    model,
    setModel,
    storage,
    setStorage,
    storageOptions,
    color,
    setColor,
    imei,
    setImei,
    isVerifyingImei,
    imeiVerificationResult,
    setImeiVerificationResult,
    handleVerifyImei,
    // step 2
    condition,
    setCondition,
    battery,
    setBattery,
    batteryNumber,
    details,
    changeDetails,
    description,
    setDescription,
    // step 3
    photos,
    slots,
    slotPhotos,
    extraPhotos,
    orderedPhotos,
    filledSlots,
    photoUploads,
    photoError,
    photoFailures,
    roomLeft,
    handleExtraFiles,
    handleSlotFile,
    retryPhoto,
    dismissFailure,
    handleRemovePhoto,
    setPhotoError,
    replaceExtra,
    setCoverChoice,
    privateSlot,
    localPreviews,
    forgetLocal,
    refreshImeiPhoto,
    photoView,
    openPhotoView,
    nextPhoto,
    previousPhoto,
    slotFilled,
    slotUploading,
    missingSlots,
    numberMatched,
    confirmNumber,
    numberDraft,
    setNumberDraft,
    numberDraftError,
    setNumberDraftError,
    saveNumber,
    video,
    setVideo,
    // step 4
    askingPriceKobo,
    setAskingPriceKobo,
    stateRegion,
    setStateRegion,
    pickupCity,
    setPickupCity,
    deliveryMethods,
    setDeliveryMethods,
    deliveryFeeMode,
    setDeliveryFeeMode,
    feeSameStateNaira,
    setFeeSameStateNaira,
    feeOtherStateNaira,
    setFeeOtherStateNaira,
    needsDeliveryPayment,
    feesAtCheckout,
    feeRateBps,
    escrowFeeKobo,
    sameStateFeeKobo,
    otherStateFeeKobo,
    sellerNetPayoutKobo,
    // publish
    isSubmitting,
    handlePublish,
    publishError,
    publishErrorRef,
    goToPublishProblem,
    publishedListingId,
    title,
  };
}

export type PostGadgetForm = ReturnType<typeof usePostGadget>;
