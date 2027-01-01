import { ListingPhotoError } from "@/lib/listingPhotos";

/** What failed to upload, so the message names the right thing. */
export type UploadKind = "photo" | "video";

/**
 * A failed photo or video upload in plain words. Photos are re-saved in the
 * browser before upload (prepareListingPhoto), which removes their location
 * and other camera data; the server still checks, so its refusals are
 * turned into something a person can act on. A photo's message never
 * mentions videos, and a video's never mentions photos.
 */
export function uploadErrorText(
  err: unknown,
  kind: UploadKind,
  fallback = "The upload didn't work. Please try again."
): string {
  if (err instanceof ListingPhotoError) return err.message;
  if (!(err instanceof Error)) return fallback;
  if (err.name === "AbortError") return "The upload was cancelled.";
  const message = err.message.replace(/^(Upload verification failed|Presign Request Failed) ?(\[\d+\])?: ?/, "").trim();
  // The server's EXIF refusal ("still contains camera metadata such as location").
  if (kind === "photo" && /camera metadata/i.test(message)) {
    return "This photo still has its location saved in it, so we couldn't use it. Take a screenshot of the photo and add that instead.";
  }
  if (/upload limit|too large/i.test(message)) {
    return kind === "photo"
      ? "That photo is too big. Choose a smaller photo or take a screenshot of it."
      : "That video is too big. Record a shorter clip and try again.";
  }
  if (kind === "photo" && /must be JPEG|valid JPEG/i.test(message)) {
    return "That photo couldn't be read. Try a different photo or a screenshot.";
  }
  if (/network error|^Storage upload failed/i.test(message)) {
    return "The upload stopped. Check your connection and try again.";
  }
  return message || fallback;
}
