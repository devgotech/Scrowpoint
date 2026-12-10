"use client";

import { UserManagement } from "@/components/admin/UserManagement";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { useAuth } from "@/components/providers/AuthContext";

/** The /admin/users screen: find, suspend and reinstate customer accounts (admins only). */
export function AdminUsersScreen() {
  const { isAdmin } = useAuth();
  return (
    <div className="space-y-6">
      <AdminPageHeading title="Users" description="Find, suspend and reinstate customer accounts." />
      {isAdmin ? (
        <UserManagement />
      ) : (
        <p className="text-sm text-ink-medium">Managing customer accounts is for admins.</p>
      )}
    </div>
  );
}
