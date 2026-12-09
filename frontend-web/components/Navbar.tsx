"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  Heart,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  PlusCircle,
  Shield,
  ShieldAlert,
  ShieldCheck,
  User,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/components/providers/AuthContext";
import { announceActivityChanged, useAccountActivity } from "@/components/providers/useAccountActivity";
import { cn } from "@/lib/utils";
import { activityApi, notificationLink, type ActivityNotificationDTO } from "@/lib/api";
import { homeHref, isWaitlistMode } from "@/lib/launch-mode";

/**
 * Navbar Component for Scrowpoint — Design Variation 7.
 *
 * Matches Variation 7 Specification:
 * - Warm Editorial Paper canvas (`#F8F7F4`) with `1px solid rgba(17, 17, 19, 0.12)` hairline border.
 * - Bold architectural wordmark: `SCROWPOINT.` (`font-size: 1.5rem; font-weight: 800; letter-spacing: -0.05em`).
 * - Navigation links: `.nav-link` (`0.8rem`, `font-weight: 500`, `uppercase`, `letter-spacing: 0.05em`).
 * - Primary CTA: `.btn-primary` (`background: #111113; color: #FFF; padding: 0.75rem 1.5rem; border-radius: 999px; font-size: 0.85rem`).
 */

export interface NavbarProps {
  className?: string;
  /** Overrides the live unread count (previews and tests). */
  unreadNotificationsCount?: number;
  onNavigate?: (href: string) => void;
  activePath?: string;
}

/** "5m ago" style label for notification times. */
function timeAgo(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

export function Navbar({
  className,
  unreadNotificationsCount: unreadOverride,
  onNavigate,
  activePath,
}: NavbarProps) {
  const routerPathname = usePathname();
  const currentPath = activePath || routerPathname || "/";

  const { user, isAuthenticated, isAdmin, isMediator, isSupport, isKYCVerified, kycTier, logout } = useAuth();
  const activity = useAccountActivity();
  const router = useRouter();
  // A notice opens what it's about (an order's escrow room, say) and is
  // marked read.
  const openNotification = (n: ActivityNotificationDTO) => {
    if (!n.isRead) {
      void activityApi.markNotificationRead(n.id).then(announceActivityChanged);
    }
    const link = notificationLink(n);
    if (!link) return;
    setIsNotificationsOpen(false);
    if (onNavigate) onNavigate(link);
    else router.push(link);
  };
  const unreadNotificationsCount = unreadOverride ?? activity.unreadCount;
  const recentNotifications = activity.notifications.slice(0, 3);
  const openTradeCount = activity.openTrades.length;
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const isProfileActive =
    currentPath === "/settings/profile" || currentPath.startsWith("/settings");
  const isDashboardActive =
    currentPath === "/seller/dashboard" || currentPath === "/dashboard";
  const isPostGadgetActive =
    currentPath === "/seller/post-gadget" || currentPath === "/post-gadget";
  const isWalletActive =
    currentPath === "/seller/wallet" || currentPath.startsWith("/seller/wallet");
  const isEscrowActive = currentPath.startsWith("/escrow");
  const isSavedActive = currentPath.startsWith("/saved");
  const isKYCActive =
    currentPath.startsWith("/verify-identity") || currentPath.startsWith("/kyc");
  const isAdminActive = currentPath.startsWith("/admin");

  const navLinks = [
    { href: "/marketplace", label: "Marketplace", active: currentPath === "/marketplace" },
    { href: "/trust-and-safety", label: "Trust & Safety", active: currentPath === "/trust-and-safety" },
    { href: "/pricing", label: "Calculator", active: currentPath === "/pricing" },
    ...(isAuthenticated && user
      ? [{ href: "/seller/dashboard", label: "Seller Hub", active: isDashboardActive }]
      : []),
    { href: "/waitlist", label: "Waitlist", active: currentPath === "/waitlist", boxed: true },
  ];

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
      if (
        notificationsRef.current &&
        !notificationsRef.current.contains(event.target as Node)
      ) {
        setIsNotificationsOpen(false);
      }
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const getInitials = (name?: string) => {
    if (!name) return "SP";
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  };

  return (
    <header
      className={cn(
        "sticky top-0 z-40 w-full border-b border-ink-faint bg-paper/95 backdrop-blur-md",
        className
      )}
    >
      <div className="mx-auto flex h-20 max-w-[1600px] items-center justify-between px-4 sm:px-8">
        {/* Left: Variation 7 Wordmark */}
        <Link
          href={isAuthenticated ? "/" : homeHref()}
          onClick={() => onNavigate?.("/")}
          className="font-primary text-2xl font-extrabold tracking-[-0.05em] text-ink select-none hover:opacity-80 transition-opacity"
        >
          SCROWPOINT<span className="text-accent-orange">.</span>
        </Link>

        {/* Center: full links on wide screens (xl+). Between 768px and 1280px they
            collapse into a Menu dropdown so labels never wrap; below 768px the
            MobileBottomNav takes over. */}
        <nav className="hidden xl:flex items-center gap-6 2xl:gap-8 nav-link whitespace-nowrap">
          {navLinks.map((link) =>
            link.boxed ? (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => onNavigate?.(link.href)}
                className={cn(
                  "px-3 py-1.5 border border-ink/15 bg-white/80 hover:bg-surface hover:border-ink/40 transition-colors duration-200",
                  link.active ? "border-ink bg-ink text-white" : "text-ink"
                )}
              >
                {link.label}
              </Link>
            ) : (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => onNavigate?.(link.href)}
                className={cn(
                  "transition-colors duration-200",
                  link.active ? "text-accent-orange font-semibold" : "text-ink/80 hover:text-ink"
                )}
              >
                {link.label}
              </Link>
            )
          )}
        </nav>

        <div ref={menuRef} className="relative hidden md:block xl:hidden mr-auto ml-6">
          <button
            type="button"
            onClick={() => setIsMenuOpen((open) => !open)}
            aria-expanded={isMenuOpen}
            aria-haspopup="true"
            className="nav-link inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 border border-ink/15 bg-white/80 text-ink hover:border-ink/40 transition-colors duration-200"
          >
            <Menu className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Menu</span>
            <ChevronDown
              className={cn("h-3.5 w-3.5 transition-transform duration-200", isMenuOpen && "rotate-180")}
              aria-hidden="true"
            />
          </button>
          {isMenuOpen && (
            <div className="absolute left-0 top-full mt-2 w-56 border border-ink-faint bg-surface py-1.5 shadow-lg rounded-card nav-link">
              {navLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => {
                    setIsMenuOpen(false);
                    onNavigate?.(link.href);
                  }}
                  className={cn(
                    "block px-4 py-2.5 transition-colors duration-200 hover:bg-paper",
                    link.active ? "text-accent-orange font-semibold" : "text-ink/80 hover:text-ink"
                  )}
                >
                  {link.label}
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Right Section: Guest vs Authenticated States */}
        <div className="flex items-center gap-3 md:gap-4">
          {isAuthenticated && user ? (
            /* AUTHENTICATED STATE */
            <>
              <Link href="/seller/post-gadget" className="hidden sm:block">
                <button
                  type="button"
                  className="btn-primary flex items-center gap-2 whitespace-nowrap !py-2.5 !px-5 text-[0.8rem]"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  <span>Sell Gadget</span>
                </button>
              </Link>

              {/* Notification Bell Dropdown */}
              <div className="relative" ref={notificationsRef}>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
                  aria-label="Notifications"
                  className="relative h-9 w-9 text-ink/70 hover:text-ink"
                >
                  <Bell className="h-5 w-5" />
                  {unreadNotificationsCount > 0 && (
                    <span className="absolute top-1.5 right-1.5 flex h-2 w-2 rounded-full bg-accent-orange" />
                  )}
                </Button>

                {isNotificationsOpen && (
                  <div className="absolute right-0 mt-2 w-80 border border-ink-faint bg-surface p-4 shadow-lg z-50 text-ink rounded-card">
                    <div className="flex items-center justify-between pb-3 border-b border-ink-faint">
                      <span className="font-primary font-bold text-sm">
                        Notifications
                      </span>
                      <span className="label">
                        {unreadNotificationsCount} unread
                      </span>
                    </div>
                    <div className="py-2 space-y-2 text-xs font-secondary">
                      {recentNotifications.length === 0 ? (
                        <div className="py-6 text-center space-y-1">
                          <Bell className="mx-auto h-5 w-5 text-ink/30" />
                          <p className="font-semibold text-ink">No notifications yet</p>
                          <p className="text-ink/60">
                            Updates on your trades, payouts and verification will show here.
                          </p>
                        </div>
                      ) : (
                        recentNotifications.map((n) => (
                          <div
                            key={n.id}
                            role={notificationLink(n) ? "link" : undefined}
                            tabIndex={notificationLink(n) ? 0 : undefined}
                            onClick={() => openNotification(n)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") openNotification(n);
                            }}
                            className={cn(
                              "p-2.5 rounded-card",
                              notificationLink(n) && "cursor-pointer",
                              n.isRead ? "hover:bg-paper transition-colors" : "bg-paper border border-ink-faint"
                            )}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="font-semibold text-ink truncate">{n.title}</span>
                              <span className="text-caption text-ink/60 font-mono shrink-0">
                                {timeAgo(n.createdAt)}
                              </span>
                            </div>
                            <p className="text-ink/70 line-clamp-2">{n.message}</p>
                          </div>
                        ))
                      )}
                    </div>
                    <div className="pt-2 border-t border-ink-faint text-center">
                      <Link
                        href="/notifications"
                        onClick={(e) => {
                          setIsNotificationsOpen(false);
                          if (onNavigate) {
                            e.preventDefault();
                            onNavigate("/notifications");
                          }
                        }}
                        className="text-xs font-semibold text-ink/70 hover:text-ink"
                      >
                        View all activity
                      </Link>
                    </div>
                  </div>
                )}
              </div>

              {/* User Avatar & Dropdown */}
              <div className="relative" ref={dropdownRef}>
                <button
                  type="button"
                  onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                  title="Profile & Account Menu"
                  aria-label="Open profile dropdown"
                  className={cn(
                    "flex items-center gap-1.5 rounded-full p-0.5 hover:ring-2 hover:ring-ink/20 focus:outline-none focus:ring-2 focus:ring-ink transition-all cursor-pointer",
                    isProfileActive && "ring-2 ring-ink ring-offset-2 ring-offset-paper"
                  )}
                  aria-expanded={isDropdownOpen}
                >
                  <Avatar className="h-9 w-9 border border-ink/20">
                    {user.avatarUrl && (
                      <AvatarImage src={user.avatarUrl} alt={user.name} />
                    )}
                    <AvatarFallback>{getInitials(user.name)}</AvatarFallback>
                  </Avatar>
                  <ChevronDown
                    className={cn(
                      "hidden sm:block h-3.5 w-3.5 text-ink/60 transition-transform duration-200",
                      isDropdownOpen && "rotate-180"
                    )}
                  />
                </button>

                {isDropdownOpen && (
                  <div className="absolute right-0 mt-2 w-72 border border-ink-faint bg-surface p-2 shadow-xl z-50 text-ink rounded-card">
                    <Link
                      href="/settings/profile"
                      onClick={() => {
                        setIsDropdownOpen(false);
                        onNavigate?.("/settings/profile");
                      }}
                      className={cn(
                        "block px-3 py-2.5 border-b border-ink-faint transition-colors group mb-1",
                        isProfileActive
                          ? "bg-paper"
                          : "hover:bg-paper"
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <p className="font-primary font-bold text-sm truncate text-ink">
                          {user.name || "Authenticated Trader"}
                        </p>
                        <span className="font-mono text-caption font-semibold px-1.5 py-0.5 bg-ink text-white">
                          {isProfileActive ? "Current" : "Manage →"}
                        </span>
                      </div>
                      <p className="text-xs text-ink/60 truncate font-mono mt-0.5">
                        {user.email}
                      </p>

                      <div className="mt-2 flex items-center gap-2">
                        {isKYCVerified ? (
                          <Badge variant="trust" className="gap-1 text-meta py-0 font-mono tracking-wider">
                            <ShieldCheck className="h-3 w-3 text-trust" />
                            <span>KYC Verified</span>
                          </Badge>
                        ) : kycTier === "manual_review_required" ? (
                          <Badge variant="warning" className="gap-1 text-meta py-0 font-mono tracking-wider">
                            <ShieldAlert className="h-3 w-3 text-state-warning" />
                            <span>In Manual Review</span>
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="gap-1 text-meta py-0 font-mono tracking-wider">
                            <Shield className="h-3 w-3 text-ink/60" />
                            <span>KYC Pending</span>
                          </Badge>
                        )}
                      </div>
                    </Link>

                    <div className="py-1 space-y-0.5">
                      <Link
                        href="/settings/profile"
                        onClick={() => {
                          setIsDropdownOpen(false);
                          onNavigate?.("/settings/profile");
                        }}
                        className={cn(
                          "flex items-center justify-between px-3 py-2 text-sm transition-colors",
                          isProfileActive
                            ? "bg-ink text-white font-semibold"
                            : "text-ink hover:bg-paper font-medium"
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <User className="h-4 w-4" />
                          <span>Profile &amp; Settings</span>
                        </div>
                      </Link>

                      <Link
                        href="/seller/dashboard"
                        onClick={() => {
                          setIsDropdownOpen(false);
                          onNavigate?.("/seller/dashboard");
                        }}
                        className={cn(
                          "flex items-center justify-between px-3 py-2 text-sm transition-colors",
                          isDashboardActive
                            ? "bg-ink text-white font-semibold"
                            : "text-ink hover:bg-paper font-medium"
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <LayoutDashboard className="h-4 w-4" />
                          <span>Trades Dashboard</span>
                        </div>
                      </Link>

                      <Link
                        href="/seller/post-gadget"
                        onClick={() => {
                          setIsDropdownOpen(false);
                          onNavigate?.("/seller/post-gadget");
                        }}
                        className={cn(
                          "flex items-center justify-between px-3 py-2 text-sm transition-colors",
                          isPostGadgetActive
                            ? "bg-ink text-white font-semibold"
                            : "text-ink hover:bg-paper font-medium"
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <PlusCircle className="h-4 w-4 text-accent-orange" />
                          <span>Post New Gadget</span>
                        </div>
                      </Link>

                      <Link
                        href="/seller/wallet"
                        onClick={() => {
                          setIsDropdownOpen(false);
                          onNavigate?.("/seller/wallet");
                        }}
                        className={cn(
                          "flex items-center justify-between px-3 py-2 text-sm transition-colors",
                          isWalletActive
                            ? "bg-ink text-white font-semibold"
                            : "text-ink hover:bg-paper font-medium"
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <Wallet className="h-4 w-4" />
                          <span>Wallet &amp; Payouts</span>
                        </div>
                      </Link>

                      <Link
                        href="/escrow"
                        onClick={() => {
                          setIsDropdownOpen(false);
                          onNavigate?.("/escrow");
                        }}
                        className={cn(
                          "flex items-center justify-between px-3 py-2 text-sm transition-colors",
                          isEscrowActive
                            ? "bg-ink text-white font-semibold"
                            : "text-ink hover:bg-paper font-medium"
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <Lock className="h-4 w-4" />
                          <span>My Escrow Trades</span>
                        </div>
                        {openTradeCount > 0 && (
                          <span className="font-mono text-caption">{openTradeCount} open</span>
                        )}
                      </Link>

                      <Link
                        href="/saved"
                        onClick={() => {
                          setIsDropdownOpen(false);
                          onNavigate?.("/saved");
                        }}
                        className={cn(
                          "flex items-center justify-between px-3 py-2 text-sm transition-colors",
                          isSavedActive
                            ? "bg-ink text-white font-semibold"
                            : "text-ink hover:bg-paper font-medium"
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <Heart className="h-4 w-4" />
                          <span>Saved items</span>
                        </div>
                      </Link>

                      <Link
                        href="/verify-identity"
                        onClick={() => {
                          setIsDropdownOpen(false);
                          onNavigate?.("/verify-identity");
                        }}
                        className={cn(
                          "flex items-center justify-between px-3 py-2 text-sm transition-colors",
                          isKYCActive
                            ? "bg-ink text-white font-semibold"
                            : "text-ink hover:bg-paper font-medium"
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Identity Verification</span>
                        </div>
                      </Link>

                      {(isAdmin || isMediator || isSupport) && (
                        <Link
                          href={isSupport ? "/admin/support" : "/admin/dashboard"}
                          onClick={() => {
                            setIsDropdownOpen(false);
                            onNavigate?.(isSupport ? "/admin/support" : "/admin/dashboard");
                          }}
                          className={cn(
                            "flex items-center justify-between px-3 py-2 text-sm transition-colors",
                            isAdminActive
                              ? "bg-ink text-white font-semibold"
                              : "bg-state-warning/15 text-state-warning-strong hover:bg-state-warning/25 font-semibold"
                          )}
                        >
                          <div className="flex items-center gap-2.5">
                            <ShieldAlert className="h-4 w-4 text-state-warning" />
                            <span>{isSupport ? "Support Desk" : isMediator ? "Mediation Desk" : "Admin Dispute Portal"}</span>
                          </div>
                        </Link>
                      )}
                    </div>

                    <div className="pt-1 border-t border-ink-faint">
                      <button
                        type="button"
                        onClick={async () => {
                          setIsDropdownOpen(false);
                          await logout();
                        }}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-sm text-state-error-strong hover:bg-state-error/10 transition-colors"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>Log out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            /* GUEST STATE — Variation 7 Pill "Sign In" Button */
            <div className="flex items-center gap-3">
              <Link
                href={isWaitlistMode() ? "/waitlist" : "/register"}
                className="hidden sm:inline-block nav-link text-ink/70 hover:text-ink transition-colors"
              >
                {isWaitlistMode() ? "Join waitlist" : "Register"}
              </Link>
              <Link href="/login">
                <button
                  type="button"
                  className="btn-primary !py-3 !px-6 text-[0.85rem]"
                >
                  Sign In
                </button>
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export default Navbar;
