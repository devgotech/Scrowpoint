"use client";

import { CopyIconButton } from "@/components/ui/copy-button";
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Bell,
  ChevronDown,
  Heart,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plus,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useAuth } from "@/components/providers/AuthContext";
import { announceActivityChanged, useAccountActivity } from "@/components/providers/useAccountActivity";
import { cn } from "@/lib/utils";
import { activityApi, notificationLink, type ActivityNotificationDTO } from "@/lib/api";
import { homeHref, isWaitlistMode } from "@/lib/launch-mode";
import { useVerifyIdentityHref } from "@/lib/verifyLink";

/**
 * The site header (R2, context_docs/17_ui_redesign.md).
 *
 * 64px tall, like the waitlist. What it shows depends on who's looking:
 * - Before launch, signed out: the logo, "Join the waitlist" and "Sign in".
 *   Every other page would only bounce them back to the waitlist.
 * - After launch, signed out: Marketplace, Trust and safety, Fees, and sign in.
 *   On the home page (R5) instead: Marketplace, How it works (the money-flow
 *   section), Fees, "Sign in" and a "Sell a gadget" pill; on phones those sit
 *   behind one Menu button.
 * - Signed in: the same links, "Sell a gadget", notifications and the account
 *   menu. Staff get their desk instead of selling.
 *
 * Menus close on Escape and on a click outside, and return focus to their
 * button. Below 768px the bottom bar (MobileBottomNav) carries the links.
 *
 * variant="staff" is the slim top bar of the staff area (app/admin/layout.tsx):
 * the wordmark with a "Staff" tag, "View the site", notifications and the
 * account menu. No customer links; the staff nav sits under it.
 */

export interface NavbarProps {
  className?: string;
  /** Overrides the live unread count (previews and tests). */
  unreadNotificationsCount?: number;
  onNavigate?: (href: string) => void;
  activePath?: string;
  /** "staff": the top bar of the staff area. */
  variant?: "site" | "staff";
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

function initials(name?: string) {
  if (!name) return "SP";
  const parts = name.trim().split(/\s+/);
  return (parts.length >= 2 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase();
}

type Panel = "menu" | "notifications" | "account" | null;

/**
 * "/#how-it-works" is a jump within the home page: a plain <a>, because the
 * router's <Link> did not scroll to the section in testing (16.5, dev).
 */
const isAnchor = (href: string) => href.startsWith("/#");

const linkFocus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

export function Navbar({ className, unreadNotificationsCount: unreadOverride, onNavigate, activePath, variant = "site" }: NavbarProps) {
  const routerPathname = usePathname();
  const currentPath = activePath || routerPathname || "/";
  const router = useRouter();
  const { user, isAuthenticated, isAdmin, isMediator, isSupport, isKYCVerified, kycTier, logout } = useAuth();
  const activity = useAccountActivity();
  const verifyHref = useVerifyIdentityHref();

  const [open, setOpen] = useState<Panel>(null);
  const headerRef = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const notificationsButton = useRef<HTMLButtonElement>(null);
  const accountButton = useRef<HTMLButtonElement>(null);

  const signedIn = Boolean(isAuthenticated && user);
  const prelaunchGuest = !signedIn && isWaitlistMode();
  const isStaff = isAdmin || isMediator || isSupport;
  const staffBar = variant === "staff";
  // The home page's own nav for signed-out visitors (spec R5, section 1).
  const homeGuest = !signedIn && !prelaunchGuest && !staffBar && currentPath === "/";
  const staffDesk = isSupport
    ? { href: "/admin/support", label: "Support desk" }
    : isMediator
      ? { href: "/admin/disputes", label: "Disputes" }
      : { href: "/admin", label: "Admin" };

  const unread = unreadOverride ?? activity.unreadCount;
  const recentNotifications = activity.notifications.slice(0, 3);
  const openTradeCount = activity.openTrades.length;

  const isActive = (href: string) => currentPath === href || currentPath.startsWith(`${href}/`);

  const navLinks = prelaunchGuest || staffBar
    ? []
    : homeGuest
      ? [
          { href: "/marketplace", label: "Marketplace" },
          { href: "/#how-it-works", label: "How it works" },
          { href: "/pricing", label: "Fees" },
        ]
      : [
          { href: "/marketplace", label: "Marketplace" },
          { href: "/trust-and-safety", label: "Trust and safety" },
          { href: "/pricing", label: "Fees" },
        ];

  // Close on a click outside, and on Escape (returning focus to the button).
  useEffect(() => {
    if (!open) return;
    const button = { menu: menuButton, notifications: notificationsButton, account: accountButton }[open].current;
    const onPointer = (event: MouseEvent) => {
      const panel = document.getElementById(`nav-${open}`);
      const target = event.target as Node;
      if (panel?.contains(target) || button?.contains(target)) return;
      setOpen(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      button?.focus();
      setOpen(null);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = (panel: Exclude<Panel, null>) => setOpen((current) => (current === panel ? null : panel));
  const go = (href: string) => {
    // An <a> removed during its own click doesn't follow its href, so a jump
    // within the page closes the menu just after the click instead.
    if (isAnchor(href)) window.setTimeout(() => setOpen(null), 0);
    else setOpen(null);
    onNavigate?.(href);
  };

  const openNotification = (n: ActivityNotificationDTO) => {
    if (!n.isRead) void activityApi.markNotificationRead(n.id).then(announceActivityChanged);
    const link = notificationLink(n);
    setOpen(null);
    if (!link) return;
    if (onNavigate) onNavigate(link);
    else router.push(link);
  };

  const idStatus = isKYCVerified
    ? { icon: ShieldCheck, label: "ID verified", tone: "text-trust-strong" }
    : kycTier === "manual_review_required"
      ? { icon: ShieldAlert, label: "ID check in review", tone: "text-state-warning-strong" }
      : { icon: ShieldAlert, label: "ID not verified yet", tone: "text-ink-medium" };

  const accountLinks = isStaff
    ? [
        { href: staffDesk.href, label: staffDesk.label, icon: LayoutDashboard },
        ...(staffBar ? [{ href: "/marketplace", label: "View the site", icon: ArrowUpRight }] : []),
        { href: "/settings/profile", label: "Settings", icon: Settings },
      ]
    : [
        { href: "/escrow", label: "Your orders", icon: Package, meta: openTradeCount > 0 ? `${openTradeCount} open` : undefined },
        { href: "/seller/dashboard", label: "Seller hub", icon: LayoutDashboard },
        { href: "/seller/wallet", label: "Wallet and payouts", icon: Wallet },
        { href: "/saved", label: "Saved", icon: Heart },
        ...(isKYCVerified ? [] : [{ href: verifyHref, label: "Verify your ID", icon: ShieldCheck }]),
        { href: "/settings/profile", label: "Settings", icon: Settings },
      ];

  return (
    <header
      ref={headerRef}
      className={cn("sticky top-0 z-40 w-full border-b border-ink-faint bg-paper/95 backdrop-blur-md", className)}
    >
      <div className={cn("mx-auto flex h-16 items-center gap-4 px-4 sm:px-8", staffBar ? "max-w-none" : "max-w-[1600px]")}>
        <Link
          href={staffBar ? staffDesk.href : signedIn ? "/" : homeHref()}
          onClick={() => onNavigate?.("/")}
          className={cn("-ml-1 rounded-ui px-1 py-2 font-primary text-xl font-extrabold tracking-[-0.05em] text-ink select-none sm:text-2xl", linkFocus)}
        >
          SCROWPOINT<span className="text-accent-orange" aria-hidden="true">.</span>
          {staffBar && <span className="sr-only"> staff area</span>}
        </Link>
        {staffBar && (
          <span aria-hidden="true" className="-ml-2 rounded-full bg-ink px-2.5 py-0.5 font-secondary text-xs font-semibold text-surface">
            Staff
          </span>
        )}

        {navLinks.length > 0 && (
          <>
            {/* 1024px and up: the links in a row. */}
            <nav aria-label="Main" className="ml-6 hidden lg:block">
              <ul className="flex items-center gap-1">
                {navLinks.map((link) => {
                  const Anchor = isAnchor(link.href) ? "a" : Link;
                  return (
                    <li key={link.href}>
                      <Anchor
                        href={link.href}
                        onClick={() => go(link.href)}
                        aria-current={isActive(link.href) ? "page" : undefined}
                        className={cn(
                          "inline-flex h-11 items-center rounded-control px-4 font-secondary text-sm font-medium transition-colors duration-200",
                          linkFocus,
                          isActive(link.href) ? "bg-ink/[0.06] text-ink" : "text-ink-medium hover:bg-ink/5 hover:text-ink",
                        )}
                      >
                        {link.label}
                      </Anchor>
                    </li>
                  );
                })}
              </ul>
            </nav>

            {/* 768–1023px: the links in a menu. On the home page, signed out,
                the menu is the whole nav below 1024px: on phones it sits on the
                right and also holds "Sign in" and "Sell a gadget", and its panel
                spans the header (static wrapper, so it hangs off the sticky header). */}
            <div className={cn(homeGuest ? "ml-auto sm:relative sm:ml-0 lg:hidden" : "relative hidden md:block lg:hidden")}>
              <Button
                ref={menuButton}
                variant="ghost"
                onClick={() => toggle("menu")}
                aria-expanded={open === "menu"}
                aria-controls="nav-menu"
                leadingIcon={<Menu />}
                trailingIcon={<ChevronDown className={cn("transition-transform", open === "menu" && "rotate-180")} />}
              >
                Menu
              </Button>
              {open === "menu" && (
                <nav
                  id="nav-menu"
                  aria-label="Main"
                  className={cn(
                    "absolute top-full mt-2 rounded-card border border-ink-faint bg-surface p-2 shadow-soft-lg",
                    homeGuest ? "inset-x-4 sm:inset-x-auto sm:left-0 sm:w-60" : "left-0 w-60",
                  )}
                >
                  <ul>
                    {navLinks.map((link) => (
                      <li key={link.href}>
                        <MenuLink href={link.href} onClick={() => go(link.href)} current={isActive(link.href)}>
                          {link.label}
                        </MenuLink>
                      </li>
                    ))}
                    {homeGuest && (
                      <>
                        <li className="sm:hidden">
                          <MenuLink href="/login" onClick={() => go("/login")}>
                            Sign in
                          </MenuLink>
                        </li>
                        <li className="mt-1 border-t border-ink-faint pt-1 sm:hidden">
                          <MenuLink href="/seller/post-gadget" onClick={() => go("/seller/post-gadget")} icon={Plus}>
                            Sell a gadget
                          </MenuLink>
                        </li>
                      </>
                    )}
                  </ul>
                </nav>
              )}
            </div>
          </>
        )}

        <div className={cn("ml-auto items-center gap-2 sm:gap-3", homeGuest ? "hidden sm:flex" : "flex")}>
          {!signedIn ? (
            prelaunchGuest ? (
              <>
                <Link href="/waitlist" className={cn("hidden rounded-ui px-2 py-2.5 font-secondary text-sm font-medium text-ink-medium hover:text-ink sm:inline-block", linkFocus)}>
                  Join the waitlist
                </Link>
                <ButtonLink href="/login" variant="primary">Sign in</ButtonLink>
              </>
            ) : homeGuest ? (
              <>
                <ButtonLink href="/login" variant="ghost">Sign in</ButtonLink>
                <ButtonLink href="/seller/post-gadget" variant="primary">Sell a gadget</ButtonLink>
              </>
            ) : (
              <>
                <ButtonLink href="/login" variant="ghost">Sign in</ButtonLink>
                <ButtonLink href="/register" variant="primary" className="hidden sm:inline-flex">Create account</ButtonLink>
              </>
            )
          ) : (
            <>
              {staffBar ? (
                <ButtonLink href="/marketplace" variant="ghost" className="hidden sm:inline-flex" trailingIcon={<ArrowUpRight />}>
                  View the site
                </ButtonLink>
              ) : isStaff ? (
                <ButtonLink href={staffDesk.href} variant="secondary" className="hidden sm:inline-flex" leadingIcon={<LayoutDashboard />}>
                  {staffDesk.label}
                </ButtonLink>
              ) : (
                <ButtonLink href="/seller/post-gadget" variant="primary" className="hidden sm:inline-flex" leadingIcon={<Plus />}>
                  Sell a gadget
                </ButtonLink>
              )}

              {/* Notifications */}
              <div className="relative">
                <Button
                  ref={notificationsButton}
                  variant="ghost"
                  size="icon"
                  onClick={() => toggle("notifications")}
                  aria-expanded={open === "notifications"}
                  aria-controls="nav-notifications"
                  aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
                  className="relative"
                >
                  <Bell className="!size-5" />
                  {unread > 0 && (
                    <span aria-hidden="true" className="absolute right-2 top-2 flex min-w-4 items-center justify-center rounded-full bg-accent-orange px-1 font-mono text-[10px] font-bold leading-4 text-on-accent">
                      {unread > 9 ? "9+" : unread}
                    </span>
                  )}
                </Button>

                {open === "notifications" && (
                  <div
                    id="nav-notifications"
                    role="region"
                    aria-label="Recent notifications"
                    className="absolute right-0 top-full z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] max-sm:fixed max-sm:inset-x-4 max-sm:top-16 max-sm:max-h-[calc(100dvh-10rem)] max-sm:w-auto max-sm:overflow-y-auto rounded-card border border-ink-faint bg-surface p-2 text-ink shadow-soft-lg"
                  >
                    <div className="flex items-baseline justify-between px-3 pb-2 pt-2">
                      <h2 className="font-primary text-base font-semibold">Notifications</h2>
                      <span className="text-sm text-ink-medium">{unread} unread</span>
                    </div>
                    {recentNotifications.length === 0 ? (
                      <div className="px-3 py-8 text-center">
                        <p className="font-medium">Nothing yet</p>
                        <p className="mt-1 text-sm text-ink-medium">Updates on your orders, payouts and ID check show here.</p>
                      </div>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {recentNotifications.map((n) => (
                          <li key={n.id}>
                            <button
                              type="button"
                              onClick={() => openNotification(n)}
                              className={cn(
                                "w-full rounded-ui px-3 py-3 text-left transition-colors hover:bg-paper",
                                linkFocus,
                                !n.isRead && "bg-paper",
                              )}
                            >
                              <span className="flex items-baseline justify-between gap-3">
                                <span className="flex min-w-0 items-center gap-2 font-medium">
                                  {!n.isRead && <span className="size-2 shrink-0 rounded-full bg-accent-orange" aria-hidden="true" />}
                                  <span className="truncate">{n.title}</span>
                                  {!n.isRead && <span className="sr-only">(unread)</span>}
                                </span>
                                <span className="shrink-0 text-sm text-ink-medium">{timeAgo(n.createdAt)}</span>
                              </span>
                              <span className="mt-0.5 line-clamp-2 block text-sm text-ink-medium">{n.message}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-1 border-t border-ink-faint pt-1">
                      <MenuLink
                        href="/notifications"
                        onClick={(e) => {
                          setOpen(null);
                          if (onNavigate) {
                            e.preventDefault();
                            onNavigate("/notifications");
                          }
                        }}
                        className="justify-center"
                      >
                        See all notifications
                      </MenuLink>
                    </div>
                  </div>
                )}
              </div>

              {/* Account menu */}
              <div className="relative">
                <button
                  ref={accountButton}
                  type="button"
                  onClick={() => toggle("account")}
                  aria-expanded={open === "account"}
                  aria-controls="nav-account"
                  aria-label="Your account"
                  className={cn("flex h-11 items-center gap-1 rounded-control pl-1 pr-2 transition-colors hover:bg-ink/5", linkFocus)}
                >
                  <Avatar className="size-9 border border-ink/20">
                    {user!.avatarUrl && <AvatarImage src={user!.avatarUrl} alt="" />}
                    <AvatarFallback>{initials(user!.name)}</AvatarFallback>
                  </Avatar>
                  <ChevronDown aria-hidden="true" className={cn("hidden size-4 text-ink/60 transition-transform sm:block", open === "account" && "rotate-180")} />
                </button>

                {open === "account" && (
                  <nav
                    id="nav-account"
                    aria-label="Your account"
                    className="absolute right-0 top-full z-50 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-card border border-ink-faint bg-surface p-2 text-ink shadow-soft-lg"
                  >
                    <div className="border-b border-ink-faint px-3 pb-3 pt-2">
                      <p className="truncate font-medium">{user!.name || "Your account"}</p>
                      <p className="truncate text-sm text-ink-medium">{user!.email}</p>
                      <div className="mt-1 flex items-center gap-2 text-xs text-ink-medium">
                        <span className="shrink-0">ID</span>
                        <span className="min-w-0 truncate font-mono" translate="no" title={user!.id}>
                          {user!.id}
                        </span>
                        <CopyIconButton text={user!.id} label="Copy account ID" />
                      </div>
                      {!isStaff && (
                        <p className={cn("mt-2 flex items-center gap-1.5 text-sm font-medium", idStatus.tone)}>
                          <idStatus.icon className="size-4" aria-hidden="true" />
                          {idStatus.label}
                        </p>
                      )}
                    </div>
                    <ul className="py-1">
                      {!isStaff && (
                        <li className="sm:hidden">
                          <MenuLink href="/seller/post-gadget" onClick={() => go("/seller/post-gadget")} current={isActive("/seller/post-gadget")} icon={Plus}>
                            Sell a gadget
                          </MenuLink>
                        </li>
                      )}
                      {accountLinks.map((item) => (
                        <li key={item.href + item.label}>
                          <MenuLink href={item.href} onClick={() => go(item.href)} current={isActive(item.href)} icon={item.icon} meta={"meta" in item ? item.meta : undefined}>
                            {item.label}
                          </MenuLink>
                        </li>
                      ))}
                    </ul>
                    <div className="border-t border-ink-faint pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          setOpen(null);
                          await logout();
                        }}
                        className={cn("flex min-h-11 w-full items-center gap-3 rounded-ui px-3 text-left text-base text-state-error-strong transition-colors hover:bg-state-error/10", linkFocus)}
                      >
                        <LogOut className="size-4" aria-hidden="true" />
                        Sign out
                      </button>
                    </div>
                  </nav>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

function MenuLink({
  href,
  onClick,
  current,
  icon: Icon,
  meta,
  className,
  children,
}: {
  href: string;
  onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  current?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
  meta?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const Anchor = isAnchor(href) ? "a" : Link;
  return (
    <Anchor
      href={href}
      onClick={onClick}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-ui px-3 text-base transition-colors",
        linkFocus,
        current ? "bg-ink/[0.06] font-medium" : "hover:bg-paper",
        className,
      )}
    >
      {Icon && <Icon className="size-4 text-ink/70" aria-hidden="true" />}
      <span className="flex-1">{children}</span>
      {meta && <span className="text-sm text-ink-medium">{meta}</span>}
    </Anchor>
  );
}

export default Navbar;
