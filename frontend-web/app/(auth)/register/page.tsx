"use client";

import React from "react";
import { AuthHeader } from "@/components/auth/AuthHeader";
import { AuthForm } from "@/components/auth/AuthForm";
import { MinimalistAuthFooter } from "@/components/footers";

/**
 * Screen 5 (Variant): Authentication Entry - Register (Phase 2 §1)
 * Route: app/(auth)/register/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Deep Carbon Ink (#111113)
 */

export interface RegisterPageProps {
  onSuccess?: () => void;
  onNavigateLogin?: () => void;
  onNavigateHome?: () => void;
}

export default function RegisterPage({
  onSuccess,
  onNavigateHome,
}: RegisterPageProps) {
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col justify-between antialiased font-secondary selection:bg-accent-orange selection:text-white">
      <AuthHeader onNavigateHome={onNavigateHome} />

      {/* Main Card */}
      <div className="my-auto py-8 px-4 sm:px-6">
        <AuthForm mode="register" onSubmitSuccess={onSuccess} />
      </div>

      <MinimalistAuthFooter />
    </div>
  );
}
