"use client";

import { useState } from "react";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { MediatorInvitationPanel } from "@/components/admin/MediatorInvitationPanel";
import { StaffManagementPanel } from "@/components/admin/StaffManagementPanel";
import { useAuth } from "@/components/providers/AuthContext";

/** Route: /admin/staff — invite staff and turn their access on or off (admins only). */
export default function AdminStaffPage() {
  const { isAdmin } = useAuth();
  // Bumped after each invitation so the staff list reloads and shows it.
  const [staffRefresh, setStaffRefresh] = useState(0);

  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <AdminPageHeading title="Staff" />
        <p className="text-sm text-ink-medium">Managing staff is for admins.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <AdminPageHeading
        title="Staff"
        description="Admins, senior mediators, mediators and support agents, and the invitations waiting to be accepted."
      />
      <MediatorInvitationPanel onInvited={() => setStaffRefresh((n) => n + 1)} />
      <StaffManagementPanel refreshKey={staffRefresh} />
    </div>
  );
}
