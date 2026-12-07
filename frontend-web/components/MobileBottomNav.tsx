"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Lock, Package, ShieldCheck, User } from "lucide-react";
import { useAuth } from "@/components/providers/AuthContext";
import { useAccountActivity } from "@/components/providers/useAccountActivity";
import { cn } from "@/lib/utils";
import { hidesBottomBar } from "@/lib/app-chrome";

/**
 * MobileBottomNav Component for Scrowpoint.
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Fixed to the bottom of the viewport: `fixed bottom-0 z-40 w-full`.
 * - Visible ONLY on screens under 768px: `md:hidden`.
 * - Background: `bg-slate-50/95 backdrop-blur-md border-t border-slate-200`.
 * - Exact height: `h-16`.
 * - Reconciled Routes:
 *   1. Marketplace: /marketplace
 *   2. Trust & Safety: /trust-and-safety
 *   3. My Escrow: /escrow (badge = open trades; none for guests)
 *   4. Seller Hub: /seller/dashboard
 *   5. Profile: /settings/profile
 * - Active State Indication + touch targets >= 44px.
 */

export interface MobileBottomNavProps {
  className?: string;
  /** Overrides the live open-trade count (previews and tests). */
  activeEscrowTradesCount?: number;
  onNavigate?: (href: string) => void;
  activePath?: string;
}

export function MobileBottomNav({
  className,
  activeEscrowTradesCount,
  onNavigate,
  activePath,
}: MobileBottomNavProps) {
  const routerPathname = usePathname();
  const currentPath = activePath || routerPathname || "/";
  const { isAuthenticated } = useAuth();
  const { openTrades } = useAccountActivity();
  const escrowBadge = isAuthenticated ? activeEscrowTradesCount ?? openTrades.length : 0;

  const navItems = [
    {
      label: "Market",
      icon: Home,
      href: "/marketplace",
      isActive: currentPath === "/" || currentPath.startsWith("/marketplace") || currentPath.startsWith("/gadget"),
      show: true,
    },
    {
      label: "Trust Hub",
      icon: ShieldCheck,
      href: "/trust-and-safety",
      isActive: currentPath.startsWith("/trust-and-safety") || currentPath.startsWith("/legal"),
      show: true,
    },
    {
      label: "Escrow",
      icon: Lock,
      href: "/escrow",
      isActive: currentPath.startsWith("/escrow") || currentPath.startsWith("/checkout"),
      badgeCount: escrowBadge,
      show: true,
    },
    {
      label: "Seller Hub",
      icon: Package,
      href: "/seller/dashboard",
      isActive: currentPath.startsWith("/seller"),
      show: isAuthenticated,
    },
    {
      label: "Profile",
      icon: User,
      href: "/settings/profile",
      isActive:
        currentPath.startsWith("/settings") ||
        currentPath.startsWith("/notifications") ||
        currentPath === "/login" ||
        currentPath === "/register" ||
        currentPath.startsWith("/verify-identity"),
      show: true,
    },
  ].filter((item) => item.show);

  // Hidden on landing, sign-in, payment and admin screens (lib/app-chrome.ts).
  if (!activePath && hidesBottomBar(routerPathname)) return null;

  return (
    <nav
      aria-label="Mobile Navigation"
      className={cn(
        "fixed bottom-0 left-0 right-0 z-40 flex h-16 w-full items-center justify-around border-t border-ink-faint bg-paper/95 backdrop-blur-md md:hidden px-1 pb-safe",
        className
      )}
    >
      {navItems.map((item) => {
        const Icon = item.icon;
        const isActive = item.isActive;

        return (
          <Link
            key={item.label}
            href={item.href}
            prefetch={false}
            onClick={() => {
              if (onNavigate) {
                onNavigate(item.href);
              }
            }}
            className={cn(
              "relative flex flex-1 flex-col items-center justify-center py-1 transition-colors duration-200 ease-out select-none min-h-[44px]",
              isActive
                ? "text-ink font-bold"
                : "text-ink/55 hover:text-ink"
            )}
          >
            <div className="relative">
              <Icon className="h-5 w-5" />
              {item.badgeCount && item.badgeCount > 0 ? (
                <span
                  aria-label={`${item.badgeCount} open escrow ${item.badgeCount === 1 ? "trade" : "trades"}`}
                  className="absolute -top-1.5 -right-2 flex h-4 min-w-4 px-0.5 items-center justify-center rounded-full bg-trust text-micro font-mono font-bold text-ink"
                >
                  {item.badgeCount > 9 ? "9+" : item.badgeCount}
                </span>
              ) : null}
            </div>

            <span className="mt-1 text-caption font-primary uppercase tracking-[0.06em] leading-none">
              {item.label}
            </span>

            {/* Active Indicator Bar */}
            {isActive && (
              <span className="absolute bottom-1 h-0.5 w-6 rounded-full bg-accent-orange" />
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export default MobileBottomNav;
