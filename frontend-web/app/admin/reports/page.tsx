import type { Metadata } from "next";
import { AdminReportsScreen } from "@/components/admin/AdminReportsScreen";

// The admin guard renders nothing until the signed-in admin is known, so this
// segment can't be validated for instant navigation.
export const instant = false;

export const metadata: Metadata = { title: "Reports" };

/** Route: /admin/reports — user reports about listings and accounts (admins only). */
export default function AdminReportsPage() {
  return <AdminReportsScreen />;
}
