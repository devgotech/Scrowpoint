import type { ReactNode } from "react";
import type { Metadata } from "next";

/** Only the tab title (and no search listing): the pages are client components, so their metadata lives here. */
export const metadata: Metadata = {
  title: "Settings",
  robots: { index: false, follow: false },
};

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return children;
}
