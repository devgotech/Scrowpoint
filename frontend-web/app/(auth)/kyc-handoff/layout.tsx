import type { Metadata } from "next";

/**
 * Only the tab title: the page is a client component, so its metadata lives
 * here. The frame comes from app/(auth)/layout.tsx. A one-time link from a QR
 * code, so search engines are asked not to list it.
 */
export const metadata: Metadata = {
  title: { absolute: "Continue on your phone | Scrowpoint" },
  robots: { index: false, follow: false },
};

export default function KycHandoffLayout({ children }: { children: React.ReactNode }) {
  return children;
}
