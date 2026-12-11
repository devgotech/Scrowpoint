"use client";

import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { IdentityDesk } from "@/components/admin/identity/IdentityDesk";
import { useAuth } from "@/components/providers/AuthContext";

/**
 * Route: /admin/identity — the identity review desk: ID checks, account
 * recoveries, businesses and payout accounts waiting for a person, and
 * "Find a person" (admins only).
 */
export default function AdminIdentityPage() {
  const { isAdmin } = useAuth();

  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <AdminPageHeading title="Identity" />
        <p className="text-sm text-ink-medium">Identity reviews are for admins.</p>
      </div>
    );
  }

  return <IdentityDesk />;
}
