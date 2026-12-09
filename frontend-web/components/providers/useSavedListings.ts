"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/components/providers/AuthContext";
import { listingsApi } from "@/lib/api";

/**
 * The signed-in user's saved listings, shared by every heart on the page (the
 * marketplace cards, the listing page and the saved-items page), so saving in
 * one place shows everywhere at once. Loaded once per account; a heart flips
 * straight away and flips back if the server refuses.
 */

interface SavedState {
  /** Whose list this is; null when signed out or not loaded yet. */
  owner: string | null;
  ids: ReadonlySet<string>;
  loaded: boolean;
}

const EMPTY: SavedState = { owner: null, ids: new Set(), loaded: false };
let state: SavedState = EMPTY;
let loadingFor: string | null = null;
const listeners = new Set<() => void>();

function setState(next: SavedState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => state;
const getServerSnapshot = () => EMPTY;

async function load(owner: string) {
  if (loadingFor === owner || (state.owner === owner && state.loaded)) return;
  loadingFor = owner;
  setState({ owner, ids: new Set(), loaded: false });
  const res = await listingsApi.saved();
  if (loadingFor !== owner) return; // the account changed meanwhile
  loadingFor = null;
  setState({ owner, ids: new Set((res.ok && res.data ? res.data : []).map((l) => l.id)), loaded: res.ok });
}

/** Tells every heart to reload, e.g. after the saved-items page changes the list. */
export function forgetSavedListings() {
  loadingFor = null;
  setState(EMPTY);
}

export interface SavedListings {
  isSaved: (listingId: string) => boolean;
  /** Save or unsave. Signed out, it goes to sign-in and comes back here. */
  toggle: (listingId: string) => Promise<void>;
  loaded: boolean;
}

export function useSavedListings(): SavedListings {
  const { isAuthenticated, user } = useAuth();
  const owner = isAuthenticated ? user?.id ?? null : null;
  const current = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (owner) void load(owner);
    else if (state.owner !== null) forgetSavedListings();
  }, [owner]);

  const mine = owner !== null && current.owner === owner;

  const isSaved = useCallback((listingId: string) => mine && current.ids.has(listingId), [mine, current]);

  const toggle = useCallback(
    async (listingId: string) => {
      if (!owner) {
        router.push(`/login?redirect=${encodeURIComponent(pathname || "/marketplace")}`);
        return;
      }
      const wasSaved = state.owner === owner && state.ids.has(listingId);
      const flip = (saved: boolean) => {
        if (state.owner !== owner) return;
        const ids = new Set(state.ids);
        if (saved) ids.add(listingId);
        else ids.delete(listingId);
        setState({ ...state, ids });
      };
      flip(!wasSaved);
      const res = wasSaved ? await listingsApi.unsave(listingId) : await listingsApi.save(listingId);
      if (!res.ok) flip(wasSaved);
    },
    [owner, router, pathname]
  );

  return { isSaved, toggle, loaded: mine && current.loaded };
}
