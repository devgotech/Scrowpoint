import type { ReactNode } from "react";
import { AdminRouteGuard } from "@/components/admin/AdminRouteGuard";
import { AdminShell } from "@/components/admin/AdminShell";

// The guard renders nothing until the signed-in staff member is known, so this
// segment can't be validated for instant navigation.
export const instant = false;

/** Every staff page: the guard, then the staff top bar, nav and content width. */
export default function AdminRoutesLayout({ children }: { children: ReactNode }) {
  return (
    <AdminRouteGuard>
      <AdminShell>{children}</AdminShell>
    </AdminRouteGuard>
  );
}
