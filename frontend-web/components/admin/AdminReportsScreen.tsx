"use client";

import { ReportsQueue } from "@/components/admin/ReportsQueue";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { useAuth } from "@/components/providers/AuthContext";

/** The /admin/reports screen: user reports about listings and accounts (admins only). */
export function AdminReportsScreen() {
  const { isAdmin } = useAuth();
  return (
    <div className="space-y-6">
      <AdminPageHeading title="Reports" description="Listings, accounts and reviews people reported." />
      {isAdmin ? <ReportsQueue /> : <p className="text-sm text-ink-medium">Handling reports is for admins.</p>}
    </div>
  );
}
