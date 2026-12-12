import type { Metadata } from "next";

/**
 * Only the tab title: the page is a client component, so its metadata lives
 * here. The frame comes from app/(onboarding)/layout.tsx. A signed-in page,
 * so search engines are asked not to list it.
 */
export const metadata: Metadata = {
  title: { absolute: "Verify your ID | Scrowpoint" },
  robots: { index: false, follow: false },
};

export default function VerifyIdentityLayout({ children }: { children: React.ReactNode }) {
  return children;
}
