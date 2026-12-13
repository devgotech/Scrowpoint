"use client";

import React, { useCallback, useRef } from "react";
import { isResizedMediaUrl, mediaImageSrcSet, originalMediaUrl } from "@/lib/mediaUrl";

type MediaPhotoProps = Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet"> & {
  src: string;
  /** Widths (px) to offer as a srcset. Needs `sizes` to be useful. */
  widths?: number[];
  ref?: React.Ref<HTMLImageElement>;
};

/**
 * A public listing photo. Asks for resized copies when image resizing is on and,
 * if a resized copy fails to load (resizing not switched on yet, or a hiccup at
 * the edge), swaps once to the original photo so the picture never goes blank.
 * Only for public media; private or signed files and local previews use <img>.
 */
export function MediaPhoto({ src, widths, onError, ref, alt, ...rest }: MediaPhotoProps) {
  const original = originalMediaUrl(src);
  const srcSet = widths ? mediaImageSrcSet(original, widths) : undefined;
  const fellBack = useRef<string | null>(null);

  const fallBack = useCallback(
    (img: HTMLImageElement): boolean => {
      // Once per photo address, so a broken original can never loop.
      if (fellBack.current === original) return false;
      const resized = isResizedMediaUrl(img.currentSrc || img.src) || !!img.getAttribute("srcset") || isResizedMediaUrl(src);
      if (!resized) return false;
      fellBack.current = original;
      img.removeAttribute("srcset");
      img.removeAttribute("sizes");
      img.src = original;
      return true;
    },
    [original, src],
  );

  // An image can fail before React attaches (server-rendered HTML), so the
  // error event is missed. Check it as soon as the element mounts.
  const setRef = useCallback(
    (img: HTMLImageElement | null) => {
      if (typeof ref === "function") ref(img);
      else if (ref) (ref as React.MutableRefObject<HTMLImageElement | null>).current = img;
      if (img && img.complete && img.naturalWidth === 0 && (img.currentSrc || img.src)) fallBack(img);
    },
    [ref, fallBack],
  );

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...rest}
      ref={setRef}
      alt={alt ?? ""}
      src={src}
      srcSet={srcSet}
      sizes={srcSet ? rest.sizes : undefined}
      onError={(e) => {
        // The caller hears about it only when the original itself failed.
        if (!fallBack(e.currentTarget)) onError?.(e);
      }}
    />
  );
}
