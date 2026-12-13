"use client";

import React from "react";
import { Navbar } from "@/components/Navbar";
import { ButtonLink } from "@/components/ui/button";
import { useAuth } from "@/components/providers/AuthContext";

/**
 * Selling pages (the seller hub, new listings, wallet). Staff accounts
 * moderate the marketplace, so they can't sell or be paid out: the server
 * refuses, and here they see why instead of the page.
 */
export default function SellerLayout({ children }: { children: React.ReactNode }) {
  const { isStaff, isAdmin, isSupport } = useAuth();
  if (!isStaff) return <>{children}</>;
  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />
      <main className="mx-auto w-full max-w-xl flex-1 space-y-4 px-4 py-16 text-center sm:px-8">
        <h1 className="font-primary text-2xl font-semibold tracking-[-0.03em]">Staff accounts can&apos;t sell</h1>
        <p className="text-ink-medium">Staff accounts can&apos;t buy or sell. To trade, use a personal account.</p>
        <ButtonLink href={isAdmin ? "/admin" : isSupport ? "/admin/support" : "/admin/disputes"} variant="secondary">
          Back to your desk
        </ButtonLink>
      </main>
    </div>
  );
}
