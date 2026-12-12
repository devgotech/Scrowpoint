import type { ReactNode } from "react";
import type { Metadata } from "next";

/** Only the tab title (and no search listing): the page is a client component, so its metadata lives here. */
export const metadata: Metadata = {
  title: "Edit your listing",
  robots: { index: false, follow: false },
};

export default function EditListingLayout({ children }: { children: ReactNode }) {
  return children;
}
