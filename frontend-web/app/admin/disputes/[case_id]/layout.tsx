import type { ReactNode } from "react";
import type { Metadata } from "next";

// The admin guard renders nothing until the signed-in staff member is known,
// so this segment can't be validated for instant navigation.
export const instant = false;

/**
 * Only the tab title: the page is a client component, so its metadata lives
 * here; app/admin/layout.tsx adds " · Admin". Static on purpose: reading the
 * case id from params in metadata makes it request-time data in Next 16.
 */
export const metadata: Metadata = {
  title: "Dispute case",
};

export default function AdminCaseLayout({ children }: { children: ReactNode }) {
  return children;
}
