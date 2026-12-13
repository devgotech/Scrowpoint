/**
 * Image addresses for photos in the public media bucket.
 *
 * Today photos are served as uploaded (about 1600 px JPEG). When Cloudflare
 * Image Transformations is turned on for the media domain (option D in
 * context_docs/10_media_pipeline.md), set NEXT_PUBLIC_IMAGE_RESIZING=cloudflare
 * and cards and thumbnails ask for smaller copies in modern formats:
 *   https://media.scrowpoint.com/cdn-cgi/image/width=480,format=auto,metadata=none/listing_photos/…
 *
 * Only our own public media hosts are ever rewritten. Avatars, Google images,
 * signed private links and blob: previews come back unchanged.
 */

const RESIZING = process.env.NEXT_PUBLIC_IMAGE_RESIZING;

const MEDIA_HOSTS = new Set(["media.scrowpoint.com", "media-staging.scrowpoint.com"]);
const RESIZE_PREFIX = "/cdn-cgi/image/";

function parseMediaUrl(url: string): URL | null {
  if (!url.startsWith("https://")) return null;
  try {
    const parsed = new URL(url);
    return MEDIA_HOSTS.has(parsed.hostname) ? parsed : null;
  } catch {
    return null;
  }
}

/** Gives back the original photo address if `url` is a resized one (unchanged otherwise). */
export function originalMediaUrl(url: string): string {
  const parsed = parseMediaUrl(url);
  if (!parsed || !parsed.pathname.startsWith(RESIZE_PREFIX)) return url;
  const rest = parsed.pathname.slice(RESIZE_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash < 0) return url;
  return `${parsed.origin}${rest.slice(slash)}${parsed.search}`;
}

/** True when `url` is one of our media photos already pointing at a resized copy. */
export function isResizedMediaUrl(url: string): boolean {
  return originalMediaUrl(url) !== url;
}

export function mediaImageUrl(url: string, width?: number): string {
  if (RESIZING !== "cloudflare" || !width) return url;
  const parsed = parseMediaUrl(url);
  if (!parsed || parsed.pathname.startsWith("/cdn-cgi/")) return url;
  const options = `width=${Math.round(width)},format=auto,quality=82,metadata=none,fit=scale-down`;
  return `${parsed.origin}${RESIZE_PREFIX}${options}${parsed.pathname}${parsed.search}`;
}

/** A `srcset` of the photo at each width, or undefined when resizing is off or the photo isn't ours. */
export function mediaImageSrcSet(url: string, widths: number[]): string | undefined {
  if (RESIZING !== "cloudflare" || widths.length === 0) return undefined;
  const original = originalMediaUrl(url);
  if (!parseMediaUrl(original)) return undefined;
  return widths.map((w) => `${mediaImageUrl(original, w)} ${Math.round(w)}w`).join(", ");
}
