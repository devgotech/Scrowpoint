import type { Metadata } from "next";
import { AdminUsersScreen } from "@/components/admin/AdminUsersScreen";

// The admin guard renders nothing until the signed-in admin is known, so this
// segment can't be validated for instant navigation.
export const instant = false;

export const metadata: Metadata = { title: "Users" };

/** Route: /admin/users — find, suspend and reinstate customer accounts (admins only). */
export default function AdminUsersPage() {
  return <AdminUsersScreen />;
}
