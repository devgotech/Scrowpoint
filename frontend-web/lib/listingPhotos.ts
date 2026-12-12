/**
 * Listing photos are prepared in the browser before upload:
 *  - resized so the longest side is at most MAX_PHOTO_SIDE pixels, which turns
 *    a 4–8 MB phone photo into roughly 200–600 KB (quick on mobile data);
 *  - turned upright using the photo's own orientation;
 *  - re-saved as JPEG from a canvas, which writes pixels only. The camera's
 *    hidden metadata (GPS location, phone model, serial numbers) is dropped.
 *
 * The API reads every uploaded photo back and refuses any that still carries
 * that metadata, so skipping this step cannot leak a seller's location.
 */

export const MAX_PHOTO_SIDE = 1600;
export const MIN_PHOTO_SIDE = 400;
export const PHOTO_QUALITY = 0.85;
/** Same as the API's MAX_PHOTO_UPLOAD_MB default. */
export const MAX_PREPARED_PHOTO_BYTES = 3 * 1024 * 1024;
/** Originals larger than this are refused before any work is done. */
export const MAX_ORIGINAL_PHOTO_BYTES = 40 * 1024 * 1024;

export class ListingPhotoError extends Error {}

function isHeic(file: File): boolean {
  return /image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      // "from-image" applies the EXIF orientation, so portrait photos stay upright.
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // Fall through to <img>, which some browsers decode more formats with.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new ListingPhotoError("This photo could not be processed."))),
      "image/jpeg",
      PHOTO_QUALITY
    );
  });
}

/** Resize and clean one photo. Throws ListingPhotoError with a message for the seller. */
export async function prepareListingPhoto(file: File): Promise<File> {
  if (!file.type.startsWith("image/") && !isHeic(file)) {
    throw new ListingPhotoError(`"${file.name}" isn't a photo.`);
  }
  if (file.size > MAX_ORIGINAL_PHOTO_BYTES) {
    throw new ListingPhotoError(`"${file.name}" is over 40 MB. Choose a smaller photo.`);
  }

  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await decode(file);
  } catch {
    throw new ListingPhotoError(
      isHeic(file)
        ? `"${file.name}" is an iPhone HEIC photo, which this browser can't open. Open this page in Safari, or set the iPhone camera to "Most Compatible" (Settings → Camera → Formats).`
        : `"${file.name}" couldn't be opened. Use a JPEG or PNG photo.`
    );
  }

  const width = "naturalWidth" in source ? source.naturalWidth : source.width;
  const height = "naturalHeight" in source ? source.naturalHeight : source.height;
  if (Math.min(width, height) < MIN_PHOTO_SIDE) {
    if ("close" in source) source.close();
    throw new ListingPhotoError(
      `"${file.name}" is too small (${width}×${height}). Use a photo at least ${MIN_PHOTO_SIDE} pixels on each side.`
    );
  }

  const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) {
    if ("close" in source) source.close();
    throw new ListingPhotoError("This browser can't process photos. Try another browser.");
  }
  // JPEG has no transparency: paint white behind transparent PNGs.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  if ("close" in source) source.close();

  const blob = await canvasToJpeg(canvas);
  if (blob.size > MAX_PREPARED_PHOTO_BYTES) {
    throw new ListingPhotoError(`"${file.name}" is still too large after resizing. Try another photo.`);
  }
  const baseName = file.name.replace(/\.[^.]+$/, "") || "photo";
  return new File([blob], `${baseName}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
}

/** Side of a prepared profile photo, in pixels. */
export const PROFILE_PHOTO_SIDE = 512;
/** Smallest photo the API takes as a profile photo (per side). */
export const MIN_PROFILE_PHOTO_SIDE = 200;

/**
 * A profile photo: the centre square of the photo, 512×512 (smaller photos
 * keep their size), re-encoded as JPEG so camera metadata such as location is
 * dropped. Throws ListingPhotoError with a message for the user.
 */
export async function prepareProfilePhoto(file: File): Promise<File> {
  if (!file.type.startsWith("image/") && !isHeic(file)) {
    throw new ListingPhotoError("That file isn't a photo.");
  }
  if (file.size > MAX_ORIGINAL_PHOTO_BYTES) {
    throw new ListingPhotoError("That photo is over 40 MB. Choose a smaller one.");
  }

  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await decode(file);
  } catch {
    throw new ListingPhotoError(
      isHeic(file)
        ? "This browser can't open iPhone HEIC photos. Open this page in Safari, or choose a JPEG or PNG."
        : "That photo couldn't be opened. Use a JPEG or PNG."
    );
  }

  const width = "naturalWidth" in source ? source.naturalWidth : source.width;
  const height = "naturalHeight" in source ? source.naturalHeight : source.height;
  const crop = Math.min(width, height);
  if (crop < MIN_PROFILE_PHOTO_SIDE) {
    if ("close" in source) source.close();
    throw new ListingPhotoError(
      `That photo is too small (${width}×${height}). Use one at least ${MIN_PROFILE_PHOTO_SIDE} pixels on each side.`
    );
  }

  const side = Math.min(PROFILE_PHOTO_SIDE, crop);
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext("2d");
  if (!context) {
    if ("close" in source) source.close();
    throw new ListingPhotoError("This browser can't process photos. Try another browser.");
  }
  // Photo data, not UI: JPEG has no transparency, so paint white behind it.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, side, side);
  context.imageSmoothingQuality = "high";
  // The centre square of the photo, scaled to fit.
  context.drawImage(source, (width - crop) / 2, (height - crop) / 2, crop, crop, 0, 0, side, side);
  if ("close" in source) source.close();

  const blob = await canvasToJpeg(canvas);
  return new File([blob], "profile.jpg", { type: "image/jpeg", lastModified: Date.now() });
}
