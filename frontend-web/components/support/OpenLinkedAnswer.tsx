"use client";

import { useEffect } from "react";

/**
 * Opens the answer a link points at (/support#payouts): the browser scrolls to
 * a closed <details> but doesn't open it. Runs on arrival, on hash changes,
 * and on a click on a link to one of this page's answers (the support chat's
 * quick links change the address without a hashchange event). Renders nothing.
 */
export function OpenLinkedAnswer() {
  useEffect(() => {
    const openAnswer = (hash: string) => {
      const id = decodeURIComponent(hash.slice(1));
      const target = id ? document.getElementById(id) : null;
      if (!(target instanceof HTMLDetailsElement)) return;
      target.open = true;
      // After the router's own scroll, so the opened answer is the one in view.
      window.setTimeout(() => target.scrollIntoView({ block: "start" }), 50);
    };
    const onHashChange = () => openAnswer(window.location.hash);
    const onClick = (event: MouseEvent) => {
      // A modified or non-left click opens a new tab or window; leave this page as it is.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href*='#']") : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      const url = new URL(link.href);
      if (url.pathname === window.location.pathname) openAnswer(url.hash);
    };
    openAnswer(window.location.hash);
    window.addEventListener("hashchange", onHashChange);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("click", onClick);
    };
  }, []);
  return null;
}
