"use client";

import React from "react";
import { AuthHeader } from "@/components/auth/AuthHeader";
import { AuthForm } from "@/components/auth/AuthForm";
import { MinimalistAuthFooter } from "@/components/footers";

/**
 * Screen 5: Authentication Entry - Login (Phase 2 §1)
 * Route: app/(auth)/login/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Deep Carbon Ink (#111113)
 */

export interface LoginPageProps {
  onSuccess?: () => void;
  onNavigateRegister?: () => void;
  onNavigateForgotPassword?: (email?: string) => void;
  onNavigateHome?: () => void;
}

export default function LoginPage({
  onSuccess,
  onNavigateForgotPassword,
  onNavigateHome,
}: LoginPageProps) {
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col justify-between antialiased font-secondary selection:bg-accent-orange selection:text-white">
      <AuthHeader onNavigateHome={onNavigateHome} />

      {/* Main Card */}
      <div className="my-auto py-8 px-4 sm:px-6">
        <AuthForm
          mode="login"
          onSubmitSuccess={onSuccess}
          onForgotPasswordClick={onNavigateForgotPassword}
        />
      </div>

      <MinimalistAuthFooter />
    </div>
  );
}
