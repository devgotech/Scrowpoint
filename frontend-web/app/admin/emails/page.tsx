"use client";

import { EmailStatsScreen } from "@/components/admin/EmailStatsScreen";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { useAuth } from "@/components/providers/AuthContext";

/** Route: /admin/emails — email delivery, bounces and blocked addresses (admins only). */
export default function AdminEmailsPage() {
  const { isAdmin } = useAuth();
  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <AdminPageHeading title="Emails" />
        <p className="text-sm text-ink-medium">Email statistics are for admins.</p>
      </div>
    );
  }
  return <EmailStatsScreen />;
}
