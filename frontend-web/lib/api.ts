/**
 * Scrowpoint Centralized Typed API Client
 * Connects the Next.js frontend to the Go Core Backend (/api/*)
 * using the httpOnly session cookie and graceful offline/preview fallback.
 */

import { friendlyApiError, tooManyAttemptsMessage } from "@/lib/apiErrors";
import type { ListingOrigin } from "@/lib/listingSpecs";

export interface ApiEnvelope<T> {
  status?: string;
  message?: string;
  data?: T;
}

// The session token lives only in an httpOnly cookie ("sp_token") set by the
// backend, so scripts on the page can never read or leak it. The browser sends
// it with every same-origin /api request. The non-secret "sp_session" flag
// below just tells the UI (and the route guard) that someone is signed in.

const SESSION_FLAG = "sp_session";
// Older builds kept the token and raw sign-in responses in browser storage.
const LEGACY_STORAGE_KEYS = ["sp_auth_token", "sp_access_token", "sp_user"];

/** Header the backend requires on cookie-authenticated requests that change data. */
export const CLIENT_HEADERS: Readonly<Record<string, string>> = { "X-Scrowpoint-Client": "web" };

/** True when this browser has a signed-in session (the flag, not the token). */
export function hasAuthSession(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split("; ").some((c) => c.startsWith(`${SESSION_FLAG}=`) && c.length > SESSION_FLAG.length + 1);
}

/** Marks the browser as signed in after the backend has set the session cookie. */
export function markAuthSession() {
  if (typeof window === "undefined") return;
  for (const key of LEGACY_STORAGE_KEYS) window.localStorage.removeItem(key);
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${SESSION_FLAG}=1; Path=/; Max-Age=604800; SameSite=Lax${secure}`;
}

/** Forgets the local session (the backend clears the httpOnly cookie on logout). */
export function clearAuthSession() {
  if (typeof window === "undefined") return;
  for (const key of LEGACY_STORAGE_KEYS) window.localStorage.removeItem(key);
  window.localStorage.removeItem("sp_auth_user");
  document.cookie = `${SESSION_FLAG}=; Path=/; Max-Age=0; SameSite=Lax`;
  // A script-readable token cookie written by older builds (httpOnly ones are
  // untouched by this and are cleared by the backend instead).
  document.cookie = "sp_token=; Path=/; Max-Age=0; SameSite=Lax";
}

/**
 * Core HTTP wrapper that sends the session cookie and client header, parses JSON envelopes,
 * and returns `{ ok, data, error, status }` without throwing on network unreachable
 * so preview environments can seamlessly fall back.
 */
export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...CLIENT_HEADERS,
    ...(options.headers as Record<string, string> | undefined),
  };
  const signedIn = hasAuthSession();

  try {
    const res = await fetch(normalizedPath, {
      ...options,
      headers,
      credentials: "same-origin",
    });

    // The backend ended this session (signed out elsewhere, revoked, or the
    // inactivity lock): clear it and send the user to sign in again.
    if (res.status === 401 && signedIn && typeof window !== "undefined") {
      const text = await res.clone().text();
      if (text.includes("Session expired or revoked")) {
        clearAuthSession();
        window.dispatchEvent(new Event("scrowpoint-auth-change"));
        if (!window.location.pathname.startsWith("/login")) {
          // A full load on purpose: it drops all in-memory state of the ended session.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign("/login?expired=1&redirect=" + encodeURIComponent(window.location.pathname));
        }
      }
    }

    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      return {
        ok: false,
        status: res.status,
        data: null,
        error: `Unexpected content-type: ${contentType || "none"}`,
      };
    }

    const payload = await res.json();

    if (!res.ok) {
      const limited = res.status === 429 ? tooManyAttemptsMessage(res.headers.get("Retry-After")) : null;
      return {
        ok: false,
        status: res.status,
        data: null,
        error: limited ?? friendlyApiError(payload?.error || payload?.message || `HTTP ${res.status}`, res.status),
      };
    }

    const unwrapped =
      payload && typeof payload === "object" && "data" in payload
        ? (payload.data as T)
        : (payload as T);

    return {
      ok: true,
      status: res.status,
      data: unwrapped,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: friendlyApiError(err instanceof Error ? err.message : "Network unreachable", 0),
    };
  }
}

// ============================================================================
// 1. AUTHENTICATION & USER PROFILE API
// ============================================================================
/** GET /api/auth/sessions: one signed-in device. */
export interface SignedInSessionDTO {
  id: string;
  /** e.g. "Chrome on Windows"; empty when the browser didn't say. */
  device: string;
  ipAddress?: string;
  signedInAt: string;
  lastActiveAt: string;
  /** The device you're using now. */
  current: boolean;
}

export interface AuthUserDTO {
  id: string;
  email: string;
  name?: string;
  phone?: string;
  full_name?: string;
  role: string;
  kycStatus?: string;
  kyc_tier?: string;
  emailVerifiedAt?: string | null;
  email_verified?: boolean;
  location?: string;
  twoFactorEnabled?: boolean;
  sessionIdleLock?: boolean;
  /** A Google account can sign in to this account (GET /api/auth/me only). */
  googleLinked?: boolean;
  /** A Facebook account can sign in to this account (GET /api/auth/me only). */
  facebookLinked?: boolean;
  /**
   * Made by Google or Facebook sign-in and no password set yet. Accounts made
   * before 9 Dec 2026 don't have this even when they have no real password.
   */
  passwordUnset?: boolean;
  /** Withdrawals and payout-account changes are frozen until then (after account recovery). */
  payoutHoldUntil?: string;
  /** After account recovery: the next ID check must match the legal name. */
  recoveryIdentityCheck?: boolean;
  /** Name on the user's ID record, set when Smile ID verification passes. */
  legalName?: string;
  legalNameVerifiedAt?: string;
  /** Public merchant name shown on listings. */
  storeName?: string;
  /** A preset icon ("/avatars/laptop.svg") or an uploaded profile photo. */
  avatarUrl?: string;
}

export interface AuthResponseDTO {
  /** Set instead of a session when the account has two-factor sign-in on. */
  mfaRequired?: boolean;
  mfaToken?: string;
  access_token?: string;
  token?: string;
  user?: AuthUserDTO;
  verification_code_preview?: string;
  verificationCodePreview?: string;
}

export const authApi = {
  login: (payload: { email: string; password?: string }) =>
    apiFetch<AuthResponseDTO>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  signup: (payload: {
    email: string;
    phone: string;
    password?: string;
    full_name: string;
    role: string;
  }) =>
    apiFetch<AuthResponseDTO>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  oauth: (
    provider: "google" | "facebook",
    payload: {
      email: string;
      name: string;
      providerUid: string;
      termsAccepted?: boolean;
    }
  ) =>
    // Unverified preset-account demo sign-in; the backend disables it in production.
    apiFetch<AuthResponseDTO>(`/api/auth/oauth/preview/${provider}`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Google web client ID; responds 503 when Google sign-in isn't configured. */
  googleConfig: () => apiFetch<{ clientId: string }>("/api/auth/oauth/google/config"),

  /** Exchanges a Google Identity Services ID token for a Scrowpoint session. */
  googleLogin: (payload: { credential: string; termsAccepted?: boolean; inviteCode?: string }) =>
    apiFetch<AuthResponseDTO>("/api/auth/oauth/google", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Facebook app ID and Graph API version; responds 503 when not configured. */
  facebookConfig: () =>
    apiFetch<{ appId: string; graphVersion: string }>("/api/auth/oauth/facebook/config"),

  /** Exchanges a Facebook Login access token for a Scrowpoint session. */
  facebookLogin: (payload: { accessToken: string; termsAccepted?: boolean; inviteCode?: string }) =>
    apiFetch<AuthResponseDTO>("/api/auth/oauth/facebook", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  verifyEmail: (payload: { token: string }) =>
    apiFetch<{ message: string }>("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resendVerification: () =>
    apiFetch<{ message: string; verificationCodePreview?: string }>("/api/auth/resend-verification", {
      method: "POST",
    }),

  /** What a staff invite link is for: masked email, role and whether it still works. */
  lookupStaffInvite: (token: string) =>
    apiFetch<{ email: string; role: string; expiresAt: string; status: "valid" | "used" | "expired" }>(
      `/api/auth/staff-invites/${encodeURIComponent(token)}`,
    ),

  acceptMediatorInvitation: (payload: {
    token: string;
    name: string;
    password: string;
  }) =>
    apiFetch<AuthResponseDTO>("/api/auth/mediator-invitations/accept", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  requestPasswordReset: (payload: { email: string }) =>
    apiFetch<{ message: string; resetTokenPreview?: string }>("/api/auth/request-password-reset", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resetPassword: (payload: { token: string; newPassword: string }) =>
    apiFetch<{ reset: boolean }>("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getMe: () => apiFetch<AuthUserDTO>("/api/users/me"),

  /** Second sign-in step: the code from the authenticator app (or a recovery code). */
  completeMfaLogin: (mfaToken: string, code: string) =>
    apiFetch<AuthResponseDTO>("/api/auth/login/2fa", {
      method: "POST",
      headers: { Authorization: `Bearer ${mfaToken}` },
      body: JSON.stringify({ code }),
    }),

  /**
   * Saves the avatar: a preset icon path, the fileUrl of a photo uploaded with
   * purpose "profile_photo", or "" to remove it.
   */
  updateAvatar: (avatarUrl: string) =>
    apiFetch<AuthUserDTO>("/api/users/me/avatar", {
      method: "PUT",
      body: JSON.stringify({ avatarUrl }),
    }),

  /** Saves profile fields. The backend refuses name changes once verified. */
  updateProfile: (payload: { name?: string; storeName?: string; phone?: string; location?: string }) =>
    apiFetch<AuthUserDTO>("/api/users/me/profile", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

// ============================================================================
// 2. KYC & SMILE ID BIOMETRIC VERIFICATION API
// ============================================================================
export interface KYCStatusDTO {
  user_id?: string;
  kyc_tier: string;
  status: string;
  id_type?: string;
  masked_id?: string;
  verified_at?: string;
  message?: string;
  providerRef?: string;
  rejectionReason?: string;
  /** not_started | awaiting_result | in_review | approved | rejected */
  stage?: string;
  /** Smile ID sandbox only: test identities the tester can choose from. */
  sandboxOutcomes?: SandboxOutcomeDTO[];
}

/** A Smile ID sandbox test identity and the result it always produces. */
export interface SandboxOutcomeDTO {
  key: string;
  label: string;
  result: string;
  name: string;
}

export const kycApi = {
  getStatus: () => apiFetch<KYCStatusDTO>("/api/kyc/status"),

  /** Single-use link (10 min) to continue verification on a phone. */
  createHandoff: () =>
    apiFetch<{ url: string; expiresAt: string }>("/api/kyc/handoff", { method: "POST" }),

  /** Phone side: exchange a handoff code for a KYC-only session. */
  redeemHandoff: (code: string) =>
    apiFetch<AuthResponseDTO>("/api/auth/kyc-handoff/redeem", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  /**
   * Manual check, for when Smile ID can't be used: photos of an ID and a
   * selfie uploaded with `uploadToPresignedUrl(..., { purpose: "identity_document" })`.
   */
  submitManual: (payload: { idType: string; idNumber: string; documentKey: string; selfieKey: string }) =>
    apiFetch<{ id: string; status: string }>("/api/kyc/submit", {
      method: "POST",
      body: JSON.stringify({
        idType: payload.idType,
        idNumber: payload.idNumber,
        documentUrl: payload.documentKey,
        selfieUrl: payload.selfieKey,
      }),
    }),

  /** Tells the backend Smile ID's capture flow finished for this session. */
  markSmileIDSubmitted: (sessionId: string, smileJobId?: string) =>
    apiFetch<{ status: string }>("/api/kyc/smile/submitted", {
      method: "POST",
      body: JSON.stringify({ sessionId, smileJobId }),
    }),

  /** sandboxOutcome picks a Smile ID test identity; ignored in production. */
  startSmileIDSession: (sandboxOutcome?: string) =>
    apiFetch<{
      token: string;
      environment: "sandbox" | "production";
      partnerId: string;
      callbackUrl: string;
      sessionId: string;
      userId: string;
      jobId: string;
      /** True when the token already carries names/email (sandbox test identity). */
      userDetailsBound?: boolean;
      /** Nigerian ID document types the check accepts (Document Verification). */
      idTypes?: string[];
      partnerName: string;
      logoUrl: string;
      policyUrl: string;
      themeColor: string;
    }>("/api/kyc/smile/session", {
      method: "POST",
      body: JSON.stringify(sandboxOutcome ? { sandboxOutcome } : {}),
    }),
};

// ============================================================================
// 3. MARKETPLACE LISTINGS & IMEI DIAGNOSTICS API
// ============================================================================
/** A listing photo or other media item, as the Go backend returns it. */
export interface ListingMediaDTO {
  id: string;
  listingId: string;
  mediaUrl: string;
  mediaType: string;
  sortOrder: number;
  /** A video's length in seconds. */
  durationSec?: number;
  /** A video's poster image and smaller 720p copy, once processed. */
  posterUrl?: string;
  playbackUrl?: string;
}

/** A buyer's review of a seller, as anyone sees it (hidden ones keep only their stars). */
export interface PublicReviewDTO {
  id: string;
  rating: number;
  comment?: string;
  item?: string;
  buyerName: string;
  reply?: string;
  repliedAt?: string;
  hidden?: boolean;
  createdAt: string;
}

/** An order's review in the escrow room. */
export interface OrderReviewDTO {
  review?: PublicReviewDTO;
  /** The buyer can still rate the seller (until reviewableUntil). */
  canReview: boolean;
  reviewableUntil?: string;
  /** The seller can still answer the review, once. */
  canReply: boolean;
}

/** A seller's rating and a page of their reviews, newest first. */
export interface SellerReviewsDTO {
  sellerId: string;
  seller: PublicSellerDTO;
  completedSales: number;
  ratingAvg: number;
  ratingCount: number;
  /** How many reviews gave 1 to 5 stars: stars[0] is 1 star. */
  stars: [number, number, number, number, number];
  reviews: PublicReviewDTO[];
  total: number;
  page: number;
}

/** Seller ratings and reviews. */
export const reviewsApi = {
  forOrder: (orderId: string) =>
    apiFetch<OrderReviewDTO>(`/api/orders/${encodeURIComponent(orderId)}/review`, { cache: "no-store" }),
  submit: (orderId: string, input: { rating: number; comment?: string }) =>
    apiFetch<PublicReviewDTO>(`/api/orders/${encodeURIComponent(orderId)}/review`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  reply: (orderId: string, text: string) =>
    apiFetch<PublicReviewDTO>(`/api/orders/${encodeURIComponent(orderId)}/review/reply`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  forSeller: (sellerId: string, page = 1) =>
    apiFetch<SellerReviewsDTO>(`/api/sellers/${encodeURIComponent(sellerId)}/reviews?page=${page}`, { cache: "no-store" }),
};

/** What buyers see about a seller (never contact details). */
export interface PublicSellerDTO {
  id: string;
  displayName: string;
  verified: boolean;
  ratingAvg: number;
  ratingCount: number;
  memberSince: string;
}

/**
 * A listing as the Go backend returns it (`db.Listing`). Prices are in naira.
 * Public responses leave out `imei` and show only `imeiLast4`.
 */
export interface BackendListingDTO {
  id: string;
  sellerId: string;
  category: string;
  brand: string;
  model: string;
  sku: string;
  condition: "mint" | "good" | "fair" | "salvage";
  price: number;
  currency: string;
  escrowTerms?: string;
  description?: string;
  storage?: string;
  color?: string;
  batteryHealth?: number;
  /** Where it's from; unset on listings published before E6. See `lib/listingSpecs.ts`. */
  origin?: ListingOrigin;
  faults?: string[];
  repairs?: string[];
  inTheBox?: string[];
  /** Warranty end as "YYYY-MM". */
  warrantyUntil?: string;
  /** Answers per type of gadget; values are strings (numbers as digits, or "not_sure"). */
  specs?: Record<string, string>;
  imei?: string;
  imeiLast4?: string;
  imeiVerified?: boolean;
  locationCity?: string;
  locationState?: string;
  /** "locked": a buyer has an open order on it. "removed": the seller unpublished it. */
  status: "draft" | "live" | "locked" | "sold" | "removed" | string;
  fulfillmentMethod?: string;
  /** Delivery methods the seller accepts (empty on older listings: courier only). */
  deliveryMethods?: DeliveryMethod[];
  /** How the buyer pays for delivery; unset on older listings. */
  deliveryFeeMode?: DeliveryFeeMode;
  /** Delivery fees in naira when paid at checkout: within the seller's state, and to other states. */
  deliveryFeeSameState?: number;
  deliveryFeeOtherState?: number;
  media?: ListingMediaDTO[];
  seller?: PublicSellerDTO;
  /** Set when the listing came off sale because its order was refunded: check the device, then relist. */
  refundedBackAt?: string;
  /** The seller's own draft only: whether it has the private IMEI photo, and a 5-minute link to it. */
  hasImeiPhoto?: boolean;
  imeiPhotoUrl?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** A 5-minute link to a listing's private IMEI or serial photo. */
export interface ImeiPhotoLinkDTO {
  url: string;
  expiresIn: number;
  viewer: "buyer" | "seller" | "staff";
}

/** "shipping" is a courier with tracking; "park" is a driver through a motor park. */
export type DeliveryMethod = "shipping" | "park" | "local_handoff";
/**
 * "checkout": the fee is paid with the order and held in escrow. "on_collection": the buyer pays the driver or park.
 * "courier": Courier via Scrowpoint (D6): the buyer pays the live courier price at checkout and Scrowpoint books the courier.
 */
export type DeliveryFeeMode = "checkout" | "on_collection" | "courier";

export const DELIVERY_METHOD_LABELS: Record<DeliveryMethod, string> = {
  shipping: "Courier",
  park: "Park / driver",
  local_handoff: "Meet in person",
};

/** The methods a listing accepts, falling back to its single older field. */
export function listingDeliveryMethods(listing: Pick<BackendListingDTO, "deliveryMethods" | "fulfillmentMethod">): DeliveryMethod[] {
  if (listing.deliveryMethods && listing.deliveryMethods.length > 0) return listing.deliveryMethods;
  const single = listing.fulfillmentMethod as DeliveryMethod | undefined;
  return single === "park" || single === "local_handoff" || single === "shipping" ? [single] : ["shipping"];
}

/** The 36 states and the FCT, for delivery fees. */
export const NIGERIAN_STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River",
  "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "FCT", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano",
  "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo",
  "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara",
] as const;

/** Matches the server's state comparison: case and a trailing "State" are ignored. */
export function sameState(a?: string, b?: string): boolean {
  const norm = (s?: string) => {
    const v = (s ?? "").trim().toLowerCase().replace(/\s*state$/, "").trim();
    return ["fct", "abuja", "federal capital territory", "fct abuja", "abuja fct"].includes(v) ? "fct" : v;
  };
  const na = norm(a);
  return na !== "" && na === norm(b);
}

/** Fields a seller sets on their draft (`POST /api/listings/draft`). */
export interface ListingDraftInput {
  category?: string;
  brand?: string;
  model?: string;
  storage?: string;
  color?: string;
  condition?: "mint" | "good" | "fair" | "salvage";
  /** Asking price in naira. */
  price?: number;
  currency?: string;
  description?: string;
  batteryHealth?: number;
  imei?: string;
  locationCity?: string;
  locationState?: string;
  deliveryMethods?: DeliveryMethod[];
  deliveryFeeMode?: DeliveryFeeMode;
  /** Naira, used when deliveryFeeMode is "checkout". */
  deliveryFeeSameState?: number;
  deliveryFeeOtherState?: number;
  /**
   * Listing details (E6). A list or `specs` sent here replaces the whole
   * answer (send [] or {} to clear); `warrantyUntil: ""` clears the warranty.
   */
  origin?: ListingOrigin;
  faults?: string[];
  repairs?: string[];
  inTheBox?: string[];
  warrantyUntil?: string;
  specs?: Record<string, string>;
}

interface PaginatedDTO<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export const listingsApi = {
  /** The signed-in user's saved listings, newest saved first. */
  saved: () => apiFetch<BackendListingDTO[] | null>("/api/users/me/saved-listings", { cache: "no-store" }),

  /** Add a listing to the user's saved items (not their own, not a draft). */
  save: (listingId: string) =>
    apiFetch(`/api/listings/${encodeURIComponent(listingId)}/save`, { method: "POST" }),

  /** Remove a listing from the user's saved items. */
  unsave: (listingId: string) =>
    apiFetch(`/api/listings/${encodeURIComponent(listingId)}/save`, { method: "DELETE" }),

  /**
   * Live listings, newest first, filtered on the server across every listing.
   * `total` counts all matches, for paging. Prices are in naira.
   */
  list: async (params?: {
    category?: string;
    brand?: string;
    condition?: string;
    /** Where it's from: new_sealed, open_box, foreign_used or nigerian_used. */
    origin?: string;
    /** The state it ships from, e.g. "Lagos" or "FCT". */
    state?: string;
    /** Whole storage size, e.g. "256GB". */
    storage?: string;
    /** RAM in GB: listings with at least this much (1 to 128). */
    minRam?: number;
    search?: string;
    maxPrice?: number;
    verifiedOnly?: boolean;
    /** Only listings with the seller's inspection video. */
    withVideo?: boolean;
    /** What the seller declared: no faults, never repaired, under warranty, will meet in person. */
    noFaults?: boolean;
    noRepairs?: boolean;
    warranty?: boolean;
    meet?: boolean;
    /** Battery health of at least this percent (1 to 100). */
    minBattery?: number;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== "all") qs.set("category", params.category);
    if (params?.brand && params.brand !== "all") qs.set("brand", params.brand);
    if (params?.condition && params.condition !== "all") qs.set("condition", params.condition);
    if (params?.origin && params.origin !== "all") qs.set("origin", params.origin);
    if (params?.state && params.state !== "all") qs.set("state", params.state);
    if (params?.storage && params.storage !== "all") qs.set("storage", params.storage);
    if (params?.minRam && params.minRam > 0) qs.set("minRam", String(params.minRam));
    if (params?.search?.trim()) qs.set("search", params.search.trim());
    if (params?.maxPrice && params.maxPrice > 0) qs.set("maxPrice", String(params.maxPrice));
    if (params?.verifiedOnly) qs.set("verified", "true");
    if (params?.withVideo) qs.set("video", "true");
    for (const name of ["noFaults", "noRepairs", "warranty", "meet"] as const) if (params?.[name]) qs.set(name, "true");
    if (params?.minBattery && params.minBattery > 0) qs.set("minBattery", String(params.minBattery));
    if (params?.page) qs.set("page", String(params.page));
    if (params?.limit) qs.set("limit", String(params.limit));
    const query = qs.toString();
    const result = await apiFetch<PaginatedDTO<BackendListingDTO>>(
      `/api/listings${query ? `?${query}` : ""}`
    );
    // An empty marketplace is still a good answer: older servers send items: null for it.
    return { ...result, data: result.ok ? (result.data?.items ?? []) : null, total: result.data?.total ?? 0 };
  },

  /** The signed-in seller's own listings. */
  mine: () => apiFetch<BackendListingDTO[]>("/api/listings/my-listings"),

  getById: (id: string) => apiFetch<BackendListingDTO>(`/api/listings/${encodeURIComponent(id)}`),

  /**
   * Edit one of the seller's published listings. The device (brand, model,
   * IMEI) and photos can't change; new orders use the new price and delivery.
   */
  update: (id: string, input: ListingDraftInput) =>
    apiFetch<BackendListingDTO>(`/api/listings/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  /** Take a live listing off the marketplace; `relist` puts it back. */
  unpublish: (id: string) =>
    apiFetch<{ message: string }>(`/api/listings/${encodeURIComponent(id)}/unpublish`, {
      method: "POST",
      body: "{}",
    }),

  relist: (id: string) =>
    apiFetch<BackendListingDTO>(`/api/listings/${encodeURIComponent(id)}/relist`, {
      method: "POST",
      body: "{}",
    }),

  /** Delete a listing for good. Not allowed while a buyer has an open order on it, or once sold. */
  remove: (id: string) =>
    apiFetch<{ message: string }>(`/api/listings/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  /** The seller's draft, created on first use; it keeps its photos between visits. */
  getDraft: () => apiFetch<BackendListingDTO>("/api/listings/draft"),

  /** Throw away the seller's unfinished listing; the sell page then starts empty. */
  discardDraft: () => apiFetch<{ message: string }>("/api/listings/draft", { method: "DELETE" }),

  /** `keepalive` lets the save finish when the page is closing. */
  updateDraft: (input: ListingDraftInput, options: { keepalive?: boolean } = {}) =>
    apiFetch<BackendListingDTO>("/api/listings/draft", {
      method: "POST",
      body: JSON.stringify(input),
      keepalive: options.keepalive,
    }),

  /** Attach a photo uploaded with `uploadToPresignedUrl(..., { purpose: "listing_photo" })`. */
  addDraftPhoto: (mediaUrl: string) =>
    apiFetch<ListingMediaDTO>("/api/listings/draft/media", {
      method: "POST",
      body: JSON.stringify({ mediaUrl, mediaType: "photo" }),
    }),

  /**
   * Put an inspection video on the draft (replacing any earlier one). Upload it
   * first with `uploadToPresignedUrl(..., { purpose: "listing_video" })`.
   */
  setDraftVideo: (mediaUrl: string, durationSec: number) =>
    apiFetch<ListingMediaDTO>("/api/listings/draft/media", {
      method: "POST",
      body: JSON.stringify({ mediaUrl, mediaType: "video", durationSec }),
    }),

  /** Add or replace the inspection video on a published listing. */
  setVideo: (id: string, mediaUrl: string, durationSec: number) =>
    apiFetch<ListingMediaDTO>(`/api/listings/${encodeURIComponent(id)}/video`, {
      method: "POST",
      body: JSON.stringify({ mediaUrl, mediaType: "video", durationSec }),
    }),

  /** Take the inspection video off a published listing. */
  removeVideo: (id: string) =>
    apiFetch<{ message: string }>(`/api/listings/${encodeURIComponent(id)}/video`, {
      method: "DELETE",
    }),

  /**
   * Put the private IMEI or serial photo on the draft (replacing any earlier
   * one). Upload it first with `uploadToPresignedUrl(..., { purpose: "imei_photo" })`
   * and pass its key. Never shown on the public listing.
   */
  setDraftImeiPhoto: (key: string) =>
    apiFetch<{ hasImeiPhoto: boolean; imeiPhotoUrl?: string }>("/api/listings/draft/imei-photo", {
      method: "PUT",
      body: JSON.stringify({ key }),
    }),

  removeDraftImeiPhoto: () =>
    apiFetch<{ message: string }>("/api/listings/draft/imei-photo", { method: "DELETE" }),

  /** The seller's own listing: a link to its private IMEI photo (404 when it has none). */
  imeiPhoto: (id: string) =>
    apiFetch<ImeiPhotoLinkDTO>(`/api/listings/${encodeURIComponent(id)}/imei-photo`, { cache: "no-store" }),

  removeDraftMedia: (mediaId: string) =>
    apiFetch<{ message: string }>(`/api/listings/draft/media/${encodeURIComponent(mediaId)}`, {
      method: "DELETE",
    }),

  /** Put the draft's photos in this order (the first is the cover). The video stays last. */
  reorderDraftMedia: (mediaOrder: string[]) =>
    apiFetch<{ message: string }>("/api/listings/draft/media/reorder", {
      method: "PUT",
      body: JSON.stringify({ mediaOrder }),
    }),

  /** Publish the draft. Needs photos, brand, model, price, IMEI, city and an approved identity check. */
  publish: () =>
    apiFetch<BackendListingDTO>("/api/listings", {
      method: "POST",
      body: "{}",
    }),
};

// ============================================================================
// 4. ORDERS & ESCROW VAULT STATE MACHINE API
// ============================================================================
/** A listing's inspection video, as a mediator plays it. Public links, never storage keys. */
export interface ListingVideoDTO {
  url: string;
  /** The poster image and the smaller 720p copy, once the media service has made them. */
  posterUrl?: string;
  playbackUrl?: string;
  durationSec?: number;
}

/** The listing as it was when an order was made; never holds the full IMEI. */
export interface ListingSnapshotDTO {
  category?: string;
  brand: string;
  model: string;
  storage?: string;
  color?: string;
  condition: "mint" | "good" | "fair" | "salvage";
  batteryHealth?: number;
  price: number;
  currency?: string;
  description?: string;
  origin?: ListingOrigin;
  faults?: string[];
  repairs?: string[];
  inTheBox?: string[];
  warrantyUntil?: string;
  specs?: Record<string, string>;
  imeiLast4?: string;
  imeiVerified?: boolean;
  /** Photo URLs in display order. */
  photos?: string[];
  /** The inspection video(s); absent on orders made before videos were kept. */
  videos?: ListingVideoDTO[];
  /** When the snapshot was taken (the order was made). */
  takenAt: string;
}

export interface BackendOrderDTO {
  id: string;
  /** A mediator has the case, so the two sides can't message each other. Only on GET /api/orders/{id}. */
  chatPaused?: boolean;
  listing_id: string;
  listing_title?: string;
  buyer_id: string;
  seller_id: string;
  amount_kobo: number;
  escrow_fee_kobo: number;
  logistics_fee_kobo?: number;
  total_kobo: number;
  status: string;
  courier_name?: string;
  tracking_number?: string;
  delivery_otp?: string;
  shipping_address?: string;
  inspection_expires_at?: string;
  created_at?: string;
  // Fields as the Go API sends them (camelCase).
  listingId?: string;
  /** The listing as it was when the buyer ordered; absent on older orders. */
  listingSnapshot?: ListingSnapshotDTO;
  buyerId?: string;
  /** The buyer's first name: all the seller is shown of them. */
  buyerName?: string;
  escrowState?: string;
  fulfillmentMethod?: DeliveryMethod;
  itemPrice?: number;
  /** Delivery fee paid at checkout and held in escrow (0 when paid on collection). */
  deliveryFee?: number;
  deliveryFeeMode?: DeliveryFeeMode;
  deliveryState?: string;
  /** Park delivery details: shown only to the buyer and seller. */
  park?: ParkDeliveryDTO;
  /** Set when Scrowpoint books the courier (deliveryFeeMode "courier"). */
  courier?: OrderCourierDTO;
  platformFee?: number;
  gatewayFee?: number;
  totalAmount?: number;
  /** Paid to the seller when escrow ended. */
  sellerPayoutAmount?: number;
  /** In the seller's order list: what the order means for their money. */
  sellerMoney?: SellerMoneyDTO;
  /** In the order list, on disputed orders: the case as the viewer sees it (no photos or notes). */
  dispute?: DeviceCheckDTO["dispute"];
  /** Rewards fixed when the order was made: platformFee is after them. */
  feeBeforeDiscount?: number;
  feeDiscount?: number;
  feeDiscountKind?: FeeDiscountKind;
  feeCreditUsed?: number;
  currency?: string;
  trackingNumber?: string;
  trackingCarrier?: string;
  deliveredAt?: string;
  inspectionExpiresAt?: string;
  completedAt?: string;
  createdAt?: string;
  /**
   * Set when an unpaid order was cancelled ("buyer_cancelled" or
   * "payment_window_expired"), or when the seller cancelled a paid order
   * before sending it ("seller_cancelled": the order is refunded in full).
   */
  cancelledAt?: string;
  cancelReason?: "buyer_cancelled" | "payment_window_expired" | "seller_cancelled" | "mutual" | "ship_deadline_missed";
  /** When the payment reached escrow, and the seller's deadline to send it (paid + 3 days, or later after an extension). */
  paidAt?: string;
  shipBy?: string;
  /** The seller's one request for 2 more days to send it. */
  shipExtension?: ShipExtensionDTO;
  /** A cancel for a missed ship-by deadline: cancel_pending, and how it ended. */
  shipCancel?: ShipCancelDTO;
  /** Why the seller cancelled, and their own words for "other". */
  sellerCancelReason?: SellerCancelReason;
  sellerCancelNote?: string;
  /** The refund includes our escrow fee and the payment processing fee. */
  refundIncludesFee?: boolean;
  /** What the buyer is being refunded, e.g. a charge that arrived after cancelling. */
  buyerRefundAmount?: number;
  /** When the seller marked it shipped, with photos of it packed. */
  shippedAt?: string;
  packingPhotoKeys?: string[];
  /** Last 4 of the IMEI or serial the seller read off the device when packing. */
  shippedImeiLast4?: string;
  listing?: {
    faults?: string[];
    sellerId?: string;
    /** Last 4 of the IMEI or serial recorded at listing. */
    imeiLast4?: string;
    brand?: string;
    model?: string;
    storage?: string;
    color?: string;
    condition?: string;
    batteryHealth?: number;
    description?: string;
    media?: { mediaUrl: string; mediaType?: string; sortOrder?: number }[];
    seller?: { displayName?: string };
  };
}

/** The courier on an order booked through Scrowpoint, as the order carries it. */
export interface OrderCourierDTO {
  provider?: string;
  courierName: string;
  courierLogo?: string;
  amount: number;
  deliveryTime?: string;
  deliveryCity?: string;
  deliveryState?: string;
  /** "" before booking, then "booking", "booked", "failed", "cancelled" ... */
  bookingStatus?: string;
  bookedAt?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  status?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  returnedAt?: string;
  /** The courier's pickup failed or was called off: the seller may have to take it to the courier. */
  pickupFailedAt?: string;
}

/** An address for the courier: the seller's pickup address or the buyer's delivery address. */
/** Where the buyer sends a return, and the seller's note (for example a park they collect from). */
export interface ReturnAddressDTO {
  name: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  note?: string;
}

/** GET/PUT /api/disputes/{id}/return-address. */
export interface ReturnAddressViewDTO {
  /** Null until the seller gives it. */
  returnAddress: ReturnAddressDTO | null;
  /** When the seller must give it by. */
  returnAddressDueAt?: string;
  /** When the buyer must send the item by (set once the address is in). */
  returnDeadline?: string;
  /** The viewer is the seller and may still give or change it. */
  canChange: boolean;
  viewer: "buyer" | "seller" | "staff";
}

export interface CourierAddressDTO {
  name: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  postcode?: string;
}

/** One courier's live price for the buyer's address. */
export interface CourierRateDTO {
  rateId: string;
  courier: string;
  logo?: string;
  amount: number;
  currency: string;
  deliveryTime?: string;
  pickupTime?: string;
  expiresAt: string;
}

/** POST /api/listings/{id}/courier-quotes: prices kept on the server until expiresAt. */
export interface CourierQuoteDTO {
  quoteId: string;
  expiresAt: string;
  rates: CourierRateDTO[];
}

export interface CourierEventDTO {
  at: string;
  status: string;
  description?: string;
  location?: string;
}

/** What only staff see in GET /api/orders/{id}/courier: the booking, the costs and the open or last problem. */
export interface CourierStaffDetailDTO {
  shipmentId?: string;
  rateId?: string;
  courierCost: number;
  deliveryFee: number;
  bookingError?: string;
  alert?: string;
  alertAt?: string;
  /** The last problem marked dealt with, who did it, when, and their note. */
  resolvedAlert?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  resolvedNote?: string;
}

/** GET /api/orders/{id}/courier. The full address for the buyer and staff; the label for the seller and staff. */
export interface CourierOrderViewDTO {
  provider: string;
  courier: string;
  courierLogo?: string;
  deliveryTime?: string;
  bookingStatus: string;
  status?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  labelUrl?: string;
  deliveryCity?: string;
  deliveryState?: string;
  deliveryAddress?: CourierAddressDTO;
  bookedAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  returnedAt?: string;
  events: CourierEventDTO[];
  /** Staff only. */
  staff?: CourierStaffDetailDTO;
}

/** One row of GET /api/admin/couriers: a courier problem the system can't settle itself. Amounts in naira. */
export interface AdminCourierIssueDTO {
  orderId: string;
  escrowState: string;
  courier: string;
  shipmentId?: string;
  bookingStatus: string;
  /** The problem, as one sentence. */
  alert: string;
  alertAt?: string;
  deliveryFee: number;
  courierCost: number;
  trackingNumber?: string;
  trackingUrl?: string;
}

/** The admin's courier switch, as GET /api/admin/couriers and POST /api/admin/couriers/switch answer. */
export interface CourierSwitchDTO {
  /** New orders may use courier: the server has a provider and the switch is on. */
  enabled: boolean;
  /** The server has a courier provider and key. Without them it is off whatever the switch says. */
  configured: boolean;
  /** The admin's switch. On until someone turns it off. */
  switchOn: boolean;
  /** Who last used the switch, and when (ISO). Missing until it has been used. */
  changedBy?: string;
  changedAt?: string | null;
}

/** GET /api/admin/couriers. */
export interface AdminCourierIssuesDTO extends CourierSwitchDTO {
  items: AdminCourierIssueDTO[] | null;
}

/** Courier via Scrowpoint (D6). Everything answers 404 while it's switched off. */
export const couriersApi = {
  status: () => apiFetch<{ enabled: boolean; provider: string }>("/api/couriers/status", { cache: "no-store" }),
  pickupAddress: () =>
    apiFetch<{ enabled: boolean; address: CourierAddressDTO | null }>("/api/users/me/pickup-address", { cache: "no-store" }),
  savePickupAddress: (address: CourierAddressDTO) =>
    apiFetch<{ enabled: boolean; address: CourierAddressDTO }>("/api/users/me/pickup-address", {
      method: "PUT",
      body: JSON.stringify(address),
    }),
  quotes: (listingId: string, address: CourierAddressDTO) =>
    apiFetch<CourierQuoteDTO>(`/api/listings/${encodeURIComponent(listingId)}/courier-quotes`, {
      method: "POST",
      body: JSON.stringify(address),
    }),
  forOrder: (orderId: string, refresh = false) =>
    apiFetch<CourierOrderViewDTO>(`/api/orders/${encodeURIComponent(orderId)}/courier${refresh ? "?refresh=1" : ""}`, {
      cache: "no-store",
    }),
};

export interface ParkDeliveryDTO {
  departPark: string;
  arrivalPark: string;
  driverName: string;
  driverPhone: string;
}

/** A shipping-proof photo with a short-lived link to view it. */
export interface ProofPhotoDTO {
  key: string;
  /** Empty when storage couldn't be reached. */
  url?: string;
}

export type ReturnStage = "awaiting_return" | "shipped" | "accepted" | "rejected";

export interface ReturnCheckDTO {
  checkedAt: string;
  imeiFoundLast4: string;
  imeiMatches: boolean;
  conditionOk: boolean;
  notes?: string;
  /** The seller said a ruling's return never reached them. */
  notArrived?: boolean;
  subCaseId?: string;
}

/**
 * How a dispute ended. partial_refund: the buyer accepted the seller's offer
 * and kept the device.
 */
export type MediationOutcome = "refund_buyer" | "release_to_seller" | "split" | "partial_refund";

/**
 * Part of the item price back while the buyer keeps the device (D5). The
 * seller offers it (the buyer answers) or a mediator suggests it (both
 * answer). Declined or expired (48 hours): a mediator decides. Withdrawn: a
 * mediator ruled while it was open.
 */
export interface PartialRefundOfferDTO {
  amount: number;
  notes?: string;
  /** "seller" (also when missing) or "mediator". */
  from?: "seller" | "mediator";
  status: "pending" | "accepted" | "declined" | "expired" | "withdrawn";
  offeredAt: string;
  expiresAt: string;
  answeredAt?: string;
  buyerAcceptedAt?: string;
  sellerAcceptedAt?: string;
  /** "buyer" or "seller" when declined. */
  declinedBy?: string;
}

/** GET /api/orders/{id}/device-check */
export interface DeviceCheckDTO {
  orderId: string;
  viewerRole: "buyer" | "seller" | "staff";
  listingImeiLast4?: string;
  shippedImeiLast4?: string;
  shippedAt?: string;
  packingPhotos: ProofPhotoDTO[];
  returnPhotos: ProofPhotoDTO[];
  returnCheckPhotos: ProofPhotoDTO[];
  /** Photos sent with an appeal. */
  appealPhotos?: ProofPhotoDTO[];
  /** The waybill or courier receipt the seller showed to stop a late-shipping cancel. */
  waybillPhotos?: ProofPhotoDTO[];
  dispute?: {
    id: string;
    status: string;
    issueType: string;
    /** When the buyer's 24 hours to add evidence end. */
    evidenceDeadline?: string;
    sellerResponseDeadline?: string;
    sellerResponseNotes?: string;
    returnStage?: ReturnStage;
    returnDeadline?: string;
    returnCarrier?: string;
    returnTrackingNumber?: string;
    returnShippedAt?: string;
    returnCheck?: ReturnCheckDTO;
    mediationOutcome?: MediationOutcome;
    /** The seller's offer of part of the item price back (the buyer keeps the device). */
    offer?: PartialRefundOfferDTO;
    /** The item price; an offer must be less. */
    itemPrice?: number;
    /** The seller may answer with an offer (not for "never arrived" or counterfeit). */
    offerAllowed?: boolean;
    /** What the buyer wrote when opening the dispute. */
    buyerNotes?: string;
    /** Set when the seller let the 24 hours pass and a mediator took over. */
    sellerResponseMissedAt?: string;
    /** The mediator's reasons, once they've ruled. */
    mediatorNotes?: string;
    /** A partial refund ruling's amount back to the buyer. */
    rulingRefundAmount?: number;
    /** A full refund ruling includes our fee. */
    rulingRefundFee?: boolean;
    /**
     * When a case waiting on a mediator's decision is due (7 days after it opened; the date staff see).
     * Only for the buyer and seller, and only while the wait is on that decision.
     */
    rulingDueAt?: string;
    /** When a mediator's ruling moves the money unless appealed (set only for rulings). */
    rulingSettlesAt?: string;
    /** When the ruling's money moved. */
    rulingSettledAt?: string;
    /** A full refund ruled with no return needed, and why. */
    rulingNoReturnReason?: string;
    /** The return was asked for by a final refund ruling (not the seller accepting one). */
    rulingReturn?: boolean;
    /** A ruling's return: when the seller's silence counts as "arrived as sent" and the buyer is refunded. */
    returnCheckDueAt?: string;
    /** A ruling's return the buyer didn't send in time; the money went to the seller. */
    returnMissedAt?: string;
    /** When the seller must give the return address by. The buyer's 72 hours start once it's in. */
    returnAddressDueAt?: string;
    /** The seller has given the return address (read it with disputesApi.returnAddress). */
    hasReturnAddress?: boolean;
    /** The seller gave no return address in time; the buyer was refunded and keeps the item. */
    returnAddressMissedAt?: string;
    /** The case's appeal, if any. */
    appeal?: DisputeAppealDTO;
    /** The viewer may appeal the ruling now. */
    canAppeal?: boolean;
    /**
     * A mediator's request to the viewer (buyer or seller) that is still open for
     * answers. While it is, the viewer can add evidence though the 24 hours have ended.
     */
    evidenceRequest?: EvidenceRequestDTO;
    /** How many more photos and videos the viewer can add to this dispute. */
    evidenceLeft?: { photos: number; videos: number };
  };
  /** What the buyer and seller added to the dispute, oldest first. */
  evidence?: DisputeEvidenceItemDTO[];
}

/** An appeal of a mediator's ruling, as both sides see it. */
export interface DisputeAppealDTO {
  /** "buyer" or "seller": who appealed. */
  party: string;
  reason: string;
  /** pending; upheld (the ruling stands); overturned (a new ruling replaced it). */
  status: "pending" | "upheld" | "overturned";
  createdAt: string;
  decideBy?: string;
  decidedAt?: string;
  /** Staff's reasons for the decision. */
  notes?: string;
  newOutcome?: MediationOutcome;
  newRefundAmount?: number;
}

/** An appeal as staff see it, with the IDs to decide it. */
export interface AdminAppealDTO {
  id: string;
  disputeId: string;
  appellantId: string;
  party?: string;
  reason: string;
  status: "pending" | "upheld" | "overturned";
  decideBy?: string;
  decidedAt?: string;
  arbitratorId?: string;
  arbitratorVerdictNotes?: string;
  /** Decided by the same person who ruled, because no one else could. */
  selfDecided?: boolean;
  newOutcome?: MediationOutcome;
  newRefundAmount?: number;
  createdAt: string;
}

/**
 * The most evidence one side can have on a dispute, in total across everything they add.
 * Match core-backend services.MaxEvidencePhotos and MaxEvidenceVideos.
 */
export const EVIDENCE_MAX_PHOTOS = 12;
export const EVIDENCE_MAX_VIDEOS = 4;
/** What one side can add to answer one mediator request, apart from the totals above (services.MaxRequestPhotos, MaxRequestVideos). */
export const EVIDENCE_REQUEST_MAX_PHOTOS = 6;
export const EVIDENCE_REQUEST_MAX_VIDEOS = 2;
/** The mediator's wording for "ask for more"; match services.MinEvidenceRequestLength and MaxEvidenceRequestLength. */
export const EVIDENCE_REQUEST_MIN_LENGTH = 5;
export const EVIDENCE_REQUEST_MAX_LENGTH = 300;

/** A mediator asking one side for a named item, due in 24 hours. */
export interface EvidenceRequestDTO {
  id: string;
  party: "buyer" | "seller";
  request: string;
  createdAt: string;
  dueAt: string;
  fulfilledAt?: string;
  closedAt?: string;
  /** open: waiting; fulfilled: the asked side added something; lapsed: the deadline passed with nothing. */
  state: "open" | "fulfilled" | "lapsed";
}

/** A piece of dispute evidence, with a 5-minute link to it. */
export interface DisputeEvidenceItemDTO {
  party: "buyer" | "seller" | "";
  evidenceType: "photo" | "video" | "tracking";
  description?: string;
  createdAt: string;
  /** Empty when storage couldn't be reached. */
  url?: string;
}

/** Limits enforced by POST /api/orders/{id}/ship. */
export const SHIP_CARRIER_MAX_LENGTH = 60;
export const SHIP_TRACKING_MAX_LENGTH = 64;
export const SHIP_TRACKING_PATTERN = /^[A-Za-z0-9 _/.-]+$/;

export interface EscrowLedgerEntryDTO {
  id: string;
  order_id: string;
  entry_type: string;
  debit_account: string;
  credit_account: string;
  amount_kobo: number;
  reference: string;
  created_at: string;
}

export type FeeDiscountKind = "founding" | "referral";

/** What a buyer pays, in naira (GET /api/orders/{listingId or orderId}/quote). */
export interface EscrowQuoteDTO {
  itemPrice: number;
  /** Paid at checkout and held in escrow; 0 when paid on collection, in person, or the buyer's state isn't known yet. */
  deliveryFee: number;
  deliveryFeeMode?: DeliveryFeeMode;
  fulfillmentMethod?: DeliveryMethod;
  feeTierRate: number;
  /** The escrow fee after any discount and fee credit. */
  platformFee: number;
  gatewayFee: number;
  totalDue: number;
  currency: string;
  feeBeforeDiscount: number;
  discount?: number;
  discountKind?: FeeDiscountKind;
  creditUsed?: number;
}

/** Why a seller cancels a paid order before sending it. */
export type SellerCancelReason = "sold_elsewhere" | "damaged_or_faulty" | "cant_ship" | "other";

/** Why a seller asks for 2 more days to send a paid order. */
export type ShipExtensionReason = "holiday" | "courier_closed" | "waiting_on_stock" | "other";

/** The seller's one request for 2 more days. With no answer by answerBy it's granted. */
export interface ShipExtensionDTO {
  reason: ShipExtensionReason;
  note?: string;
  status: "pending" | "accepted" | "declined" | "auto_granted";
  requestedAt: string;
  answerBy: string;
  answeredAt?: string;
  oldShipBy: string;
  newShipBy: string;
}

/**
 * A cancel for a missed ship-by deadline. While the order is cancel_pending
 * the money stays held until objectBy, for the seller to show proof it was
 * sent before startedAt.
 */
export interface ShipCancelDTO {
  startedAt: string;
  /** It started on its own 2 days after the deadline. */
  automatic?: boolean;
  objectBy: string;
  outcome?: "refunded" | "seller_shipped" | "buyer_kept";
  endedAt?: string;
  objection?: { photoKeys: string[]; courierDate: string; carrier?: string; trackingNumber?: string; submittedAt: string };
  /** The buyer said the seller's proof isn't right and opened a dispute. */
  disputed?: boolean;
}

/** What POST /api/orders/{id}/seller-cancel answers. */
export interface SellerCancelResultDTO {
  order: BackendOrderDTO;
  activeStrikes: number;
  strikesToPause: number;
  listingsPaused: boolean;
  listingBackOnSale: boolean;
}

/** One strike: a paid order the seller cancelled. Staff can remove it with a note. */
export interface SellerStrikeDTO {
  id: string;
  sellerId: string;
  orderId: string;
  /** Why they cancelled, or "ship_deadline_missed" when the order wasn't sent in time. */
  reason: SellerCancelReason | "ship_deadline_missed";
  createdAt: string;
  removedAt?: string;
  /** Staff screens only. */
  removedByName?: string;
  removalNote?: string;
}

/** GET /api/seller/strikes, and the staff view of one seller. */
export interface SellerStrikesDTO {
  sellerId: string;
  strikes: SellerStrikeDTO[];
  /** Not removed, from the last windowDays. */
  activeStrikes: number;
  strikesToPause: number;
  windowDays: number;
  /** When the listings were paused; absent when they aren't. */
  listingsPausedAt?: string;
}

/** A cancel request on a paid order that hasn't been sent (either side can ask). */
export interface CancelRequestDTO {
  id: string;
  from: "buyer" | "seller";
  /** The viewer asked it. */
  mine: boolean;
  note?: string;
  status: "open" | "declined" | "withdrawn" | "expired" | "accepted" | "closed";
  createdAt: string;
  expiresAt: string;
}

/** What GET /api/orders/{id}/cancel-request answers. */
export interface CancelRequestStateDTO {
  request: CancelRequestDTO | null;
  canAsk: boolean;
}

export const ordersApi = {
  /** The price for this buyer of a listing (or of an existing order), with rewards. */
  quote: (
    listingOrOrderId: string,
    delivery?: { method?: DeliveryMethod; state?: string; courierQuote?: string; courierRate?: string }
  ) => {
    const params = new URLSearchParams();
    if (delivery?.method) params.set("delivery", delivery.method);
    if (delivery?.state) params.set("state", delivery.state);
    if (delivery?.courierQuote && delivery.courierRate) {
      params.set("courierQuote", delivery.courierQuote);
      params.set("courierRate", delivery.courierRate);
    }
    const qs = params.toString();
    return apiFetch<EscrowQuoteDTO>(
      `/api/orders/${encodeURIComponent(listingOrOrderId)}/quote${qs ? `?${qs}` : ""}`,
      { cache: "no-store" }
    );
  },

  create: (payload: {
    listingId: string;
    fulfillmentMethod: DeliveryMethod;
    /** The buyer's state, when the delivery fee depends on it. */
    deliveryState?: string;
    /** Courier via Scrowpoint: the quote and the courier the buyer picked. */
    courierQuoteId?: string;
    courierRateId?: string;
    /** The seller's own courier: where to send it. Its state prices the delivery. */
    deliveryAddress?: CourierAddressDTO;
  }) =>
    apiFetch<BackendOrderDTO>("/api/orders", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /**
   * The buyer's delivery address when the seller sends it with their own
   * courier, or when the one Scrowpoint books isn't coming: for the buyer, the seller
   * once it's paid (403 before), and admins. 404 otherwise, and from 14 days
   * after the order ended.
   */
  deliveryAddress: (id: string) =>
    apiFetch<{ deliveryAddress: CourierAddressDTO; viewer: "buyer" | "seller" | "staff" }>(
      `/api/orders/${encodeURIComponent(id)}/delivery-address`,
      { cache: "no-store" }
    ),

  /** GET /api/orders: one page of the user's orders, newest first. */
  list: (role?: "buyer" | "seller", limit = 50) =>
    apiFetch<{ items: BackendOrderDTO[] | null; total: number; page: number; limit: number }>(
      `/api/orders?${new URLSearchParams({ ...(role ? { role } : {}), limit: String(limit) })}`
    ),

  getById: (id: string) => apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}`),

  /**
   * Seller only: add courier and tracking to a paid order (funds_held →
   * in_transit), with at least one photo of the device packed (uploaded with
   * purpose "shipping_proof") and the last 4 of its IMEI or serial.
   */
  ship: (
    id: string,
    payload: {
      /** Courier name and tracking number: required for courier delivery, optional otherwise (a waybill number for a park). */
      carrier: string;
      trackingNumber: string;
      packingPhotoKeys: string[];
      imeiLast4: string;
      /** Required for park delivery. */
      park?: ParkDeliveryDTO;
    }
  ) =>
    apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}/ship`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Buyer only: the item has arrived (in_transit → inspection_period, starts the 48h). */
  markReceived: (id: string) =>
    apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}/received`, {
      method: "POST",
    }),

  /** Buyer only, during inspection: the item is fine, pay the seller now. */
  release: (id: string) =>
    apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}/release`, {
      method: "POST",
    }),

  /**
   * Buyer only: cancel an order that hasn't been paid; its listing goes back
   * on sale. 409 when Paystack says it was paid after all (the order is then
   * funded) or it has already ended; 502 when Paystack couldn't be asked.
   */
  cancel: (id: string) =>
    apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
    }),

  /**
   * Seller only, while the order is paid and not sent: cancel it. The buyer
   * gets everything back, our fee included, and the seller gets a strike
   * (3 in 90 days pauses their listings). note is required for "other"
   * (5 to 300 characters). 409 once it's sent, disputed or already ended.
   */
  /** Seller only, once, before shipBy: ask the buyer for 2 more days. note is required for "other". */
  requestShipExtension: (id: string, payload: { reason: ShipExtensionReason; note?: string }) =>
    apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}/ship-extension`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Buyer only: accept or decline the seller's request for 2 more days. */
  answerShipExtension: (id: string, accept: boolean) =>
    apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}/ship-extension/answer`, {
      method: "POST",
      body: JSON.stringify({ accept }),
    }),

  /** Buyer only, once shipBy has passed with nothing sent: cancel. The money stays held 24 hours (cancel_pending). */
  shipCancel: (id: string) =>
    apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}/ship-cancel`, { method: "POST" }),

  /** Seller only, within 24 hours of a late-shipping cancel: the waybill, dated before the cancel. */
  objectToShipCancel: (
    id: string,
    payload: { photoKeys: string[]; courierDate: string; carrier?: string; trackingNumber?: string }
  ) =>
    apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}/ship-cancel/object`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Buyer only, during cancel_pending: it arrived, keep the order (the 48-hour check starts). */
  keepShipCancelledOrder: (id: string) =>
    apiFetch<BackendOrderDTO>(`/api/orders/${encodeURIComponent(id)}/ship-cancel/keep`, { method: "POST" }),

  /** Buyer only, after the seller's proof was accepted: "This isn't right" opens a dispute. */
  disputeShipProof: (id: string, note?: string) =>
    apiFetch<{ id: string }>(`/api/orders/${encodeURIComponent(id)}/ship-cancel/dispute`, {
      method: "POST",
      body: JSON.stringify(note ? { note } : {}),
    }),

  sellerCancel: (id: string, payload: { reason: SellerCancelReason; note?: string }) =>
    apiFetch<SellerCancelResultDTO>(`/api/orders/${encodeURIComponent(id)}/seller-cancel`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** The signed-in seller's own strikes and whether their listings are paused. */
  myStrikes: () => apiFetch<SellerStrikesDTO>("/api/seller/strikes"),

  /** Buyer or seller: the order's latest cancel request, and whether you can ask now. */
  cancelRequest: (id: string) =>
    apiFetch<CancelRequestStateDTO>(`/api/orders/${encodeURIComponent(id)}/cancel-request`),

  /**
   * Ask the other side to cancel a paid order before it's sent. note is
   * optional (300 characters at most). 409 when one is already open or the
   * order has moved on.
   */
  askToCancel: (id: string, note?: string) =>
    apiFetch<CancelRequestStateDTO>(`/api/orders/${encodeURIComponent(id)}/cancel-request`, {
      method: "POST",
      body: JSON.stringify({ note: note ?? "" }),
    }),

  /** The other side agrees: a full refund including our fee, and no strike. */
  acceptCancel: (id: string) =>
    apiFetch<{ order: BackendOrderDTO; listingBackOnSale: boolean }>(`/api/orders/${encodeURIComponent(id)}/cancel-request/accept`, {
      method: "POST",
    }),

  declineCancel: (id: string) =>
    apiFetch<{ status: string }>(`/api/orders/${encodeURIComponent(id)}/cancel-request/decline`, { method: "POST" }),

  /** The asker takes their request back. */
  withdrawCancel: (id: string) =>
    apiFetch<{ status: string }>(`/api/orders/${encodeURIComponent(id)}/cancel-request/withdraw`, { method: "POST" }),

  /** Buyer, seller or mediator: the IMEI checks, packing photos and the return. */
  deviceCheck: (id: string) =>
    apiFetch<DeviceCheckDTO>(`/api/orders/${encodeURIComponent(id)}/device-check`),

  /**
   * The listing's private IMEI or serial photo: for the seller, the buyer
   * once paid (403 before), admins and the order's mediators. 404 when the
   * listing has none.
   */
  imeiPhoto: (id: string) =>
    apiFetch<ImeiPhotoLinkDTO>(`/api/orders/${encodeURIComponent(id)}/imei-photo`, { cache: "no-store" }),

  getEscrowStatus: (orderId: string) =>
    apiFetch<{ order_id: string; status: string; locked_kobo: number; ledger_balanced: boolean }>(
      `/api/escrow/${encodeURIComponent(orderId)}/status`
    ),

  getEscrowLedger: (orderId: string) =>
    apiFetch<EscrowLedgerEntryDTO[]>(`/api/escrow/${encodeURIComponent(orderId)}/ledger`),
};

// ============================================================================
// 5. PAYMENTS, PAYSTACK & SELLER WALLET API
// ============================================================================
/** Seller earnings, in naira, as returned by /api/seller/earnings-summary. */
export interface SellerEarningsSummaryDTO {
  availableBalance: number;
  /** Escrow money on its way to the seller: not money in an undecided dispute or ruled back to the buyer. */
  pendingBalance: number;
  /** Money held while a dispute is undecided; it may or may not reach the seller. */
  inDisputeBalance?: number;
  totalPaidOut: number;
  currency: string;
  /** Courier costs (after at-fault refunds) still to be taken from the next payouts. */
  pendingCourierCharges?: { orderId: string; currency: string; owed: number; amount: number; createdAt: string }[];
}

/**
 * What an order means for the seller's money, from the escrow state and the
 * dispute and its ruling (sent in the seller's order list).
 */
export interface SellerMoneyDTO {
  stage:
    | "awaiting_payment"
    | "held"
    | "cancel_pending"
    | "in_dispute"
    | "returning"
    | "refund_ruled"
    | "split_ruled"
    | "release_ruled"
    | "paid"
    | "split"
    | "refunded"
    | "cancelled";
  /** What the seller gets or got, in naira; 0 when nothing is owed or promised. */
  amount: number;
  /** Held while a dispute is undecided. */
  atStake?: number;
  /** Set while the seller can still appeal the ruling. */
  appealUntil?: string;
}

export const paymentsApi = {
  initializePaystack: (payload: { order_id: string }) =>
    apiFetch<{
      authorization_url: string;
      access_code: string;
      reference: string;
    }>("/api/payments/paystack/initialize", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Asks Paystack whether the order was paid, and funds escrow if it was.
   *  409 means Paystack hasn't confirmed a payment yet. */
  verifyPaystack: (payload: { order_id: string }) =>
    apiFetch<{ orderId: string; status: string }>("/api/payments/paystack/verify", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resolveBankAccount: (payload: { bank_code: string; account_number: string }) =>
    apiFetch<{
      account_number: string;
      account_name: string;
      bank_code: string;
      bank_name: string;
      verified: boolean;
    }>("/api/payments/paystack/resolve-account", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getEarningsSummary: () => apiFetch<SellerEarningsSummaryDTO>("/api/seller/earnings-summary"),

  /** The seller's payouts, newest first. One per order; sent automatically when the order is released. */
  listPayouts: () => apiFetch<PayoutDTO[]>("/api/payouts"),

  /**
   * One page of the seller's payouts, newest first. Pass the previous page's
   * nextCursor to continue; new payouts never shift later pages. needsAction
   * (held or failed, whatever the filter) comes with the first page only.
   */
  listPayoutsPage: (params: { limit?: number; cursor?: string; status?: PayoutStatusFilter; q?: string } = {}) => {
    const query = new URLSearchParams({ limit: String(params.limit ?? 20) });
    if (params.cursor) query.set("cursor", params.cursor);
    if (params.status && params.status !== "all") query.set("status", params.status);
    if (params.q?.trim()) query.set("q", params.q.trim());
    return apiFetch<PayoutPageDTO>(`/api/payouts?${query.toString()}`);
  },

  /**
   * The payout statement for a period (YYYY-MM-DD, inclusive) as a file.
   * Resolves to the file and its name, or an error in plain words.
   */
  downloadStatement: async (params: {
    from: string;
    to: string;
    format: "pdf" | "csv";
  }): Promise<{ ok: true; blob: Blob; filename: string } | { ok: false; error: string }> => {
    const query = new URLSearchParams({ from: params.from, to: params.to, format: params.format });
    try {
      const res = await fetch(`/api/payouts/statement?${query.toString()}`, {
        headers: { ...CLIENT_HEADERS },
        credentials: "same-origin",
      });
      if (!res.ok) {
        let message = "";
        if ((res.headers.get("content-type") || "").includes("application/json")) {
          const body = await res.json().catch(() => null);
          message = body?.error || body?.message || "";
        }
        return { ok: false, error: friendlyApiError(message || `HTTP ${res.status}`, res.status) };
      }
      const disposition = res.headers.get("content-disposition") || "";
      const filename =
        /filename="([^"]+)"/.exec(disposition)?.[1] ??
        `scrowpoint-statement-${params.from}_to_${params.to}.${params.format}`;
      return { ok: true, blob: await res.blob(), filename };
    } catch (err) {
      return { ok: false, error: friendlyApiError(err instanceof Error ? err.message : "Network unreachable", 0) };
    }
  },

  /** Emails the statement (a PDF and a CSV) to `email`. At most 5 a day. */
  emailStatement: (payload: { from: string; to: string; email: string }) =>
    apiFetch<{ message: string; sentTo: string }>("/api/payouts/statement/email", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Buyer only: the refund for one of their orders (404 when there is none). */
  getOrderRefund: (orderId: string) =>
    apiFetch<RefundDTO>(`/api/orders/${encodeURIComponent(orderId)}/refund`),
};

/** all | paid (completed) | waiting (held or failed) | sending (pending or processing) */
export type PayoutStatusFilter = "all" | "paid" | "waiting" | "sending";

/** One month (Lagos time) of the payouts that match the filter, across all pages. */
export interface PayoutMonthDTO {
  /** "2026-12" */
  month: string;
  /** Completed payouts only. */
  paidAmount: number;
  count: number;
}

/** GET /api/payouts?limit=…: one page of payout history. */
export interface PayoutPageDTO {
  payouts: PayoutDTO[];
  nextCursor?: string;
  /** Every held or failed payout, whatever the filter. First page only (empty after). */
  needsAction: PayoutDTO[];
  /** Totals for the months on this page. */
  months: PayoutMonthDTO[];
}

/** pending | processing | completed | failed | held */
export type MoneyStatus = "pending" | "processing" | "completed" | "failed" | "held";

/** A payout of one order's money to the seller's bank account, in naira. */
export interface PayoutDTO {
  id: string;
  sellerId: string;
  orderId?: string;
  amount: number;
  currency: string;
  status: MoneyStatus;
  reference: string;
  /** e.g. "GTBank •••• 4821" */
  account?: string;
  /** Why it's held or failed, in words the seller can act on. */
  failureReason?: string;
  attempts: number;
  paidAt?: string;
  createdAt: string;
  updatedAt: string;
  /** "return_cost": paying a buyer back the return delivery cost a seller owed. */
  kind?: "" | "return_cost";
  returnCostId?: string;
  /** Before a return cost was taken out of it. */
  gross?: number;
  deductions?: { returnCostId: string; amount: number; courierRechargeId?: string; orderId?: string }[];
}

/**
 * claimed → owed (approved, being taken from the seller's next payouts) →
 * collected (being sent to the buyer) → repaid; or declined, or waived.
 */
export type ReturnCostStatus = "claimed" | "owed" | "collected" | "repaid" | "declined" | "waived";

/** What the buyer paid to send a device back when the seller was at fault. */
export interface ReturnCostDTO {
  id: string;
  disputeId: string;
  orderId: string;
  buyerId: string;
  sellerId: string;
  currency: string;
  claimedAmount: number;
  /** Buyer and staff only. */
  receiptKeys?: string[];
  buyerNote?: string;
  status: ReturnCostStatus;
  /** Approved amount. */
  amount: number;
  /** Taken from the seller's payouts so far. */
  collected: number;
  decisionNotes?: string;
  decidedAt?: string;
  collectedAt?: string;
  repaidAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** A courier cost charged to a seller after an at-fault refund, on the admin Payouts page. */
export interface AdminCourierChargeDTO {
  id: string;
  disputeId: string;
  orderId: string;
  sellerId: string;
  sellerName: string;
  sellerEmail?: string;
  gadget?: string;
  currency: string;
  status: "owed" | "collected";
  /** What Scrowpoint paid the courier; the whole charge. */
  amount: number;
  /** Taken from the seller's payouts so far. */
  collected?: number;
  collectedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** A return cost on the admin Payouts page. */
export interface AdminReturnCostDTO extends ReturnCostDTO {
  buyerName: string;
  buyerEmail?: string;
  sellerName: string;
  sellerEmail?: string;
  gadget?: string;
  decidedByName?: string;
  /** The dispute ended with the buyer refunded, so it can be approved. */
  sellerAtFault: boolean;
  disputeOutcome?: string;
  /** The transfer to the buyer, once collected. */
  repayStatus?: MoneyStatus;
  repayReason?: string;
  receipts: ProofPhotoDTO[];
}

/** One row of the admin payout queue: a payout to a seller or a refund to a buyer. */
export interface MoneyQueueItemDTO {
  /** return_cost: paying a buyer back the return delivery cost. */
  kind: "payout" | "refund" | "return_cost";
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  status: MoneyStatus;
  reference?: string;
  /** Where a payout goes, e.g. "GTBank •••• 4821". */
  account?: string;
  /** Why it's held or failed. */
  failureReason?: string;
  attempts: number;
  /** Refunds only: the buyer's fees are given back too. */
  includesFee?: boolean;
  /** Payouts with a return cost taken out: the amount before, and what was taken. */
  gross?: number;
  deducted?: number;
  /** The seller (payouts) or buyer (refunds and return costs). */
  personName: string;
  personEmail?: string;
  gadget?: string;
  retriedByName?: string;
  retriedAt?: string;
  /** When it was paid or refunded. */
  doneAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** GET /api/admin/payouts. */
export interface MoneyQueueDTO {
  /** Failed and held first, then pending and processing, then the 50 most recent completed. */
  items: MoneyQueueItemDTO[];
  counts: { needsAttention: number; inFlight: number; completed: number };
}

/** A refund of a buyer's payment back to their card or bank, in naira. */
export interface RefundDTO {
  id: string;
  orderId: string;
  buyerId: string;
  amount: number;
  currency: string;
  includesFee: boolean;
  status: MoneyStatus;
  transactionReference?: string;
  failureReason?: string;
  attempts: number;
  processedAt?: string;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// 6. DISPUTES & ARBITRATION EVIDENCE API
// ============================================================================
export interface BackendDisputeDTO {
  id: string;
  orderId: string;
  issueType: string;
  status: string;
  mediatorNotes?: string;
  /** Staff member (mediator or admin) the case is assigned to. */
  assignedAdminId?: string;
  /** Staff member who issued the verdict. */
  verdictIssuedBy?: string;
  mediationOutcome?: MediationOutcome;
  /** When the seller must give the return address by. */
  returnAddressDueAt?: string;
  evidence?: Array<{
    id: string;
    disputeId: string;
    submittedBy: string;
    evidenceType: "photo" | "video" | "tracking";
    mediaUrl: string;
    description?: string;
    createdAt: string;
  }>;
  buyerNotes?: string;
  createdAt?: string;
  /** Staff dispute list only: what the queue row shows. */
  summary?: DisputeQueueSummaryDTO;
}

/** One row of the staff dispute queue (GET /api/admin/disputes). */
export interface DisputeQueueSummaryDTO {
  gadget: string;
  buyerName: string;
  sellerName: string;
  currency: string;
  /** What the buyer paid, held until the case is decided. */
  amountHeld: number;
  /** The reported issue in words ("Doesn't turn on"). */
  issue: string;
  /** Where the case is, in words ("Waiting for the seller"). */
  stage: string;
  waitingOn?: "buyer" | "seller" | "staff";
  /** Deadline of the current stage, if it has one. */
  dueAt?: string;
  assigneeName?: string;
  /** Why the case needs a senior mediator (see SENIOR_FLAG_LABELS). */
  flags?: SeniorFlag[];
  /** Flagged, a ruling to approve, or an appeal for a senior. */
  needsSenior?: boolean;
  /** Since when nobody holds a case that is waiting on staff (ISO). Absent once someone has it. */
  unassignedSince?: string;
}

/** Why a case needs a senior mediator. */
export type SeniorFlag = "escalated" | "counterfeit" | "imei_mismatch" | "repeat_party" | "overdue";

export const SENIOR_FLAG_LABELS: Record<SeniorFlag, string> = {
  escalated: "Escalated",
  counterfeit: "Possible fake or stolen device",
  imei_mismatch: "Returned IMEI doesn't match",
  repeat_party: "Repeat buyer or seller",
  overdue: "Overdue",
};

/** Why a mediator escalated a case. */
export type EscalationReason = "complex" | "fraud" | "legal" | "other";

export const ESCALATION_REASON_LABELS: Record<EscalationReason, string> = {
  complex: "Too complex for me",
  fraud: "Suspected fraud",
  legal: "Police or a lawyer is involved",
  other: "Something else",
};

/** A mediator's ruling above their limit, waiting for a senior mediator. */
export interface ProposedRulingDTO {
  outcome: MediationOutcome;
  refundAmount?: number;
  refundFee?: boolean;
  /** A full refund with no return needed: why. */
  noReturnReason?: string;
  /** Set when the courier cost isn't charged to the seller. */
  courierWaiveReason?: string;
  notes: string;
  by: string;
  at: string;
}

/** The staff-only side of a case. */
export interface DisputeStaffStateDTO {
  escalatedAt?: string;
  escalatedBy?: string;
  escalationReason?: EscalationReason;
  escalationNote?: string;
  proposedRuling?: ProposedRulingDTO;
  sentBackNote?: string;
  sentBackAt?: string;
  sentBackBy?: string;
  rulingApprovedBy?: string;
  rulingApprovedAt?: string;
  rulingByRole?: StaffRole;
  /** Who gave the seller more time for the return address, and why. */
  returnAddressExtendedBy?: string;
  returnAddressExtensionReason?: string;
  /** Staff only: since when nobody holds the case (ISO), and when staff were last alerted about it. */
  unassignedSince?: string;
  unassignedAlertedAt?: string;
}

export const disputesApi = {
  create: (payload: {
    orderId: string;
    issueType: string;
    notes: string;
  }) =>
    apiFetch<BackendDisputeDTO>("/api/disputes", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getById: (id: string) => apiFetch<BackendDisputeDTO>(`/api/disputes/${encodeURIComponent(id)}`),

  addEvidence: (
    id: string,
    payload: { mediaUrl: string; evidenceType: "photo" | "video" | "tracking"; description?: string }
  ) =>
    apiFetch<NonNullable<BackendDisputeDTO["evidence"]>[number]>(
      `/api/disputes/${encodeURIComponent(id)}/evidence`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  finalizeEvidence: (id: string) =>
    apiFetch<BackendDisputeDTO>(`/api/disputes/${encodeURIComponent(id)}/submit`, {
      method: "POST",
    }),

  /**
   * Seller only: accept a return ("accept_fault") or contest the claim.
   * Contesting needs a reason (10+ characters). photoKeys and
   * trackingPhotoKeys (proof of delivery) are the seller's own photos,
   * uploaded with purpose "shipping_proof"; videoKeys (at most 2) their own
   * videos, uploaded with purpose "dispute_evidence".
   */
  respond: (
    id: string,
    payload: {
      decision: "accept_fault" | "contest";
      notes: string;
      photoKeys?: string[];
      videoKeys?: string[];
      trackingPhotoKeys?: string[];
    }
  ) =>
    apiFetch<BackendDisputeDTO>(`/api/disputes/${encodeURIComponent(id)}/respond`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Buyer or seller: the return delivery cost claim on this dispute, if any. */
  returnCost: (id: string) =>
    apiFetch<{ returnCost: ReturnCostDTO | null; receipts?: ProofPhotoDTO[] }>(
      `/api/disputes/${encodeURIComponent(id)}/return-cost`,
      { cache: "no-store" }
    ),

  /** Seller only, instead of accepting a return or contesting: part of the item price back if the buyer keeps it. */
  offer: (id: string, payload: { amount: number; notes?: string }) =>
    apiFetch<BackendDisputeDTO>(`/api/disputes/${encodeURIComponent(id)}/offer`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Accept or decline an offer: the buyer answers the seller's; either side answers a mediator's suggestion. A decline goes to a mediator. */
  answerOffer: (id: string, accept: boolean) =>
    apiFetch<BackendDisputeDTO>(`/api/disputes/${encodeURIComponent(id)}/offer-answer`, {
      method: "POST",
      body: JSON.stringify({ accept }),
    }),

  /** Buyer or seller: appeal a mediator's ruling within 24 hours, once per case. */
  appeal: (id: string, payload: { reason: string; photoKeys?: string[] }) =>
    apiFetch<AdminAppealDTO>(`/api/disputes/${encodeURIComponent(id)}/appeal`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Buyer only: what it cost to send the device back, with a receipt photo. */
  claimReturnCost: (id: string, payload: { amount: number; receiptKeys: string[]; note?: string }) =>
    apiFetch<{ returnCost: ReturnCostDTO }>(`/api/disputes/${encodeURIComponent(id)}/return-cost`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /**
   * Where the buyer sends the item back: for the buyer once the return has
   * started, the seller, and staff on the case. `returnAddress` is null
   * until the seller gives it. Never cached.
   */
  returnAddress: (id: string) =>
    apiFetch<ReturnAddressViewDTO>(`/api/disputes/${encodeURIComponent(id)}/return-address`, { cache: "no-store" }),

  /** Seller only: give or correct the return address while the item hasn't been sent. */
  setReturnAddress: (id: string, payload: ReturnAddressDTO) =>
    apiFetch<ReturnAddressViewDTO>(`/api/disputes/${encodeURIComponent(id)}/return-address`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  /** Buyer only: the item is on its way back, with a photo of it packed. */
  returnShipped: (
    id: string,
    payload: { carrier: string; trackingNumber: string; photoKeys: string[] }
  ) =>
    apiFetch<BackendDisputeDTO>(`/api/disputes/${encodeURIComponent(id)}/return-shipped`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /**
   * Seller only: what came back. The IMEI or serial is checked against the
   * listing; a match in good condition refunds the buyer, anything else
   * needs notes and photos and goes to a mediator.
   */
  checkReturn: (
    id: string,
    payload:
      | { imei: string; conditionOk: boolean; notes?: string; photoKeys?: string[] }
      // A ruling's return only: the parcel never arrived; a mediator decides.
      | { notArrived: true; notes?: string }
  ) =>
    apiFetch<BackendDisputeDTO>(`/api/disputes/${encodeURIComponent(id)}/check-return`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

// ============================================================================
// 7. ADMIN COMMAND CENTER API
// ============================================================================
/** One staff queue: how many items and a stamp that changes with it. */
export interface QueueStateDTO {
  count: number;
  stamp: string;
}

/** GET /api/admin/queue-state. `version` changes whenever any queue does. */
export interface AdminQueueStateDTO {
  version: string;
  queues: Partial<Record<string, QueueStateDTO>>;
}

/** GET /api/admin/summary: the platform at a glance (amounts in naira). */
export interface AdminSummaryDTO {
  openDisputesCount: number;
  pendingKycCount: number;
  activeReportsCount: number;
  /** What buyers paid on orders still in progress (paid, shipped, being checked, disputed). */
  totalEscrowHeld: number;
  activeOrdersCount: number;
  suspendedUsersCount: number;
  /** Our fee on completed orders. */
  platformFeeEarned: number;
  currency: string;
}

export type AdminMetricsRange = "today" | "30d" | "90d";

/** One Africa/Lagos day of GET /api/admin/metrics. */
export interface AdminMetricsDayDTO {
  /** "2026-12-10" */
  date: string;
  salesValue: number;
  orders: number;
  newUsers: number;
  newBuyers: number;
  newSellers: number;
  disputesOpened: number;
}

export interface AdminMetricsTotalsDTO {
  /** Order totals (what buyers paid) for orders paid in the period. */
  salesValue: number;
  orders: number;
  /** Our fee on orders completed in the period. */
  feesEarned: number;
  newUsers: number;
  newBuyers: number;
  newSellers: number;
  disputesOpened: number;
  /** A fraction. Left out when no order was paid. */
  disputeRate?: number;
  /** A fraction: first ID checks Smile ID approved with no staff review. Left out when none finished. */
  identityPassRate?: number;
  identityChecksFinished: number;
}

export interface AdminMetricsQueueDTO {
  count: number;
  oldestWaitingSince?: string;
  /** Disputes: cases whose current step is past its deadline. */
  pastDeadline?: number;
  /** Payouts: the total of the failed and held items. */
  amountHeld?: number;
  /** Support: open tickets nobody has taken. */
  unassigned?: number;
}

/** GET /api/admin/metrics: the numbers behind the staff overview (amounts in naira, days in Lagos time). */
export interface AdminMetricsDTO {
  range: AdminMetricsRange;
  timezone: string;
  currency: string;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  /** One entry per day, oldest first: 30 or 90 days, or the last 14 for "today". */
  series: AdminMetricsDayDTO[];
  totals: AdminMetricsTotalsDTO;
  /** The same stretch one period earlier. */
  previous: AdminMetricsTotalsDTO;
  stages: {
    awaitingShipment: number;
    shipped: number;
    buyerChecking: number;
    inDispute: number;
    completedInRange: number;
  };
  queues: Record<"disputes" | "identity" | "payouts" | "support" | "reports", AdminMetricsQueueDTO>;
  topCategories: { category: string; salesValue: number; orders: number }[];
  generatedAt: string;
}

/** What happened to an email: sent or not by us, then what Resend reported. */
export type EmailResult = "sent" | "preview" | "failed" | "suppressed" | "delivered" | "bounced" | "complained";

export interface EmailEventDTO {
  at: string;
  category: string;
  template: string;
  result: EmailResult;
  /** Masked: a***@example.com. */
  to: string;
  error?: string;
}

/** An address we stopped emailing. */
export interface EmailSuppressionDTO {
  email: string;
  reason: "bounced" | "complained";
  detail?: string;
  category?: string;
  template?: string;
  at: string;
}

/** GET /api/admin/email-stats. */
export interface EmailStatsDTO {
  days: number;
  totals: Partial<Record<EmailResult, number>>;
  byCategory: Record<string, Partial<Record<EmailResult, number>>>;
  byTemplate: Record<string, Partial<Record<EmailResult, number>>>;
  daily: { day: string; category: string; template: string; result: EmailResult; count: number }[];
  recent: EmailEventDTO[];
  suppressed: EmailSuppressionDTO[];
}

/** One thing a staff member did with money or access. */
export interface AuditEntryDTO {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetType?: string;
  targetId?: string;
  /** The fields they sent (amounts, reasons, outcomes), without secrets. */
  details?: Record<string, unknown>;
  ipAddress?: string;
}

export interface AuditQuery {
  actor?: string;
  action?: string;
  target?: string;
  /** YYYY-MM-DD */
  from?: string;
  /** YYYY-MM-DD, inclusive */
  to?: string;
  before?: string;
  limit?: number;
}

export interface AdminDisputeEvidenceDTO {
  id: string;
  disputeId: string;
  submittedBy: string;
  /** Which side sent it: "buyer", "seller", or "" for staff. */
  party?: "buyer" | "seller" | "";
  evidenceType: "photo" | "video" | "tracking";
  mediaUrl: string;
  /** A 5-minute link to the file; missing when it can't be opened. */
  downloadUrl?: string;
  /** The file couldn't be opened (not in our storage, or storage is down); the rest of the case still loads. */
  unavailable?: boolean;
  unavailableReason?: string;
  /** A video's poster and smaller 720p copy (5-minute links), once processed. */
  posterUrl?: string;
  playbackUrl?: string;
  durationSec?: number;
  description?: string;
  createdAt: string;
}

export interface AdminDisputeEvidenceResponseDTO {
  disputeId: string;
  orderId: string;
  issueType: string;
  evidence: AdminDisputeEvidenceDTO[];
  sellerResponseNotes?: string;
  /** The buyer's complaint until a ruling, then the mediator's reason for it. */
  mediatorNotes?: string;
  /** What the buyer wrote when opening the dispute (disputes opened since this was added). */
  buyerNotes?: string;
  /** IMEI or serial at listing, packing and return, with photos. */
  deviceCheck?: DeviceCheckDTO;
  /** The trade behind the dispute. Missing only if the order can't be found. */
  case?: AdminDisputeCaseDTO;
}

/** One message in an order's trade chat, as the API stores it. */
export interface OrderChatMessageDTO {
  id: string;
  senderId?: string;
  /** "buyer", "seller" or "admin"; milestones come from the system. */
  sender: string;
  senderName: string;
  text: string;
  /** A 5-minute link to the chat photo, made from attachmentKey. */
  attachmentUrl?: string;
  /** The photo in private storage (uploaded with purpose "chat_photo"). */
  attachmentKey?: string;
  attachmentCaption?: string;
  /** Contact details were hidden from this message. */
  sanitized: boolean;
  sanitizedReason?: string;
  isMilestone: boolean;
  milestoneTitle?: string;
  milestoneDescription?: string;
  createdAt: string;
}

export interface DisputeTimelineItemDTO {
  timestamp: string;
  actor: string;
  action: string;
  description: string;
}

/** What a mediator sees about the trade behind a dispute. */
export interface AdminDisputeCaseDTO {
  status: "open" | "evidence_collection" | "seller_review" | "admin_mediation" | "resolved" | "appealed";
  mediationOutcome?: MediationOutcome;
  assignedAdminId?: string;
  openedAt: string;
  evidenceDeadline?: string;
  sellerResponseDeadline?: string;
  returnDeadline?: string;
  returnStage?: string;
  /** The return was asked for by a final refund ruling. */
  rulingReturn?: boolean;
  returnShippedAt?: string;
  /** A ruling's return: when the seller's silence counts as "arrived as sent". */
  returnCheckDueAt?: string;
  /** A ruling's return the buyer didn't send in time. */
  returnMissedAt?: string;
  /** When the seller must give the return address by. */
  returnAddressDueAt?: string;
  /** The seller has given the return address. */
  hasReturnAddress?: boolean;
  /** The seller gave no return address in time; the buyer was refunded and keeps the item. */
  returnAddressMissedAt?: string;
  /** When staff gave the seller more time for the return address (once). */
  returnAddressExtendedAt?: string;
  /** The seller said a ruling's return never reached them. */
  returnNotArrived?: boolean;
  /** A full refund ruled with no return needed, and why. */
  rulingNoReturnReason?: string;
  /** A courier Scrowpoint booked had collected the item: what a full refund charges the seller, unless waived. */
  courierCost?: { amount: number; currency: string; waived?: boolean; waiveReason?: string };
  /** When a case waiting on a mediator's decision becomes overdue (7 days after it opened). */
  rulingDueAt?: string;
  /** The latest partial refund offer or suggestion. */
  offer?: PartialRefundOfferDTO;
  /** The ruling: a partial refund's amount, our fee back on a full refund, and when the money moves. */
  rulingRefundAmount?: number;
  rulingRefundFee?: boolean;
  rulingSettlesAt?: string;
  rulingSettledAt?: string;
  /** Why moving the ruling's money failed; it's retried automatically. */
  rulingSettleError?: string;
  mediatorNotes?: string;
  /** Who ruled; a mediator can't decide the appeal of their own ruling. */
  verdictIssuedBy?: string;
  appeal?: AdminAppealDTO;
  /** Escalation, a proposed ruling and who approved the ruling. */
  staff?: DisputeStaffStateDTO;
  /** Why the case needs a senior mediator. */
  flags?: SeniorFlag[];
  /** An appeal of this case goes to a senior mediator. */
  appealNeedsSenior?: boolean;
  /** The viewer may decide the appeal: false if they made or approved the ruling (unless no one else could). */
  canDecideAppeal?: boolean;
  /** The viewer's ruling limit (item price); 0 means none. A ruling above it waits for a senior. */
  viewerRulingLimit?: number;
  /** The listing behind the order, to show what the seller declared. */
  listingId?: string;
  /** The listing as it was when the buyer ordered; absent on older orders. */
  listingSnapshot?: ListingSnapshotDTO;
  /** The listing's inspection video(s): the snapshot's, or the live listing's on older orders. */
  listingVideos?: ListingVideoDTO[];
  /** What mediators asked each side for, oldest first. */
  evidenceRequests?: EvidenceRequestDTO[];
  /** "Apple iPhone 13 Pro 256GB". */
  gadget: string;
  escrowState: string;
  currency: string;
  itemPrice: number;
  /** Delivery fee paid at checkout, held with the item. */
  deliveryFee: number;
  /** Escrow and payment processing fees the buyer paid. */
  fees: number;
  totalAmount: number;
  /** The buyer's first name. */
  buyerName: string;
  /** The seller's store name, or first name. */
  sellerName: string;
  timeline: DisputeTimelineItemDTO[];
  chat: OrderChatMessageDTO[];
}

/** Staff roles. Admins are bootstrapped; the others are invited. */
export type StaffRole = "admin" | "mediator" | "senior_mediator" | "support";
/** Roles an admin can invite someone to. */
export type InvitableStaffRole = "mediator" | "senior_mediator" | "support";

/** The highest item price a mediator rules on without a senior, unless an admin sets another. */
export const DEFAULT_RULING_LIMIT = 500000;

export interface StaffMemberDTO {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  isActive: boolean;
  createdAt: string;
  /** Mediators only: their ruling limit. */
  rulingLimit?: number;
}

export interface PendingStaffInvitationDTO {
  email: string;
  role: InvitableStaffRole;
  invitedBy: string;
  expiresAt: string;
  rulingLimit?: number;
}

/** One waitlist sign-up, as admins see it (GET /api/admin/waitlist). */
export interface WaitlistEntryDTO {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: string;
  city: string;
  favoriteGadgets: string[] | null;
  monthlyVolume: string;
  referralCode: string;
  referredBy?: string;
  referralCount: number;
  queuePosition: number;
  priorityUnlocked: boolean;
  /** When an admin sent the founding-group invite. */
  invitedAt?: string;
  /** When the person created their account from the invite. */
  claimedAt?: string;
  createdAt: string;
}

export interface PendingKYCReviewDTO {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  idType: string;
  /** "manual_review_required", or "pending" while Smile ID's result is awaited. */
  status: string;
  submittedAt: string;
  phone?: string;
  location?: string;
  accountCreatedAt?: string;
  /** Name already verified on the account. */
  legalName?: string;
  /** Recovered account: the ID must match legalName. */
  recoveryCheck?: boolean;
  /** "smile_id" or "manual_upload". */
  source: string;
  /** Why it needs a person: Smile ID's result, or why it was held. */
  reason?: string;
  smileJobId?: string;
  verifiedName?: string;
  dateOfBirth?: string;
  idNumberLast4?: string;
  /** 5-minute links to the uploaded photos (manual checks). */
  documentUrl?: string;
  selfieUrl?: string;
  previousAttempts: number;
  previousRejections: number;
}

/** A customer account in the admin user list. */
export interface AdminUserSummaryDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: "buyer" | "seller" | string;
  storeName?: string;
  legalName?: string;
  kycStatus: string;
  isSuspended: boolean;
  suspendedAt?: string;
  suspensionReason?: string;
  emailVerified: boolean;
  createdAt: string;
}

/** A suspension or reinstatement, with the admin and reason. */
export interface AccountActionDTO {
  id: string;
  kind: "suspended" | "reinstated";
  reason: string;
  adminId: string;
  adminName?: string;
  createdAt: string;
}

/** One customer account for the admin user page. */
export interface AdminUserDetailDTO extends AdminUserSummaryDTO {
  twoFactorEnabled: boolean;
  foundingMember: boolean;
  activity: {
    ordersAsBuyer: number;
    ordersAsSeller: number;
    openOrders: number;
    liveListings: number;
    openDisputes: number;
    openReports: number;
  };
  history: AccountActionDTO[];
}

export type ReportCategory = "stolen" | "counterfeit" | "misleading" | "off_platform" | "abusive" | "other";
export type ReportOutcome = "dismissed" | "listing_removed" | "user_suspended" | "resolved" | "review_hidden";
export type ReportAction = "dismiss" | "remove_listing" | "suspend_user" | "resolve" | "hide_review";
export type ReportTargetType = "listing" | "user" | "review";

/** What the reporter picks, in their words. */
export const REPORT_CATEGORIES: { value: ReportCategory; label: string; hint: string }[] = [
  { value: "stolen", label: "Might be stolen", hint: "Blacklisted IMEI, locked to someone else, or no proof of ownership" },
  { value: "counterfeit", label: "Fake or not original", hint: "A copy, or refurbished sold as new" },
  { value: "misleading", label: "Doesn't match the description", hint: "Photos, specs or condition aren't true" },
  { value: "off_platform", label: "Asked to pay outside Scrowpoint", hint: "Bank transfer, cash or chat off the app" },
  { value: "abusive", label: "Abusive or threatening", hint: "Harassment, threats or hate" },
  { value: "other", label: "Something else", hint: "" },
];

/** A user report as an admin sees it in the queue. */
export interface AdminReportDTO {
  id: string;
  reportedBy: string;
  targetType: ReportTargetType;
  targetId: string;
  targetUserId?: string;
  category?: ReportCategory;
  reason: string;
  status: "open" | "reviewed" | "dismissed";
  outcome?: ReportOutcome;
  reviewedBy?: string;
  reviewedAt?: string;
  resolutionNotes?: string;
  createdAt: string;
  reporterName: string;
  reporterEmail: string;
  targetName: string;
  targetUserName: string;
  targetUserEmail: string;
  targetUserSuspended: boolean;
  listingStatus?: string;
  listingTakenDown?: boolean;
  listingPrice?: number;
  openReportsOnUser: number;
  reviewedByName?: string;
  /** A reported review as written (comment and answer even once hidden). */
  review?: {
    id: string;
    rating: number;
    comment?: string;
    item?: string;
    reply?: string;
    hiddenAt?: string;
    hiddenReason?: string;
    createdAt: string;
  };
  /** Who the reported review is about. */
  reviewSellerName?: string;
}

export interface ReportCountsDTO {
  open: number;
  reviewed: number;
  dismissed: number;
}

/** Signed in: report a listing or an account to the Scrowpoint team. */
export const reportsApi = {
  create: (input: { targetType: ReportTargetType; targetId: string; category: ReportCategory; reason: string }) =>
    apiFetch<{ id: string; status: string }>("/api/reports", {
      method: "POST",
      body: JSON.stringify(input),
    }),
};

export const adminApi = {
  getSummary: () => apiFetch<AdminSummaryDTO>("/api/admin/summary", { cache: "no-store" }),

  /** Admin only: sales, orders, new people and the staff queues for a period. */
  getMetrics: (range: AdminMetricsRange = "30d") =>
    apiFetch<AdminMetricsDTO>(`/api/admin/metrics?range=${range}`, { cache: "no-store" }),

  /** Admin only: emails sent, delivered, bounced and complained about, and blocked addresses. */
  getEmailStats: (days = 30) =>
    apiFetch<EmailStatsDTO>(`/api/admin/email-stats?days=${encodeURIComponent(String(days))}`, { cache: "no-store" }),

  /** Admin only: let a blocked address get emails again. */
  unblockEmail: (email: string) =>
    apiFetch<{ unblocked: boolean }>("/api/admin/email-suppressions/remove", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  /** Admin only: the staff audit log, newest first. */
  listAudit: (query: AuditQuery = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") params.set(key, String(value));
    }
    const qs = params.toString();
    return apiFetch<{ entries: AuditEntryDTO[]; nextBefore?: string }>(`/api/admin/audit${qs ? `?${qs}` : ""}`, {
      cache: "no-store",
    });
  },

  /**
   * Cheap "did any queue change?" check. Pass the last version: when nothing
   * changed the server answers 304 with no body (status 304, ok false).
   */
  queueState: (version?: string) =>
    apiFetch<AdminQueueStateDTO>("/api/admin/queue-state", {
      cache: "no-store",
      headers: version ? { "If-None-Match": `"${version}"` } : undefined,
    }),

  /**
   * Admins see every case; mediators only the cases assigned to them.
   * `status: "active"` leaves out resolved cases, except ruled ones still in
   * their appeal window; `status: "appeal_window"` returns only those. At most 100 per page.
   */
  listDisputes: (opts: { status?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.status) q.set("status", opts.status);
    if (opts.limit) q.set("limit", String(opts.limit));
    const qs = q.toString();
    return apiFetch<{ items: BackendDisputeDTO[]; total: number; page: number; limit: number }>(
      `/api/admin/disputes${qs ? `?${qs}` : ""}`,
      { cache: "no-store" }
    );
  },

  /** Admins and senior mediators. Omit assigneeId to take the case yourself. */
  assignDispute: (disputeId: string, assigneeId?: string) =>
    apiFetch<BackendDisputeDTO>(
      `/api/admin/disputes/${encodeURIComponent(disputeId)}/assign`,
      {
        method: "POST",
        body: JSON.stringify(assigneeId ? { assigneeId } : {}),
      }
    ),

  /** Admins, senior mediators and mediators: take an unassigned case. 409 if someone got there first. */
  claimDispute: (disputeId: string) =>
    apiFetch<BackendDisputeDTO>(`/api/admin/disputes/${encodeURIComponent(disputeId)}/claim`, { method: "POST" }),

  /** Admin only: change a mediator, senior mediator or support member's role. Their open cases may go back to the queue. */
  setStaffRole: (staffId: string, role: InvitableStaffRole) =>
    apiFetch<{ staff: StaffMemberDTO; oldRole: StaffRole; newRole: StaffRole; casesReturned: number }>(
      `/api/admin/staff/${encodeURIComponent(staffId)}/role`,
      { method: "POST", body: JSON.stringify({ role }) }
    ),

  /** Admin only: staff accounts (admins, mediators, support agents) and pending invitations. */
  listStaff: () =>
    apiFetch<{ staff: StaffMemberDTO[]; pendingInvitations: PendingStaffInvitationDTO[] }>(
      "/api/admin/staff"
    ),

  /** Admin only. Deactivating signs the person out everywhere and returns their open cases to the queue. */
  setStaffActive: (staffId: string, active: boolean) =>
    apiFetch<{ staff: StaffMemberDTO; casesUnassigned: number }>(
      `/api/admin/staff/${encodeURIComponent(staffId)}/${active ? "reactivate" : "deactivate"}`,
      { method: "POST" }
    ),

  /** Admin only: cancel an unaccepted staff invitation. */
  revokeMediatorInvitation: (email: string) =>
    apiFetch<{ revoked: boolean }>("/api/admin/staff/invitations/revoke", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  /** Admins and senior mediators: everyone a case can be assigned to. */
  listAssignableStaff: () => apiFetch<{ staff: StaffMemberDTO[] }>("/api/admin/mediators", { cache: "no-store" }),

  /** Admin only: a mediator's ruling limit (0 restores the default). */
  setRulingLimit: (staffId: string, rulingLimit: number) =>
    apiFetch<{ staff: StaffMemberDTO }>(`/api/admin/staff/${encodeURIComponent(staffId)}/ruling-limit`, {
      method: "POST",
      body: JSON.stringify({ rulingLimit }),
    }),

  /** A mediator hands a case (or its appeal) to a senior mediator. */
  escalateDispute: (disputeId: string, payload: { reason: EscalationReason; note?: string }) =>
    apiFetch<BackendDisputeDTO>(`/api/admin/disputes/${encodeURIComponent(disputeId)}/escalate`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Staff on the case: give the seller more time to give the return address, once, with a reason. */
  extendReturnAddress: (disputeId: string, payload: { hours: number; reason: string }) =>
    apiFetch<BackendDisputeDTO>(`/api/admin/disputes/${encodeURIComponent(disputeId)}/extend-return-address`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Senior mediators and admins: approve a proposed ruling, or send it back with a note. */
  reviewRuling: (disputeId: string, payload: { approve: boolean; note?: string }) =>
    apiFetch<BackendDisputeDTO>(`/api/admin/disputes/${encodeURIComponent(disputeId)}/review-ruling`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Admin only: invite staff. The link is emailed and also returned. */
  createMediatorInvitation: (payload: { email: string; role?: InvitableStaffRole; rulingLimit?: number }) =>
    apiFetch<{
      token: string;
      email: string;
      role: InvitableStaffRole;
      expiresAt: string;
      rulingLimit?: number;
      /** The link was emailed. */
      emailed?: boolean;
      /** Why it wasn't. */
      emailError?: string;
    }>(
      "/api/admin/staff/invitations",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  getDisputeEvidence: (disputeId: string) =>
    apiFetch<AdminDisputeEvidenceResponseDTO>(
      `/api/admin/disputes/${encodeURIComponent(disputeId)}/evidence`
    ),

  /** Admins can rule on any case; mediators only on cases assigned to them. A case can only be ruled on once. */
  /** Mediator: suggest a partial refund both sides can accept (the buyer keeps the device). */
  /** Decide an appeal: uphold the ruling, or replace it with a new one. Final; the money then moves. */
  decideAppeal: (
    appealId: string,
    payload: {
      uphold: boolean;
      notes: string;
      ruling?: {
        outcome: "refund_buyer" | "release_to_seller" | "split";
        refundAmount?: number;
        refundFee?: boolean;
        noReturn?: boolean;
        noReturnReason?: string;
        /** Full refund only: don't charge the seller the courier cost, with a 10 to 300 character reason. */
        waiveCourierCost?: boolean;
        courierWaiveReason?: string;
      };
    }
  ) =>
    apiFetch<AdminAppealDTO>(`/api/admin/appeals/${encodeURIComponent(appealId)}/decide`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  suggestOffer: (disputeId: string, payload: { amount: number; notes?: string }) =>
    apiFetch<BackendDisputeDTO>(`/api/admin/disputes/${encodeURIComponent(disputeId)}/suggest-offer`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Ask the buyer or seller for one named item, due in 24 hours. */
  askForMore: (disputeId: string, payload: { party: "buyer" | "seller"; request: string }) =>
    apiFetch<EvidenceRequestDTO>(`/api/admin/disputes/${encodeURIComponent(disputeId)}/ask-for-more`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resolveDispute: (
    disputeId: string,
    payload: {
      outcome: "refund_buyer" | "release_to_seller" | "split";
      notes: string;
      /** Refund the buyer our fee as well as the item price (refund_buyer only). */
      refundFee?: boolean;
      /** Partial refund ("split"): how much of the item price the buyer gets back. */
      refundAmount?: number;
      /** Full refund with no return needed (refund_buyer only), with a 5 to 300 character reason. */
      noReturn?: boolean;
      noReturnReason?: string;
      /** Full refund only: don't charge the seller the courier cost, with a 10 to 300 character reason. */
      waiveCourierCost?: boolean;
      courierWaiveReason?: string;
    }
  ) =>
    apiFetch<BackendDisputeDTO>(
      `/api/admin/disputes/${encodeURIComponent(disputeId)}/verdict`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  /** Admin only: every waitlist sign-up, oldest first. */
  listWaitlist: () => apiFetch<{ entries: WaitlistEntryDTO[]; total: number }>("/api/admin/waitlist"),

  /** Admin only: invite the next `count` people by place, or the chosen ids, to the founding group. */
  inviteWaitlist: (payload: { count: number } | { ids: string[] }) =>
    apiFetch<{ invited: number; entries: WaitlistEntryDTO[] }>("/api/admin/waitlist/invite", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Admin only: identity submissions waiting for a manual decision, oldest first. */
  listPendingKYC: () => apiFetch<PendingKYCReviewDTO[]>("/api/admin/kyc/pending"),

  /**
   * Admin only. Rejecting needs a reason (shown to the person); approving can
   * record the legal name printed on the ID.
   */
  reviewKYC: (kycId: string, payload: { approve: boolean; reason?: string; legalName?: string }) =>
    apiFetch<{ id: string; status: string }>(
      `/api/admin/kyc/${encodeURIComponent(kycId)}/review`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  /** Admin only: payouts and refunds, those needing attention first. */
  listMoney: () => apiFetch<MoneyQueueDTO>("/api/admin/payouts", { cache: "no-store" }),

  /** Admin or mediator: return delivery costs, those to decide first. */
  listReturnCosts: () =>
    apiFetch<{ items: AdminReturnCostDTO[]; counts: { toDecide: number; owed: number; owedAmount: number }; courierCharges?: AdminCourierChargeDTO[] }>(
      "/api/admin/return-costs",
      { cache: "no-store" }
    ),

  /** Admin or mediator: approve (with an amount up to the claim) or decline. */
  decideReturnCost: (id: string, payload: { approve: boolean; amount?: number; notes: string }) =>
    apiFetch<ReturnCostDTO>(`/api/admin/return-costs/${encodeURIComponent(id)}/decide`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** Admin only: close an approved cost nothing has been taken for yet. */
  waiveReturnCost: (id: string, notes: string) =>
    apiFetch<ReturnCostDTO>(`/api/admin/return-costs/${encodeURIComponent(id)}/waive`, {
      method: "POST",
      body: JSON.stringify({ notes }),
    }),

  /** Admin only: send a failed payout or refund again. */
  retryMoney: (kind: "payouts" | "refunds", id: string) =>
    apiFetch<PayoutDTO | RefundDTO>(
      `/api/admin/${kind}/${encodeURIComponent(id)}/retry`,
      { method: "POST" }
    ),

  /**
   * Admin only: courier problems staff must deal with, newest first. Answers
   * 404 while courier delivery isn't set up; `items` may be null.
   */
  listCouriers: () => apiFetch<AdminCourierIssuesDTO>("/api/admin/couriers", { cache: "no-store" }),

  /**
   * Admin only: turn courier delivery through Scrowpoint on or off for new
   * orders. Orders already booked keep tracking. 409 when the server has no
   * courier provider; support agents get 403.
   */
  setCourierSwitch: (on: boolean) =>
    apiFetch<CourierSwitchDTO>("/api/admin/couriers/switch", { method: "POST", body: JSON.stringify({ on }) }),

  /**
   * Admin only: mark an order's courier problem as dealt with, with an
   * optional note for the record (at most 500 characters, else 400). 404 if
   * it has none open. The body is sent only when there is a note.
   */
  resolveCourier: (orderId: string, note?: string) => {
    const trimmed = note?.trim();
    return apiFetch<{ resolved: boolean }>(`/api/admin/couriers/${encodeURIComponent(orderId)}/resolve`, {
      method: "POST",
      ...(trimmed ? { body: JSON.stringify({ note: trimmed }) } : {}),
    });
  },

  /** Admin only: customer accounts (no staff), newest first. */
  listUsers: (params: { q?: string; status?: "active" | "suspended"; role?: "buyer" | "seller"; page?: number; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set("q", params.q.trim());
    if (params.status) qs.set("status", params.status);
    if (params.role) qs.set("role", params.role);
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    const query = qs.toString();
    return apiFetch<{ items: AdminUserSummaryDTO[]; total: number; page: number; limit: number }>(
      `/api/admin/users${query ? `?${query}` : ""}`
    );
  },

  /** Admin only: one customer account with its activity and suspension history. */
  getUser: (userId: string) =>
    apiFetch<AdminUserDetailDTO>(`/api/admin/users/${encodeURIComponent(userId)}`),

  /**
   * Admin only. Signs them out, blocks sign-in, buying and selling, and hides
   * their listings. The reason (10+ characters) is emailed to the user.
   */
  suspendUser: (userId: string, reason: string) =>
    apiFetch<AdminUserDetailDTO>(`/api/admin/users/${encodeURIComponent(userId)}/suspend`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  /** Admin and senior mediator: a seller's strikes, with who removed each one. */
  userStrikes: (userId: string) => apiFetch<SellerStrikesDTO>(`/api/admin/users/${encodeURIComponent(userId)}/strikes`),

  /**
   * Admin and senior mediator: remove one strike, with a note of 5 to 300
   * characters. Under 3 active strikes, the seller's listings are live again.
   */
  removeStrike: (userId: string, strikeId: string, note: string) =>
    apiFetch<SellerStrikesDTO>(`/api/admin/users/${encodeURIComponent(userId)}/strikes/remove`, {
      method: "POST",
      body: JSON.stringify({ strikeId, note }),
    }),

  /** Admin only: lifts a suspension; the user is emailed. */
  reinstateUser: (userId: string, reason: string) =>
    apiFetch<AdminUserDetailDTO>(`/api/admin/users/${encodeURIComponent(userId)}/reinstate`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  /** Admin only: user reports. Open ones come oldest first. */
  listReports: (params: { status?: "open" | "reviewed" | "dismissed"; page?: number; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set("status", params.status);
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    const query = qs.toString();
    return apiFetch<{ items: AdminReportDTO[]; total: number; page: number; limit: number; counts: ReportCountsDTO }>(
      `/api/admin/reports${query ? `?${query}` : ""}`
    );
  },

  /**
   * Admin only: act on a report. Notes (10+ characters) are kept with it; for a
   * take-down or suspension they're emailed to the seller as the reason. The
   * reporter is told it was reviewed, never what was done.
   */
  resolveReport: (reportId: string, action: ReportAction, notes: string) =>
    apiFetch<{ report: AdminReportDTO; alsoResolved: number }>(
      `/api/admin/reports/${encodeURIComponent(reportId)}/resolve`,
      { method: "POST", body: JSON.stringify({ action, notes }) }
    ),
};


// ============================================================================
// ACCOUNT SECURITY: two-factor sign-in, inactivity lock, email change
// ============================================================================
export const securityApi = {
  /**
   * Needs the current password. Signs out every other device and emails the
   * account. New password: 8+ characters (12+ for staff), at most 72.
   */
  changePassword: (oldPassword: string, newPassword: string) =>
    apiFetch<{ message: string }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ oldPassword, newPassword }),
    }),
  beginTwoFactorSetup: () =>
    apiFetch<{ secret: string; otpauthUrl: string }>("/api/auth/2fa/setup", { method: "POST" }),
  enableTwoFactor: (code: string) =>
    apiFetch<{ recoveryCodes: string[] }>("/api/auth/2fa/enable", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  disableTwoFactor: (code: string) =>
    apiFetch<{ message: string }>("/api/auth/2fa/disable", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  /**
   * Emails a 6-digit code for setting a password without the current one
   * (Google and Facebook sign-ups, or a forgotten password).
   */
  setPasswordCode: () =>
    apiFetch<{ message: string; codePreview?: string }>("/api/auth/set-password/code", { method: "POST" }),
  /** Sets the password with the emailed code. Other devices are signed out. */
  setPassword: (code: string, newPassword: string) =>
    apiFetch<{ message: string }>("/api/auth/set-password", {
      method: "POST",
      body: JSON.stringify({ code, newPassword }),
    }),
  /** The account's signed-in devices, most recently active first. */
  sessions: () => apiFetch<SignedInSessionDTO[]>("/api/auth/sessions"),
  /** Signs one other device out. This device signs out with logout instead. */
  endSession: (id: string) =>
    apiFetch<{ message: string }>(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /** Signs every other device out. */
  endOtherSessions: () =>
    apiFetch<{ signedOut: number }>("/api/auth/sessions/revoke-others", { method: "POST" }),
  /** Whether Google is linked (as a masked email) and which proofs linking asks for. */
  googleLinkStatus: () =>
    apiFetch<{
      linked: boolean;
      /** Masked, like a...@gmail.com. May be empty for older links. */
      email?: string;
      needsPassword: boolean;
      needsTwoFactor: boolean;
      canUnlink: boolean;
    }>("/api/auth/link/google"),
  /**
   * Lets the Google account behind this ID token sign in to the account. Needs
   * the password (and the two-step code if it's on); the Google account must
   * have the same email as this one. The account is emailed.
   */
  linkGoogle: (credential: string, proof: { password?: string; twoFactorCode?: string } = {}) =>
    apiFetch<{ message: string }>("/api/auth/link/google", {
      method: "POST",
      body: JSON.stringify({ credential, ...proof }),
    }),
  /** Removes the linked Google account. Same confirmation as linking. */
  unlinkGoogle: (proof: { password?: string; twoFactorCode?: string }) =>
    apiFetch<{ message: string }>("/api/auth/unlink/google", {
      method: "POST",
      body: JSON.stringify(proof),
    }),
  setSessionIdleLock: (sessionIdleLock: boolean) =>
    apiFetch<AuthUserDTO>("/api/auth/security", {
      method: "POST",
      body: JSON.stringify({ sessionIdleLock }),
    }),
  requestEmailChange: (newEmail: string) =>
    apiFetch<{
      message: string;
      twoFactorRequired: boolean;
      currentCodePreview?: string;
      newCodePreview?: string;
    }>("/api/auth/email/change", { method: "POST", body: JSON.stringify({ newEmail }) }),
  confirmEmailChange: (payload: { currentCode: string; newCode: string; twoFactorCode?: string }) =>
    apiFetch<AuthUserDTO>("/api/auth/email/change/confirm", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  /** What stops this account being deleted right now. */
  deletionCheck: () =>
    apiFetch<AccountDeletionCheckDTO>("/api/users/me/deletion", { cache: "no-store" }),
  /** Emails a code that confirms deleting the account. */
  requestDeletion: () =>
    apiFetch<{ message: string; twoFactorRequired: boolean; codePreview?: string }>("/api/users/me/deletion", {
      method: "POST",
    }),
  /** Deletes the account and signs it out everywhere. */
  confirmDeletion: (payload: { code: string; twoFactorCode?: string }) =>
    apiFetch<{ message: string }>("/api/users/me/deletion/confirm", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export interface AccountDeletionCheckDTO {
  canDelete: boolean;
  blockers: string[];
  twoFactorRequired: boolean;
  liveListings: number;
}

// ============================================================================
// PAYOUT BANK ACCOUNTS (server-verified against the legal name)
// ============================================================================
export interface PayoutAccountDTO {
  id: string;
  type: string;
  maskedDetails: string;
  bankName?: string;
  bankCode?: string;
  accountNumberLast4?: string;
  accountName?: string;
  /** matched | review | approved | rejected */
  nameMatchStatus?: string;
  nameMatchNote?: string;
  resolvedBy?: string;
  /** personal (in the seller's own name) or business (their verified business). */
  accountType?: PayoutAccountType;
  isDefault: boolean;
  /**
   * When the account became trusted: paid before, confirmed with an emailed
   * code, or the seller's first bank account. Trusted accounts are never held.
   */
  trustedAt?: string;
  /** Payouts to this untrusted account start at this time (in the past: the hold has ended). */
  payoutHoldUntil?: string;
  createdAt: string;
}

export type PayoutAccountType = "personal" | "business";

/** A bank a seller can be paid into, from GET /api/banks (Paystack's Nigerian list). */
export interface BankDTO {
  code: string;
  name: string;
  slug?: string;
}

/** CAC business types: business name, limited company, incorporated trustees. */
export type BusinessType = "bn" | "co" | "it";

/** A seller's CAC-registered business, checked so payouts can go to its account. */
export interface BusinessVerificationDTO {
  id: string;
  userId: string;
  businessType: BusinessType;
  registrationNumber: string;
  /** CAC's registered name when checked automatically, otherwise as entered. */
  businessName: string;
  /** verified | review | rejected */
  status: "verified" | "review" | "rejected";
  /** smile_id | admin | test */
  source?: string;
  people?: string[];
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export const payoutAccountsApi = {
  /** Every bank Paystack can pay into, sorted by name. Signed in. */
  banks: () => apiFetch<{ banks: BankDTO[] }>("/api/banks"),
  list: () => apiFetch<PayoutAccountDTO[]>("/api/users/me/payment-methods"),
  add: (payload: { accountNumber: string; bankCode: string; isDefault?: boolean; accountType?: PayoutAccountType }) =>
    apiFetch<PayoutAccountDTO>("/api/users/me/payout-accounts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  /** Make an account the default for payouts. Only accounts whose name is matched or approved. */
  setDefault: (id: string) =>
    apiFetch<{ message: string }>(`/api/users/me/payment-methods/${encodeURIComponent(id)}/default`, {
      method: "PUT",
    }),
  /** Remove an account. If it was the default, the newest confirmed account becomes the default. */
  remove: (id: string) =>
    apiFetch<{ message: string }>(`/api/users/me/payment-methods/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  /** Email a code that confirms a held account, so payouts to it start now. */
  sendConfirmCode: (id: string) =>
    apiFetch<{ message: string; codePreview?: string }>(
      `/api/users/me/payment-methods/${encodeURIComponent(id)}/confirm-code`,
      { method: "POST" }
    ),
  /** Confirm a held account with the emailed code; it's trusted and its hold ends. */
  confirm: (id: string, code: string) =>
    apiFetch<PayoutAccountDTO>(`/api/users/me/payment-methods/${encodeURIComponent(id)}/confirm`, {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  /** Preview the bank's account name and whether it matches the seller (or their business). */
  resolve: (payload: { accountNumber: string; bankCode: string; accountType?: PayoutAccountType }) =>
    apiFetch<{ accountName: string; kycNameMatch: boolean; businessNameMatch: boolean }>(
      "/api/payments/paystack/resolve-account",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  business: () => apiFetch<{ business: BusinessVerificationDTO | null }>("/api/users/me/business"),
  verifyBusiness: (payload: { businessType: BusinessType; registrationNumber: string; businessName: string }) =>
    apiFetch<{ business: BusinessVerificationDTO }>("/api/users/me/business", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

// ============================================================================
// ADMIN: identity lookup, re-verification, payout account review
// ============================================================================
export interface AdminIdentityLookupDTO {
  user: AuthUserDTO & { legalNameVerifiedAt?: string; createdAt?: string };
  kycHistory: {
    id: string;
    providerRef: string;
    status: string;
    rejectionReason?: string;
    metadata?: string;
    createdAt: string;
  }[];
  payoutAccounts: PayoutAccountDTO[];
}

export interface PayoutAccountReviewDTO {
  account: PayoutAccountDTO & { userId: string };
  userEmail: string;
  legalName: string;
  business?: BusinessVerificationDTO;
}

export interface BusinessReviewDTO {
  business: BusinessVerificationDTO;
  userEmail: string;
  legalName: string;
}

// ============================================================================
// ACCOUNT RECOVERY: lost authenticator app and recovery codes. Runs on the
// short-lived token from the sign-in code step (the password is already proven).
// ============================================================================
export interface AccountRecoveryDTO {
  id: string;
  status: "awaiting_email" | "in_review" | "approved" | "rejected" | "cancelled";
  reason: string;
  emailVerifiedAt?: string;
  requestIp?: string;
  userAgent?: string;
  createdAt: string;
  reviewNote?: string;
  reviewedAt?: string;
}

export interface AccountRecoveryReviewDTO {
  request: AccountRecoveryDTO;
  user: AuthUserDTO & { createdAt?: string; legalNameVerifiedAt?: string };
  previousAttempts: number;
}

const withMfaToken = (mfaToken: string) => ({ Authorization: `Bearer ${mfaToken}` });

export const recoveryApi = {
  status: (mfaToken: string) =>
    apiFetch<{ request: AccountRecoveryDTO | null }>("/api/auth/recovery", { headers: withMfaToken(mfaToken) }),
  start: (mfaToken: string, reason: string) =>
    apiFetch<{ request: AccountRecoveryDTO; email: string; codePreview?: string }>("/api/auth/recovery/start", {
      method: "POST",
      headers: withMfaToken(mfaToken),
      body: JSON.stringify({ reason }),
    }),
  verify: (mfaToken: string, code: string) =>
    apiFetch<{ request: AccountRecoveryDTO }>("/api/auth/recovery/verify", {
      method: "POST",
      headers: withMfaToken(mfaToken),
      body: JSON.stringify({ code }),
    }),
};

export const adminIdentityApi = {
  lookup: (email: string) =>
    apiFetch<AdminIdentityLookupDTO>(`/api/admin/identity/lookup?email=${encodeURIComponent(email)}`),
  requestReverification: (userId: string, reason: string) =>
    apiFetch<unknown>(`/api/admin/users/${encodeURIComponent(userId)}/kyc/reverify`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  recoveryRequests: () => apiFetch<AccountRecoveryReviewDTO[]>("/api/admin/recovery-requests"),
  reviewRecovery: (id: string, approve: boolean, note: string) =>
    apiFetch<{ request: AccountRecoveryDTO; identityRecheck: boolean; payoutHoldUntil?: string }>(
      `/api/admin/recovery-requests/${encodeURIComponent(id)}/review`,
      { method: "POST", body: JSON.stringify({ approve, note }) }
    ),
  payoutReviews: () => apiFetch<PayoutAccountReviewDTO[]>("/api/admin/payout-accounts/review"),
  reviewPayoutAccount: (id: string, approve: boolean, reason: string) =>
    apiFetch<PayoutAccountDTO>(`/api/admin/payout-accounts/${encodeURIComponent(id)}/review`, {
      method: "POST",
      body: JSON.stringify({ approve, reason }),
    }),
  businessReviews: () => apiFetch<BusinessReviewDTO[]>("/api/admin/business-verifications/review"),
  reviewBusiness: (id: string, approve: boolean, reason: string, businessName?: string) =>
    apiFetch<BusinessVerificationDTO>(`/api/admin/business-verifications/${encodeURIComponent(id)}/review`, {
      method: "POST",
      body: JSON.stringify({ approve, reason, businessName }),
    }),
};

// ============================================================================
// ACCOUNT ACTIVITY: the signed-in user's escrow trades and unread notifications
// (navbar badges and the /escrow list). Matches the backend JSON as served:
// orders come paginated with camelCase fields.
// ============================================================================
export interface EscrowTradeDTO {
  id: string;
  listingId: string;
  buyerId: string;
  /** The courier Scrowpoint booked (courier orders). */
  courier?: OrderCourierDTO;
  escrowState: string;
  totalAmount: number;
  currency: string;
  createdAt: string;
  updatedAt?: string;
  /** The list sends whole orders; these are the parts the orders list uses. */
  fulfillmentMethod?: DeliveryMethod;
  itemPrice?: number;
  deliveryFee?: number;
  inspectionExpiresAt?: string;
  buyerName?: string;
  cancelReason?: string;
  sellerCancelReason?: string;
  sellerCancelNote?: string;
  buyerRefundAmount?: number;
  shipBy?: string;
  shipExtension?: ShipExtensionDTO;
  shipCancel?: ShipCancelDTO;
  /** On disputed orders: the case as the viewer sees it (no photos or notes). */
  dispute?: DeviceCheckDTO["dispute"];
  /** In the seller's list: what the order means for their money. */
  sellerMoney?: SellerMoneyDTO;
  listing?: {
    id: string;
    brand?: string;
    model?: string;
    storage?: string;
    sellerId?: string;
    media?: { mediaUrl: string; mediaType?: string; sortOrder?: number }[];
    seller?: { displayName?: string };
  };
}

export interface ActivityNotificationDTO {
  id: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  /** What it's about, e.g. "order_message", "identity_approved". */
  triggerEvent?: string;
  /** Extra details as base64-encoded JSON (Go []byte); see notificationLink. */
  data?: string;
}

/** The page a notification points to (its data.link), if it's one of ours. */
export function notificationLink(n: Pick<ActivityNotificationDTO, "data">): string | undefined {
  if (!n.data) return undefined;
  try {
    const decoded = JSON.parse(atob(n.data)) as { link?: unknown };
    const link = typeof decoded.link === "string" ? decoded.link : "";
    return link.startsWith("/") && !link.startsWith("//") ? link : undefined;
  } catch {
    return undefined;
  }
}

/** Escrow states where a trade is still open (money held or awaited). */
export const OPEN_ESCROW_STATES = [
  "created",
  "pending_payment",
  "funds_held",
  "in_transit",
  "inspection_period",
  "disputed",
  "cancel_pending",
];

export const activityApi = {
  trades: (role: "buyer" | "seller") =>
    apiFetch<{ items: EscrowTradeDTO[] | null; total: number }>(
      `/api/orders?role=${role}&limit=50`
    ),
  notifications: () => apiFetch<ActivityNotificationDTO[] | null>("/api/notifications"),
  markNotificationRead: (id: string) =>
    apiFetch(`/api/notifications/${encodeURIComponent(id)}/read`, { method: "PUT" }),
  markAllNotificationsRead: () => apiFetch("/api/notifications/mark-all-read", { method: "PUT" }),
};

// ---------------------------------------------------------------------------
// Customer support chat and the staff support inbox
// ---------------------------------------------------------------------------

export type SupportTicketStatus = "open" | "answered" | "closed";

export interface SupportTicketDTO {
  id: string;
  ticketNumber: string;
  sessionId: string;
  userId?: string;
  userEmail?: string;
  userName?: string;
  orderId?: string;
  category: string;
  status: SupportTicketStatus;
  /** True when name and email came from the customer's signed-in account. */
  signedIn: boolean;
  waitingSince?: string;
  closedAt?: string;
  /** Who ended the chat. */
  closedBy?: "customer" | "staff";
  createdAt: string;
  updatedAt: string;
  /** Staff only: the agent answering this ticket (only they can reply). */
  assignedTo?: string;
  assignedName?: string;
  assignedAt?: string;
  /** The customer's 1–5 rating once the chat ended. */
  rating?: number;
  ratingComment?: string;
  ratedAt?: string;
  /** Staff only: the agent the rating counts for. */
  ratedStaffId?: string;
  ratedStaffName?: string;
  /** Staff only: what staff and the customer did on the ticket, oldest first. */
  activity?: SupportTicketEventDTO[];
}

export interface SupportTicketEventDTO {
  at: string;
  /** Empty for things the customer did (ended or rated the chat). */
  staffId?: string;
  staffName: string;
  action: string;
}

export interface SupportAgentRatingDTO {
  staffId: string;
  staffName: string;
  count: number;
  average: number;
  recent: { ticketNumber: string; rating: number; comment?: string; ratedAt: string }[];
}

export interface SupportMessageDTO {
  id: string;
  ticketId?: string;
  sessionId: string;
  sender: "user" | "agent";
  senderName: string;
  staffUserId?: string;
  text: string;
  time: string;
  createdAt: string;
}

export interface SupportTicketSummaryDTO extends SupportTicketDTO {
  lastMessage: string;
  lastSender: "user" | "agent";
  messageCount: number;
  customerWaitingSec: number;
}

export interface SupportExchangeDTO {
  ticket?: SupportTicketDTO;
  userMessage: SupportMessageDTO;
  /** Only the first message of a ticket gets an automatic acknowledgement. */
  agentReply: SupportMessageDTO | null;
}

export interface SupportConversationDTO {
  sessionId: string;
  ticketNumber: string;
  status: "open" | "answered" | "closed" | string;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
  lastMessage: string;
  lastSender: "user" | "agent" | string;
  rating?: number;
}

export const supportApi = {
  /** The customer's chats, newest first: the account's, plus guest chats this device kept. */
  conversations: (sessionIds: string[]) =>
    apiFetch<{ conversations: SupportConversationDTO[] }>(
      `/api/support/conversations?sessionIds=${encodeURIComponent(sessionIds.join(","))}`,
      { cache: "no-store" }
    ),

  conversation: (sessionId: string) =>
    apiFetch<{ messages: SupportMessageDTO[]; ticket: SupportTicketDTO | null }>(
      `/api/support/messages?sessionId=${encodeURIComponent(sessionId)}`,
      { cache: "no-store" }
    ),

  /** Opens a ticket (or adds to the session's open one). Guests may add an email for replies. */
  startTicket: (input: { sessionId: string; message: string; category?: string; orderId?: string; userEmail?: string; userName?: string }) =>
    apiFetch<SupportExchangeDTO>("/api/support/tickets", { method: "POST", body: JSON.stringify(input) }),

  sendMessage: (input: { sessionId: string; text: string; userEmail?: string; userName?: string }) =>
    apiFetch<SupportExchangeDTO>("/api/support/messages", { method: "POST", body: JSON.stringify(input) }),

  /** The customer ends their chat. */
  endConversation: (sessionId: string) =>
    apiFetch<{ ticket: SupportTicketDTO }>("/api/support/conversation/end", { method: "POST", body: JSON.stringify({ sessionId }) }),

  /** Rates an ended chat, 1–5. Rating again replaces it. */
  rate: (sessionId: string, rating: number, comment?: string) =>
    apiFetch<{ ticket: SupportTicketDTO }>("/api/support/rating", {
      method: "POST",
      body: JSON.stringify({ sessionId, rating, comment }),
    }),
};

export const adminSupportApi = {
  list: (status: SupportTicketStatus | "all" = "open") =>
    apiFetch<{ tickets: SupportTicketSummaryDTO[] }>(`/api/admin/support/tickets?status=${status}`, { cache: "no-store" }),

  thread: (ticketNumber: string) =>
    apiFetch<{ ticket: SupportTicketDTO; messages: SupportMessageDTO[] }>(
      `/api/admin/support/tickets/${encodeURIComponent(ticketNumber)}`,
      { cache: "no-store" }
    ),

  reply: (ticketNumber: string, text: string, close = false) =>
    apiFetch<{ ticket: SupportTicketDTO; message: SupportMessageDTO; emailed: boolean }>(
      `/api/admin/support/tickets/${encodeURIComponent(ticketNumber)}/reply`,
      { method: "POST", body: JSON.stringify({ text, close }) }
    ),

  setStatus: (ticketNumber: string, status: "open" | "closed") =>
    apiFetch<{ ticket: SupportTicketDTO }>(
      `/api/admin/support/tickets/${encodeURIComponent(ticketNumber)}/status`,
      { method: "POST", body: JSON.stringify({ status }) }
    ),

  /** "claim" assigns the ticket to you (taking it over from another agent); "release" unassigns it. */
  assign: (ticketNumber: string, action: "claim" | "release") =>
    apiFetch<{ ticket: SupportTicketDTO }>(
      `/api/admin/support/tickets/${encodeURIComponent(ticketNumber)}/assign`,
      { method: "POST", body: JSON.stringify({ action }) }
    ),

  /** Customer ratings per agent. Admins get everyone; support agents get their own. */
  ratings: () =>
    apiFetch<{ agents: SupportAgentRatingDTO[]; all: boolean }>("/api/admin/support/ratings", { cache: "no-store" }),
};

/** The signed-in account's founding place and invite code (GET /api/referrals/me). */
export interface ReferralStatusDTO {
  foundingMember: boolean;
  foundingMemberSince?: string;
  /** The fee-free first purchase must be made before this. */
  foundingPerkExpiresAt?: string;
  referralCode: string;
  /** Whether the account signed up with someone's invite. */
  referred: boolean;
}

/** One line of the fee credit ledger. amount is signed, in naira. */
export interface CreditEntryDTO {
  id: string;
  kind: "earn" | "spend" | "return" | "expire" | "cancel";
  amount: number;
  expiresAt?: string;
  orderId?: string;
  reason: string;
  createdAt: string;
}

/** The signed-in account's fee credit (GET /api/credits/me). */
export interface CreditBalanceDTO {
  balance: number;
  nextExpiry?: string;
  nextExpiryAmount?: number;
  rewardedFriends: number;
  rewardCap: number;
  entries: CreditEntryDTO[];
}

export const referralApi = {
  status: () => apiFetch<ReferralStatusDTO>("/api/referrals/me", { cache: "no-store" }),

  credit: () => apiFetch<CreditBalanceDTO>("/api/credits/me", { cache: "no-store" }),

  /** Sends the codes kept from the link the person arrived with (?invite=, ?ref=). */
  claim: (codes: { invite?: string; ref?: string }) =>
    apiFetch<ReferralStatusDTO>("/api/referrals/claim", { method: "POST", body: JSON.stringify(codes) }),
};
