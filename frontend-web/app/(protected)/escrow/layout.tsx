import type { ReactNode } from "react";
import type { Metadata } from "next";

/** Only the tab title (and no search listing): the pages are client components, so their metadata lives here. An order's own page sets "Order <id>" in escrow/[order_id]/layout.tsx. */
export const metadata: Metadata = {
  // An object, not a plain string: a plain title here would drop the
  // " | Scrowpoint" template for the pages under this one.
  title: { default: "Your orders", template: "%s | Scrowpoint" },
  robots: { index: false, follow: false },
};

export default function EscrowLayout({ children }: { children: ReactNode }) {
  return children;
}
