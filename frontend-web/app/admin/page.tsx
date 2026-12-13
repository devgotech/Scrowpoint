"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AdminOverview } from "@/components/admin/dashboard/AdminOverview";
import { useAuth } from "@/components/providers/AuthContext";

/**
 * Route: /admin — the overview dashboard (admins). Mediators only work on
 * disputes, so they go straight to /admin/disputes; support agents are kept
 * on the support desk by AdminRouteGuard.
 */
export default function AdminOverviewPage() {
  const router = useRouter();
  const { isAdmin, isMediator } = useAuth();
  const toDisputes = !isAdmin && isMediator;

  useEffect(() => {
    if (toDisputes) router.replace("/admin/disputes");
  }, [toDisputes, router]);

  if (!isAdmin) return null;

  return <AdminOverview />;
}
