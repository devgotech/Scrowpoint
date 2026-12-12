"use client";

import dynamic from "next/dynamic";

/**
 * StateFigure, loaded only when it is shown. The root error page (app/error.tsx)
 * and 404 page (app/not-found.tsx) are part of every page's JavaScript, so a
 * plain import there would ship every empty-state drawing with every page.
 * The placeholder keeps the drawing's space. If the chunk can't load either
 * (offline, a new deploy), the page shows no drawing rather than failing.
 */
export const LazyStateFigure = dynamic(
  () =>
    import("./StateFigure")
      .then((m) => m.StateFigure)
      .catch(() => () => null),
  {
    loading: () => <div aria-hidden="true" className="mx-auto aspect-[440/250] w-full max-w-sm" />,
  },
);
