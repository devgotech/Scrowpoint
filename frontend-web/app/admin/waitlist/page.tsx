"use client";

import { useAuth } from "@/components/providers/AuthContext";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { WaitlistScreen } from "@/components/admin/waitlist/WaitlistScreen";

/** Route: /admin/waitlist — everyone on the waitlist, with a CSV download (admins only). */
export default function AdminWaitlistPage() {
  const { isAdmin } = useAuth();
  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <AdminPageHeading title="Waitlist" />
        <p className="text-sm text-ink-medium">The waitlist is for admins.</p>
      </div>
    );
  }
  return <WaitlistScreen />;
}
