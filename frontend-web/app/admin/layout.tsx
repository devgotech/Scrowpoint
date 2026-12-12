import type { ReactNode } from "react";
import type { Metadata } from "next";
import { AdminRouteGuard } from "@/components/admin/AdminRouteGuard";
import { AdminShell } from "@/components/admin/AdminShell";

// The guard renders nothing until the signed-in staff member is known, so this
// segment can't be validated for instant navigation.
export const instant = false;

/**
 * Staff tabs read "Disputes · Admin | Scrowpoint"; each page's layout sets the
 * first part. Staff pages are never listed by search engines.
 */
export const metadata: Metadata = {
  title: { template: "%s · Admin | Scrowpoint", default: "Admin" },
  robots: { index: false, follow: false },
};

/** Every staff page: the guard, then the staff top bar, nav and content width. */
export default function AdminRoutesLayout({ children }: { children: ReactNode }) {
  return (
    <AdminRouteGuard>
      <AdminShell>{children}</AdminShell>
    </AdminRouteGuard>
  );
}
