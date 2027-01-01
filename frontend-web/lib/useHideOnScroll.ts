"use client";

import { useEffect, useState } from "react";

/**
 * True while someone scrolls down, false once they scroll up or are near the
 * top. Floating buttons on phones use it to get out of the way of what's being
 * read, and come back the moment the person looks for them.
 */
export function useHideOnScroll(): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y < 80) setHidden(false);
      else if (y > last + 8) setHidden(true);
      else if (y < last - 8) setHidden(false);
      else return;
      last = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return hidden;
}

/** On phones: slide away while hidden, but come back when a keyboard reaches the button. */
export const HIDE_ON_SCROLL = "max-md:not-focus-within:pointer-events-none max-md:not-focus-within:translate-y-6 max-md:not-focus-within:opacity-0";
