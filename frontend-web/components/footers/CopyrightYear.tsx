"use client";

import { useSyncExternalStore } from "react";

/** The year the site was built (next.config.ts), so the footer can be prerendered without reading the clock. */
const BUILD_YEAR = Number(process.env.NEXT_PUBLIC_BUILD_YEAR) || 2026;
const noop = () => () => {};

/**
 * The footer's copyright year. Reading `new Date()` while rendering on the
 * server would stop Next from prerendering the page (cacheComponents), and
 * visitors without JavaScript would then get only the loading skeleton. So
 * the HTML carries the build year, and the browser shows the current year
 * (they differ only after New Year until the next deploy).
 */
export function CopyrightYear() {
  const year = useSyncExternalStore(noop, () => new Date().getFullYear(), () => BUILD_YEAR);
  return <>{year}</>;
}
