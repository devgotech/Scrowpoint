"use client";

import Link from "next/link";
import { Menu } from "@base-ui/react/menu";
import { ChevronDown, LogOut, Package, Settings } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useAuth } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";

function initials(name?: string) {
  if (!name) return "SP";
  const parts = name.trim().split(/\s+/);
  return (parts.length >= 2 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase();
}

const item =
  "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-ui px-3 text-left text-base text-ink outline-none transition-colors data-[highlighted]:bg-ink/5";

/**
 * The account menu on the signed-in pages of the focused frame (the ID check):
 * who is signed in, their orders, settings and "Sign out". The page says
 * "You can leave this page", so there has to be a way out, and on a shared
 * phone a way to sign out. Renders nothing while signed out.
 */
export function OnboardingAccountMenu() {
  const { user, isAuthenticated, logout } = useAuth();
  if (!isAuthenticated || !user) return null;

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="Your account"
        className="flex h-11 items-center gap-1 rounded-control pl-1 pr-2 transition-colors hover:bg-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
      >
        <Avatar className="size-9 border border-ink/20">
          {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
          <AvatarFallback>{initials(user.name)}</AvatarFallback>
        </Avatar>
        <ChevronDown aria-hidden="true" className="size-4 text-ink-medium" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={8} className="z-50 outline-none">
          <Menu.Popup className="w-[min(18rem,calc(100vw-2rem))] rounded-card border border-ink-faint bg-surface p-2 font-secondary text-ink shadow-soft-lg outline-none">
            <div className="border-b border-ink-faint px-3 pb-3 pt-2">
              <p className="truncate font-medium">{user.name || "Your account"}</p>
              <p className="truncate text-sm text-ink-medium">{user.email}</p>
            </div>
            <div className="py-1">
              <Menu.LinkItem render={<Link href="/escrow" />} className={item}>
                <Package className="size-4" aria-hidden="true" />
                Your orders
              </Menu.LinkItem>
              <Menu.LinkItem render={<Link href="/settings/profile" />} className={item}>
                <Settings className="size-4" aria-hidden="true" />
                Settings
              </Menu.LinkItem>
            </div>
            <div className="border-t border-ink-faint pt-1">
              <Menu.Item onClick={() => void logout()} className={cn(item, "text-state-error-strong data-[highlighted]:bg-state-error/10")}>
                <LogOut className="size-4" aria-hidden="true" />
                Sign out
              </Menu.Item>
            </div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
