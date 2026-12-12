"use client";

import { useEffect, useId, useState } from "react";

/**
 * A figure's still drawing, without shipping the code that draws it.
 *
 * The drawing (an SVG string) is built on the server only. Each caller passes
 * `onServer` as `typeof window === "undefined" ? () => require(art)... : undefined`:
 * Next replaces `typeof window` at build time, so the client bundle drops that
 * branch and the art module with it (the drawing code and most of iso-kit). In the browser the first
 * render reads the markup the server already put in the page (the stage's
 * innerHTML), so hydration matches without the drawing being sent twice
 * (once in the HTML, once in the React payload or the JS).
 *
 * After a client-side navigation there is no server markup: then `load`
 * fetches the art module (its own chunk, only in that case) and draws it.
 *
 * Returns the stage's id (put it on the element that holds the drawing) and
 * the markup, "" until it is there (callers keep the drawing's space meanwhile).
 */
export function useStaticArt(onServer: (() => string) | undefined, load: () => Promise<string>) {
  const id = useId();
  const [svg, setSvg] = useState(() => {
    if (typeof window === "undefined") return onServer?.() ?? "";
    return document.getElementById(id)?.innerHTML ?? "";
  });

  useEffect(() => {
    if (svg) return;
    let live = true;
    // A chunk that fails to load (offline) leaves the stage empty; the page still works without the drawing.
    load().then(
      (markup) => {
        if (live) setSvg(markup);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [svg, load]);

  return { id, svg };
}
