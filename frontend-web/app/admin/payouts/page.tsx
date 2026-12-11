"use client";

import { PayoutQueue } from "@/components/admin/PayoutQueue";
import { ReturnCostsQueue } from "@/components/admin/ReturnCostsQueue";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { useAuth } from "@/components/providers/AuthContext";

/** Route: /admin/payouts — payouts to sellers and refunds to buyers (admins only). */
export default function AdminPayoutsPage() {
  const { isAdmin } = useAuth();
  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <AdminPageHeading title="Payouts and refunds" />
        <p className="text-sm text-ink-medium">Payouts and refunds are for admins.</p>
      </div>
    );
  }
  return (
    <div className="space-y-8">
      <PayoutQueue />
      <ReturnCostsQueue canWaive />
    </div>
  );
}
