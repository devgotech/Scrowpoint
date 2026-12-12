import type { ReactNode } from "react";
import type { Metadata } from "next";

/** Only the tab title (and no search listing): the page is a client component, so its metadata lives here. (seller/layout.tsx is a client component and can't export metadata.) */
export const metadata: Metadata = {
  title: "Wallet",
  robots: { index: false, follow: false },
};

export default function WalletLayout({ children }: { children: ReactNode }) {
  return children;
}
