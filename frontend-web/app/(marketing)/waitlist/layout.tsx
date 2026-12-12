import type { ReactNode } from "react";
import type { Metadata } from "next";

/** Only the tab title: the page is a client component, so its metadata lives here. */
export const metadata: Metadata = {
  title: "Join the waitlist",
};

export default function WaitlistLayout({ children }: { children: ReactNode }) {
  return children;
}
