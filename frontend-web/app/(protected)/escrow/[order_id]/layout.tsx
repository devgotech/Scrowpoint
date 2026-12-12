import type { ReactNode } from "react";
import type { Metadata } from "next";

/**
 * Only the tab title: the page is a client component, so its metadata lives
 * here. Static on purpose: reading the order id from params in metadata makes
 * Next 16 (cacheComponents) treat the route's metadata as request-time data.
 */
export const metadata: Metadata = {
  title: "Your order",
  robots: { index: false, follow: false },
};

export default function EscrowOrderLayout({ children }: { children: ReactNode }) {
  return children;
}
