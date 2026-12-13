"use client";

import React, { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, LogIn, Package, ShieldCheck, Store, User } from "lucide-react";
import { useAuth } from "@/components/providers/AuthContext";
import { useAccountActivity } from "@/components/providers/useAccountActivity";
import { cn } from "@/lib/utils";
import { hidesBottomBar } from "@/lib/app-chrome";
import { isWaitlistMode } from "@/lib/launch-mode";

/**
 * The bottom bar on phones (R2), under 768px.
 *
 * - Signed in: Market, Orders (with the number open), Selling, Account.
 * - Signed out after launch: Market, Trust, Sign in.
 * - Signed out before launch: nothing (those pages only lead to the waitlist).
 *
 * The current tab has aria-current="page". A spacer the same height sits in
 * the page flow, so the bar never covers the end of the page or its footer.
 * Hidden on sign-in, checkout, the escrow room and admin (lib/app-chrome.ts).
 */

export interface MobileBottomNavProps {
  className?: string;
  /** Overrides the live open-trade count (previews and tests). */
  activeEscrowTradesCount?: number;
  onNavigate?: (href: string) => void;
  activePath?: string;
}

const noop = () => () => {};

/** False while hydrating, so the first client render matches the server's. */
function useHydrated() {
  return useSyncExternalStore(noop, () => true, () => false);
}

export function MobileBottomNav({ className, activeEscrowTradesCount, onNavigate, activePath }: MobileBottomNavProps) {
  const routerPathname = usePathname();
  const currentPath = activePath || routerPathname || "/";
  const { isAuthenticated, user, isAdmin, isMediator, isSupport } = useAuth();
  const { openTrades } = useAccountActivity();
  const signedIn = Boolean(isAuthenticated && user);
  const isStaff = isAdmin || isMediator || isSupport;
  const openCount = signedIn ? (activeEscrowTradesCount ?? openTrades.length) : 0;

  const under = (...roots: string[]) => roots.some((root) => currentPath === root || currentPath.startsWith(`${root}/`));

  const items = signedIn
    ? [
        { label: "Market", icon: Store, href: "/marketplace", active: currentPath === "/" || under("/marketplace", "/gadget") },
        { label: "Orders", icon: Package, href: "/escrow", active: under("/escrow", "/checkout"), count: openCount },
        ...(isStaff
          ? [{ label: "Desk", icon: LayoutDashboard, href: isSupport ? "/admin/support" : isMediator ? "/admin/disputes" : "/admin", active: under("/admin") }]
          : [{ label: "Selling", icon: LayoutDashboard, href: "/seller/dashboard", active: under("/seller") }]),
        { label: "Account", icon: User, href: "/settings/profile", active: under("/settings", "/notifications", "/saved", "/verify-identity") },
      ]
    : [
        { label: "Market", icon: Store, href: "/marketplace", active: currentPath === "/" || under("/marketplace", "/gadget") },
        { label: "Trust", icon: ShieldCheck, href: "/trust-and-safety", active: under("/trust-and-safety", "/legal") },
        { label: "Sign in", icon: LogIn, href: "/login", active: under("/login", "/register") },
      ];

  // The saved sign-in can change before this Suspense boundary hydrates, which
  // used to make the server and client render different tabs.
  const hydrated = useHydrated();
  if (!hydrated) return null;
  if (!activePath && hidesBottomBar(routerPathname)) return null;
  if (!signedIn && isWaitlistMode()) return null;

  return (
    <>
      <div aria-hidden="true" className="h-[calc(4rem+env(safe-area-inset-bottom))] shrink-0 md:hidden" />
      <nav
        aria-label="Main"
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 border-t border-ink-faint bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden",
          className,
        )}
      >
        <ul className="flex h-16 items-stretch px-1">
          {items.map((item) => {
            const Icon = item.icon;
            const count = "count" in item ? item.count ?? 0 : 0;
            return (
              <li key={item.label} className="flex flex-1">
                <Link
                  href={item.href}
                  prefetch={false}
                  onClick={() => onNavigate?.(item.href)}
                  aria-current={item.active ? "page" : undefined}
                  className={cn(
                    "relative flex flex-1 flex-col items-center justify-center gap-1 rounded-ui transition-colors duration-200 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink",
                    item.active ? "text-ink" : "text-ink-medium hover:text-ink",
                  )}
                >
                  <span className="relative">
                    <Icon className={cn("size-[22px]", item.active && "stroke-[2.4]")} aria-hidden="true" />
                    {count > 0 && (
                      <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-ink px-1 font-mono text-[10px] font-bold text-surface">
                        {count > 9 ? "9+" : count}
                        <span className="sr-only"> open</span>
                      </span>
                    )}
                  </span>
                  <span className={cn("font-secondary text-xs leading-none", item.active ? "font-semibold" : "font-medium")}>{item.label}</span>
                  {item.active && <span aria-hidden="true" className="absolute top-0 h-0.5 w-8 rounded-full bg-ink" />}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}

export default MobileBottomNav;
