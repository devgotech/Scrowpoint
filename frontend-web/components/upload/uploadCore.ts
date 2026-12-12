import { prepareListingPhoto } from "@/lib/listingPhotos";
import { uploadToPresignedUrl, type UploadPurpose, type UploadResult } from "@/lib/s3";

/**
 * The upload steps every photo and video field shares. Pickers and grids keep
 * their own look and state; the checks and the upload itself live here.
 */

/** A local id for an upload in progress. */
export function newUploadId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Resizes and re-saves a photo in the browser (which drops its location and
 * other camera data), then uploads it straight to storage. Throws
 * ListingPhotoError with a message for the person when the photo can't be
 * used. `prepare` defaults to the listing-photo preparation; the profile
 * photo passes its own (square crop).
 */
export async function uploadPhoto(
  file: File,
  referenceId: string,
  purpose: UploadPurpose,
  onProgress?: (progress: number) => void,
  prepare: (file: File) => Promise<File> = prepareListingPhoto
): Promise<{ prepared: File; result: UploadResult }> {
  const prepared = await prepare(file);
  const result = await uploadToPresignedUrl(prepared, referenceId, { purpose, onProgress });
  return { prepared, result };
}

/**
 * A same-origin blob: URL for a picked video file. Only blob: URLs that the
 * browser itself created are ever handed to a media element, never a URL
 * built from file data (no javascript:, data: or remote URLs).
 */
function videoBlobUrl(file: File): string | null {
  if (!file.type.startsWith("video/")) return null;
  const objectUrl = URL.createObjectURL(file);
  let parsed: URL;
  try {
    parsed = new URL(objectUrl);
  } catch {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
  if (parsed.protocol !== "blob:" || !objectUrl.startsWith(`blob:${window.location.origin}/`)) {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
  return objectUrl;
}

function readVideoDuration(file: File): Promise<number> {
  const objectUrl = videoBlobUrl(file);
  if (!objectUrl) {
    return Promise.reject(new Error("Only video files can be uploaded here."));
  }
  const video = document.createElement("video");
  video.preload = "metadata";
  video.src = objectUrl;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      video.removeAttribute("src");
      video.load();
    };
    video.onloadedmetadata = () => {
      const duration = video.duration;
      cleanup();
      if (Number.isFinite(duration) && duration > 0) {
        resolve(duration);
      } else {
        reject(new Error("Video duration metadata is unavailable."));
      }
    };
    video.onerror = () => {
      cleanup();
      reject(new Error("Video metadata could not be read."));
    };
  });
}

/** Checks a picked video's type, size and length. Returns what's wrong, or null if it can go up. */
export async function checkVideoFile(
  file: File,
  limits: { maxSizeMB: number; maxSeconds: number }
): Promise<string | null> {
  if (!file.type.startsWith("video/")) {
    return `${file.name} isn't a video. Add photos and screenshots in the photo box.`;
  }
  if (file.size > limits.maxSizeMB * 1024 * 1024) {
    return `${file.name} is bigger than ${limits.maxSizeMB} MB. Record a shorter clip and try again.`;
  }
  try {
    const duration = await readVideoDuration(file);
    if (duration > limits.maxSeconds) {
      return `${file.name} is ${Math.ceil(duration)} seconds long. Videos can be ${limits.maxSeconds} seconds at most.`;
    }
  } catch {
    return `We couldn't read ${file.name}. Try an MP4 or MOV video.`;
  }
  return null;
}
