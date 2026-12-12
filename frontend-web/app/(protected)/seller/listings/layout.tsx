import type { ReactNode } from "react";
import type { Metadata } from "next";

/** Only the tab title (and no search listing): the page is a client component, so its metadata lives here. (seller/layout.tsx is a client component and can't export metadata.) */
export const metadata: Metadata = {
  // An object, not a plain string: a plain title here would drop the
  // " | Scrowpoint" template for the pages under this one.
  title: { default: "Your listings", template: "%s | Scrowpoint" },
  robots: { index: false, follow: false },
};

export default function SellerListingsLayout({ children }: { children: ReactNode }) {
  return children;
}
