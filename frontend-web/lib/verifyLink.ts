"use client";

import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

const VERIFY = "/verify-identity";

/** "/verify-identity?next=<path>", so the check can send the person back where they were. */
export function verifyIdentityHref(pathAndSearch: string | null | undefined): string {
  const back = (pathAndSearch ?? "").trim();
  if (!back.startsWith("/") || back === VERIFY || back.startsWith(`${VERIFY}?`) || back.startsWith(`${VERIFY}/`)) return VERIFY;
  return `${VERIFY}?next=${encodeURIComponent(back)}`;
}

// The query string is read from the address bar rather than useSearchParams,
// which would need a Suspense boundary around every page the navbar is on.
// It's read again whenever the component renders (a new page re-renders it
// through usePathname). If only the query changes and nothing re-renders, the
// link may carry the older query, which still returns to the same page.
const noSubscribe = () => () => {};
const currentSearch = () => window.location.search;
const serverSearch = () => "";

/** The link to the ID check from the page you're on, carrying ?next=. */
export function useVerifyIdentityHref(): string {
  const pathname = usePathname();
  const search = useSyncExternalStore(noSubscribe, currentSearch, serverSearch);
  return verifyIdentityHref(pathname ? `${pathname}${search}` : null);
}
