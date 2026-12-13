"use client";

import { CourierQueue } from "@/components/admin/CourierQueue";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { useAuth } from "@/components/providers/AuthContext";

/** Route: /admin/couriers — courier deliveries staff must deal with (admins only). */
export default function AdminCouriersPage() {
  const { isAdmin } = useAuth();
  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <AdminPageHeading title="Courier problems" />
        <p className="text-sm text-ink-medium">Couriers are for admins.</p>
      </div>
    );
  }
  return <CourierQueue />;
}
