"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/components/providers/AuthContext";

const noopSubscribe = () => () => {};

/** The support desk: where a support agent lands. */
export const SUPPORT_DESK_PATH = "/admin/support";

/** The staff areas a support agent can open: the support desk and courier problems. */
const SUPPORT_PATHS = [SUPPORT_DESK_PATH, "/admin/couriers"];

/**
 * True only after hydration. The saved session lives in localStorage, which the
 * server render cannot read, so the first (hydration) pass always looks signed
 * out. Redirecting on that pass sent staff back to /login on every page reload.
 */
function useHasHydrated() {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

function isSupportDeskPath(pathname: string | null) {
  return SUPPORT_PATHS.some((path) => pathname === path || Boolean(pathname?.startsWith(`${path}/`)));
}

/**
 * Staff-only pages. Admins and mediators see the staff area (each page and the
 * API limit what a mediator can do); support agents are kept on the support
 * desk and the courier problems queue. The API enforces the same rules, so this only decides what to show.
 */
export function AdminRouteGuard({ children }: { children: ReactNode }) {
  const { isAdmin, isMediator, isSupport, isAuthenticated } = useAuth();
  const hydrated = useHasHydrated();
  const pathname = usePathname();
  const router = useRouter();
  const supportOffDesk = isSupport && !isSupportDeskPath(pathname);
  const allowed = isAdmin || isMediator || (isSupport && !supportOffDesk);

  useEffect(() => {
    if (!hydrated || allowed) return;
    if (supportOffDesk) {
      router.replace(SUPPORT_DESK_PATH);
      return;
    }
    if (isAuthenticated) {
      router.replace("/");
      return;
    }
    router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
  }, [hydrated, allowed, supportOffDesk, isAuthenticated, pathname, router]);

  return hydrated && allowed ? children : null;
}
