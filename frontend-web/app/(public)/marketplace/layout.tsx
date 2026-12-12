import type { ReactNode } from "react";
import type { Metadata } from "next";

/** Only the tab title: the page is a client component, so its metadata lives here. */
export const metadata: Metadata = {
  title: "Used phones and laptops for sale",
};

export default function MarketplaceLayout({ children }: { children: ReactNode }) {
  return children;
}
