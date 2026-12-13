"use client";

import { AuditLogScreen } from "@/components/admin/AuditLogScreen";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { useAuth } from "@/components/providers/AuthContext";

/** Route: /admin/audit — who did what with money and access (admins only). */
export default function AdminAuditPage() {
  const { isAdmin } = useAuth();
  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <AdminPageHeading title="Audit log" />
        <p className="text-sm text-ink-medium">The audit log is for admins.</p>
      </div>
    );
  }
  return <AuditLogScreen />;
}
