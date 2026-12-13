"use client";

import { SupportInbox } from "@/components/admin/support-inbox/SupportInbox";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { useAuth } from "@/components/providers/AuthContext";

/** Route: /admin/support — the support desk (admins and support agents). */
export default function AdminSupportPage() {
  const { isAdmin, isSupport } = useAuth();
  return (
    <div className="space-y-6">
      <AdminPageHeading
        title={isAdmin ? "Support" : "Support desk"}
        description="Chats from the support button. Your replies show in their chat and are emailed to them."
      />
      {isAdmin || isSupport ? (
        <SupportInbox />
      ) : (
        <p className="text-sm text-ink-medium">The support desk is for admins and support agents.</p>
      )}
    </div>
  );
}
