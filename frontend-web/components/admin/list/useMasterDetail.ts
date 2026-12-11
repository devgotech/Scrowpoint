"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A list and the one item open from it. From 1024px both show side by side.
 * Below that the open item replaces the list: opening it adds a history
 * entry (?id=…), so the phone's Back returns to the list, at the place it
 * was scrolled to. The same pattern as the support inbox.
 */

const PHONE = "(max-width: 1023px)";
const isPhone = () => typeof window !== "undefined" && window.matchMedia(PHONE).matches;

export interface MasterDetailOptions {
  /** The query parameter that names the open item. */
  param?: string;
  /** The item a link opens the page with; defaults to the `param` value. */
  fromLink?: (params: URLSearchParams) => string | null;
}

export function useMasterDetail({ param = "id", fromLink }: MasterDetailOptions = {}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  // True while the open item has its own history entry (phones only).
  const pushed = useRef(false);
  // Where the list was scrolled to when an item opened over it.
  const listScroll = useRef<number | null>(null);
  const readLink = useRef(fromLink);

  const restoreScroll = () => {
    const y = listScroll.current;
    listScroll.current = null;
    if (y === null) return;
    // After the list is shown again.
    window.requestAnimationFrame(() => window.scrollTo({ top: y }));
  };

  const open = useCallback(
    (id: string) => {
      setSelectedId(id);
      if (!isPhone()) return;
      if (listScroll.current === null) listScroll.current = window.scrollY;
      const url = new URL(window.location.href);
      url.searchParams.set(param, id);
      if (pushed.current) window.history.replaceState({ adminItem: id }, "", url);
      else window.history.pushState({ adminItem: id }, "", url);
      pushed.current = true;
      window.requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: "start" }));
    },
    [param]
  );

  const close = useCallback(() => {
    if (pushed.current) {
      window.history.back();
      return;
    }
    setSelectedId(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has(param)) {
      url.searchParams.delete(param);
      window.history.replaceState(null, "", url);
    }
    restoreScroll();
  }, [param]);

  // Back (the phone's or ours) closes the item and shows the list again.
  useEffect(() => {
    const onPop = () => {
      pushed.current = false;
      const id = new URLSearchParams(window.location.search).get(param);
      setSelectedId(id);
      if (!id) restoreScroll();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [param]);

  // A link straight to one item (?id=…) opens it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const linked = readLink.current ? readLink.current(params) : params.get(param);
    if (!linked) return;
    const timer = window.setTimeout(() => setSelectedId(linked), 0);
    return () => window.clearTimeout(timer);
  }, [param]);

  return { selectedId, open, close, detailRef };
}
