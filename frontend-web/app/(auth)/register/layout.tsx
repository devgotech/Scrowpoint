import type { ReactNode } from "react";
import type { Metadata } from "next";

/**
 * Only the tab title. In a layout, not the page: app/pages/page.tsx (a client
 * component) imports the page, and a client import can't export metadata.
 */
export const metadata: Metadata = {
  title: "Create your account",
};

export default function RegisterLayout({ children }: { children: ReactNode }) {
  return children;
}
