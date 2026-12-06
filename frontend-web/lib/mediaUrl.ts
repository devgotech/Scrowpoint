/**
 * Image addresses for photos in the public media bucket.
 *
 * Today photos are served as uploaded (about 1600 px JPEG). When Cloudflare
 * Image Transformations is turned on for the media domain (option D in
 * context_docs/10_media_pipeline.md), set NEXT_PUBLIC_IMAGE_RESIZING=cloudflare
 * and cards and thumbnails ask for smaller copies in modern formats:
 *   https://media.scrowpoint.com/cdn-cgi/image/width=480,format=auto,metadata=none/listing_photos/…
 */

const RESIZING = process.env.NEXT_PUBLIC_IMAGE_RESIZING;

export function mediaImageUrl(url: string, width?: number): string {
  if (RESIZING !== "cloudflare" || !width || !url.startsWith("https://")) {
    return url;
  }
  try {
    const parsed = new URL(url);
    if (parsed.pathname.startsWith("/cdn-cgi/")) return url;
    const options = `width=${Math.round(width)},format=auto,quality=82,metadata=none,fit=scale-down`;
    return `${parsed.origin}/cdn-cgi/image/${options}${parsed.pathname}`;
  } catch {
    return url;
  }
}
