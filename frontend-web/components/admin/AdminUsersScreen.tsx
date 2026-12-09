"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { UserManagement } from "@/components/admin/UserManagement";
import { useAuth } from "@/components/providers/AuthContext";

/** The /admin/users screen: find, suspend and reinstate customer accounts (admins only). */
export function AdminUsersScreen() {
  const { isAdmin } = useAuth();
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased">
      <Navbar />
      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-6">
          <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em]">
            <Link href="/admin/dashboard" className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Admin</span>
            </Link>
            <span aria-hidden="true" className="text-ink/25">/</span>
            <span className="font-bold text-ink">Users</span>
          </div>
          {isAdmin ? (
            <UserManagement />
          ) : (
            <p className="text-sm text-ink/70">Managing customer accounts is for admins.</p>
          )}
        </div>
      </main>
      <DashboardUtilityBar />
    </div>
  );
}
