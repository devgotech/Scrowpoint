"use client";

import { useEffect, useId, useRef, useState, type ComponentType, type ReactElement, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { IconMenu2 } from "@tabler/icons-react";
import {
  Banknote,
  Flag,
  Gauge,
  IdCard,
  LifeBuoy,
  ListChecks,
  Mail,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  ScrollText,
  ShieldCheck,
  Truck,
  Users,
  X,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { useAuth } from "@/components/providers/AuthContext";
import { useAdminCounts, type AdminCounts } from "@/components/admin/useAdminCounts";
import { cn } from "@/lib/utils";

/**
 * The staff area's frame (R18, R19): a slim top bar, the staff menu and one
 * content width for every page.
 *
 * Admins get the menu, in the shape that fits the screen:
 * - from 1280px, a column on the left with names and counts;
 * - from 768px to 1279px, a slim rail of icons (the name shows on hover and
 *   on keyboard focus) that a button widens into the full menu over the page;
 * - below 768px, a bar under the top bar with a "Menu" button that opens the
 *   whole menu as a sheet.
 *
 * Support agents get a short menu: the support desk and courier problems.
 * Mediators only work on disputes, so they get no menu and the page takes
 * the full width.
 */

interface NavItem {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  count?: keyof AdminCounts;
  /** Only this exact path (the overview), not the pages under it. */
  exact?: boolean;
}

interface NavGroup {
  label?: string;
  items: NavItem[];
}

const NAV: NavGroup[] = [
  { items: [{ href: "/admin", label: "Overview", icon: Gauge, exact: true }] },
  {
    label: "Needs action",
    items: [
      { href: "/admin/disputes", label: "Disputes", icon: Scale, count: "disputes" },
      { href: "/admin/identity", label: "Identity", icon: IdCard, count: "identity" },
      { href: "/admin/payouts", label: "Payouts", icon: Banknote, count: "payouts" },
      { href: "/admin/couriers", label: "Couriers", icon: Truck, count: "couriers" },
      { href: "/admin/support", label: "Support", icon: LifeBuoy, count: "support" },
      { href: "/admin/reports", label: "Reports", icon: Flag, count: "reports" },
    ],
  },
  {
    label: "Manage",
    items: [
      { href: "/admin/users", label: "Users", icon: Users },
      { href: "/admin/waitlist", label: "Waitlist", icon: ListChecks },
      { href: "/admin/emails", label: "Emails", icon: Mail },
      { href: "/admin/audit", label: "Audit log", icon: ScrollText },
      { href: "/admin/staff", label: "Staff", icon: ShieldCheck },
    ],
  },
];

/** Support agents: the support desk and the courier problems queue. */
const SUPPORT_NAV: NavGroup[] = [
  {
    label: "Needs action",
    items: [
      { href: "/admin/support", label: "Support", icon: LifeBuoy, count: "support" },
      { href: "/admin/couriers", label: "Couriers", icon: Truck, count: "couriers" },
    ],
  },
];

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

function isCurrent(item: NavItem, pathname: string) {
  if (item.exact) return pathname === item.href || pathname === `${item.href}/`;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** "Disputes, 4 need action" for screen readers; the badge itself is hidden from them. */
function accessibleName(item: NavItem, count: number | undefined) {
  return count ? `${item.label}, ${count} need${count === 1 ? "s" : ""} action` : item.label;
}

const short = (count: number) => (count > 99 ? "99+" : String(count));

function CountBadge({ count, className }: { count: number | undefined; className?: string }) {
  if (!count) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "ml-auto inline-flex min-w-6 items-center justify-center rounded-full bg-state-warning/25 px-1.5 font-secondary text-xs font-semibold leading-5 text-state-warning-strong tabular-nums",
        className
      )}
    >
      {short(count)}
    </span>
  );
}

/** A name shown beside an icon on hover and on keyboard focus. */
function RailTip({ label, children }: { label: string; children: ReactElement<Record<string, unknown>> }) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger render={children} delay={100} />
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner side="right" sideOffset={10} className="z-50">
          <TooltipPrimitive.Popup className="rounded-ui bg-ink px-2.5 py-1.5 font-secondary text-sm font-medium text-surface shadow-soft-md duration-150 ease-out motion-reduce:animate-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0">
            {label}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { isAdmin, isSupport } = useAuth();
  const pathname = usePathname() ?? "/admin";
  const counts = useAdminCounts(isAdmin);
  const nav = isAdmin ? NAV : isSupport ? SUPPORT_NAV : null;

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <a
        href="#admin-content"
        className="sr-only z-50 rounded-control bg-ink px-4 py-3 text-sm font-semibold text-surface focus:not-sr-only focus:fixed focus:left-4 focus:top-3"
      >
        Skip to content
      </a>
      <Navbar variant="staff" />

      {nav && <MenuBar nav={nav} pathname={pathname} counts={counts} />}

      <div className="flex flex-1">
        {nav && <SideNav nav={nav} pathname={pathname} counts={counts} />}
        {nav && <RailNav nav={nav} pathname={pathname} counts={counts} />}
        <main id="admin-content" tabIndex={-1} className="min-w-0 flex-1 outline-none">
          <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-8 sm:py-8">{children}</div>
        </main>
      </div>
    </div>
  );
}

/** The full menu: groups of links with names and counts. Used by the column, the widened rail and the sheet. */
function MenuList({
  nav,
  pathname,
  counts,
  idPrefix,
  onNavigate,
  roomy,
}: {
  nav: NavGroup[];
  pathname: string;
  counts: AdminCounts;
  idPrefix: string;
  onNavigate?: () => void;
  /** Taller rows for fingers (the sheet). */
  roomy?: boolean;
}) {
  return (
    <>
      {nav.map((group, index) => (
        <div key={group.label ?? index} className={cn(index > 0 && "mt-6")}>
          {group.label && (
            <h2 id={`${idPrefix}-${index}`} className="mb-1 px-3 font-secondary text-xs font-medium text-ink-medium">
              {group.label}
            </h2>
          )}
          <ul aria-labelledby={group.label ? `${idPrefix}-${index}` : undefined} className="space-y-0.5">
            {group.items.map((item) => {
              const current = isCurrent(item, pathname);
              const count = item.count ? counts[item.count] : undefined;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={current ? "page" : undefined}
                    aria-label={accessibleName(item, count)}
                    className={cn(
                      "flex items-center gap-3 rounded-ui px-3 transition-colors active:bg-ink/10",
                      roomy ? "min-h-12 text-base" : "min-h-11 text-sm",
                      focusRing,
                      current ? "bg-ink/[0.07] font-semibold text-ink" : "text-ink-medium hover:bg-ink/5 hover:text-ink"
                    )}
                  >
                    <item.icon className={cn("shrink-0", roomy ? "size-5" : "size-4")} aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                    <CountBadge count={count} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </>
  );
}

/** From 1280px: a sticky column of links, grouped, with counts. */
function SideNav({ nav, pathname, counts }: { nav: NavGroup[]; pathname: string; counts: AdminCounts }) {
  return (
    <nav aria-label="Staff" className="hidden w-[212px] shrink-0 border-r border-ink-faint xl:block">
      <div className="sticky top-16 max-h-[calc(100vh-4rem)] overflow-y-auto px-3 py-6">
        <MenuList nav={nav} pathname={pathname} counts={counts} idPrefix="staff-nav" />
      </div>
    </nav>
  );
}

/**
 * From 768px to 1279px: a 64px rail of icons. Each shows its count as a small
 * number, and its name as a tooltip on hover and on keyboard focus. The
 * button at the top widens the rail into the full menu, over the page;
 * Escape, the button again, a click outside or going to a page narrows it.
 * It always starts narrow.
 */
function RailNav({ nav, pathname, counts }: { nav: NavGroup[]; pathname: string; counts: AdminCounts }) {
  const [wide, setWide] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // Set when the person widens or narrows the menu themselves: the button
  // is drawn in a new place, so focus has to be put back on it.
  const refocus = useRef(false);
  const panelId = useId();

  // Going to another page narrows it again.
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setWide(false);
  }

  const change = (next: boolean) => {
    refocus.current = true;
    setWide(next);
  };

  useEffect(() => {
    if (refocus.current) {
      refocus.current = false;
      toggleRef.current?.focus();
    }
    if (!wide) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      refocus.current = true;
      setWide(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [wide]);

  const toggle = (
    <button
      ref={toggleRef}
      type="button"
      aria-expanded={wide}
      aria-controls={panelId}
      aria-label={wide ? "Narrow the menu" : "Widen the menu"}
      onClick={() => change(!wide)}
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-ui text-ink-medium transition-colors hover:bg-ink/5 hover:text-ink active:bg-ink/10",
        focusRing
      )}
    >
      {wide ? <PanelLeftClose className="size-5" aria-hidden="true" /> : <PanelLeftOpen className="size-5" aria-hidden="true" />}
    </button>
  );

  return (
    // The 64px slot keeps the page where it is; the menu itself is fixed so it can widen over the page.
    <div className="hidden w-16 shrink-0 md:block xl:hidden">
      {wide && <div aria-hidden="true" className="fixed inset-0 top-16 z-20 bg-scrim/10" onClick={() => change(false)} />}
      <nav
        id={panelId}
        aria-label="Staff"
        className={cn(
          "fixed bottom-0 left-0 top-16 z-30 overflow-y-auto border-r border-ink-faint bg-paper transition-[width,box-shadow] duration-200 ease-out motion-reduce:transition-none",
          wide ? "w-[240px] shadow-soft-lg" : "w-16"
        )}
      >
        {wide ? (
          <div className="px-3 py-3">
            <div className="mb-3 flex items-center justify-between pl-3">
              <span className="text-sm font-semibold text-ink">Staff menu</span>
              {toggle}
            </div>
            <MenuList nav={nav} pathname={pathname} counts={counts} idPrefix="staff-rail" onNavigate={() => setWide(false)} />
          </div>
        ) : (
          <div className="flex flex-col items-center py-3">
            <RailTip label="Widen the menu">{toggle}</RailTip>
            {nav.map((group, index) => (
              <ul
                key={group.label ?? index}
                aria-label={group.label}
                className={cn("flex flex-col items-center gap-1", index === 0 ? "mt-3" : "mt-3 border-t border-ink-faint pt-3")}
              >
                {group.items.map((item) => {
                  const current = isCurrent(item, pathname);
                  const count = item.count ? counts[item.count] : undefined;
                  return (
                    <li key={item.href}>
                      <RailTip label={count ? `${item.label} · ${short(count)}` : item.label}>
                        <Link
                          href={item.href}
                          aria-current={current ? "page" : undefined}
                          aria-label={accessibleName(item, count)}
                          className={cn(
                            "relative flex size-11 items-center justify-center rounded-ui transition-colors active:bg-ink/10",
                            focusRing,
                            current ? "bg-ink/[0.08] text-ink" : "text-ink-medium hover:bg-ink/5 hover:text-ink"
                          )}
                        >
                          <item.icon className="size-5" aria-hidden="true" />
                          {count ? (
                            <span
                              aria-hidden="true"
                              className="absolute -right-1 -top-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-state-warning-strong px-1 text-caption font-bold leading-none text-surface ring-2 ring-paper tabular-nums"
                            >
                              {count > 9 ? "9+" : count}
                            </span>
                          ) : null}
                        </Link>
                      </RailTip>
                    </li>
                  );
                })}
              </ul>
            ))}
          </div>
        )}
      </nav>
    </div>
  );
}

/**
 * Below 768px: a bar under the top bar with a "Menu" button, the name of the
 * page you're on and how many things need action in all. The button opens
 * the whole menu as a full-height sheet (focus stays inside it, Escape or
 * picking a page closes it).
 */
function MenuBar({ nav, pathname, counts }: { nav: NavGroup[]; pathname: string; counts: AdminCounts }) {
  const [open, setOpen] = useState(false);
  // Going to another page closes the sheet, however the page changed.
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setOpen(false);
  }
  const current = nav.flatMap((group) => group.items).find((item) => isCurrent(item, pathname));
  const total = Object.values(counts).reduce((sum: number, n) => sum + (n ?? 0), 0);

  return (
    <div className="sticky top-16 z-30 flex items-center gap-3 border-b border-ink-faint bg-paper/95 px-2 py-1.5 backdrop-blur-md md:hidden">
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Trigger
          aria-label={total ? `Menu, ${total} need${total === 1 ? "s" : ""} action` : "Menu"}
          className={cn(
            "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-control border border-ink/45 bg-surface px-4 text-sm font-semibold text-ink transition-colors hover:bg-paper active:bg-surface-muted",
            focusRing
          )}
        >
          <IconMenu2 className="size-5" stroke={2} aria-hidden="true" />
          Menu
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-scrim/40 duration-200 ease-out motion-reduce:animate-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
          <DialogPrimitive.Popup className="fixed inset-y-0 left-0 z-50 flex h-dvh w-[min(22rem,100vw)] flex-col bg-paper font-secondary text-ink shadow-soft-lg outline-none duration-200 ease-out motion-reduce:animate-none data-open:animate-in data-open:slide-in-from-left data-closed:animate-out data-closed:slide-out-to-left">
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-ink-faint pl-5 pr-2">
              <DialogPrimitive.Title className="font-primary text-lg font-semibold tracking-[-0.02em] text-ink">Staff menu</DialogPrimitive.Title>
              <DialogPrimitive.Close
                aria-label="Close the menu"
                className={cn("flex size-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-ink/5 active:bg-ink/10", focusRing)}
              >
                <X className="size-5" aria-hidden="true" />
              </DialogPrimitive.Close>
            </div>
            <nav aria-label="Staff" className="flex-1 overflow-y-auto px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4">
              <MenuList nav={nav} pathname={pathname} counts={counts} idPrefix="staff-sheet" onNavigate={() => setOpen(false)} roomy />
            </nav>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <p className="min-w-0 flex-1 truncate text-sm font-semibold text-ink" aria-hidden="true">
        {current?.label ?? "Staff"}
      </p>
      {total > 0 && (
        <span aria-hidden="true" className="mr-2 inline-flex shrink-0 items-center gap-1.5 text-sm text-ink-medium">
          <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-state-warning/25 px-1.5 text-xs font-semibold leading-5 text-state-warning-strong tabular-nums">
            {short(total)}
          </span>
          {total === 1 ? "needs" : "need"} action
        </span>
      )}
    </div>
  );
}

export default AdminShell;
