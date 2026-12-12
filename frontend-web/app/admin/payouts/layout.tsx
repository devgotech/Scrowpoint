import type { ReactNode } from "react";
import type { Metadata } from "next";

/** Only the tab title: the page is a client component, so its metadata lives here; app/admin/layout.tsx adds " · Admin". */
// The admin guard renders nothing until the signed-in staff member is known,
// so this segment can't be validated for instant navigation.
export const instant = false;

export const metadata: Metadata = {
  title: "Payouts and refunds",
};

export default function PayoutsLayout({ children }: { children: ReactNode }) {
  return children;
}
