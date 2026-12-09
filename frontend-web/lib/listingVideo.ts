import type { BackendListingDTO, ListingMediaDTO } from "@/lib/api";

/**
 * Inspection videos: recorded on the sell page (never uploaded from the
 * gallery), 30 to 90 seconds, at most one per listing, optional. The
 * recorder burns "Scrowpoint · code NNNN" and the date into the picture, so
 * a buyer can tell the video was made for this listing. Browser recordings
 * carry no GPS location; the API also refuses an MP4 that has one.
 */
export const MIN_VIDEO_SECONDS = 30;
export const MAX_VIDEO_SECONDS = 90;

/** What the seller is prompted to show, about 15 seconds each. */
export const INSPECTION_STEPS = [
  { title: "All around", text: "Turn the phone slowly: front, back and every edge. Get close to any scratches." },
  { title: "Screen on", text: "Switch it on and turn the brightness up. Show the whole screen." },
  { title: "Touch and cameras", text: "Swipe around the home screen, then open its camera and switch to the front camera." },
  { title: "Sound and buttons", text: "Play a sound, then press the volume and power buttons." },
  { title: "Model and storage", text: "Open Settings → About. Show the model and storage, and keep the IMEI covered." },
  { title: "Battery", text: "Show the battery health (Settings → Battery). You can finish any time now." },
] as const;

export const SECONDS_PER_STEP = 15;

/**
 * The 4-digit code shown in a listing's video. It comes from the listing's
 * id, so the recorder and the listing page agree without storing it.
 */
export function videoCodeFor(listingId: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < listingId.length; i++) {
    hash ^= listingId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return String(1000 + (hash % 9000));
}

/** The listing's inspection video, if it has one. */
export function listingVideo(listing: Pick<BackendListingDTO, "media">): ListingMediaDTO | undefined {
  return (listing.media ?? []).find((item) => item.mediaType === "video");
}

/**
 * The recording format this browser supports, MP4 first (Safari, recent
 * Chrome), then WebM. Undefined when the browser can't record at all.
 */
export function recorderFormat(): { mimeType: string; fileType: "video/mp4" | "video/webm" } | undefined {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return undefined;
  const candidates: { mimeType: string; fileType: "video/mp4" | "video/webm" }[] = [
    { mimeType: "video/mp4;codecs=avc1,mp4a.40.2", fileType: "video/mp4" },
    { mimeType: "video/mp4", fileType: "video/mp4" },
    { mimeType: "video/webm;codecs=vp9,opus", fileType: "video/webm" },
    { mimeType: "video/webm;codecs=vp8,opus", fileType: "video/webm" },
    { mimeType: "video/webm", fileType: "video/webm" },
  ];
  return candidates.find((c) => MediaRecorder.isTypeSupported(c.mimeType));
}

/** Whether this browser can record a listing video (camera, recorder, canvas capture). */
export function canRecordVideo(): boolean {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function" &&
    recorderFormat() !== undefined
  );
}

/** "1:05" */
export function formatVideoTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
