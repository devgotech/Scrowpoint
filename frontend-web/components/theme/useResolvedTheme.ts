"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "./useTheme";

const QUERY = "(prefers-color-scheme: dark)";

function subscribeDevice(listener: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/**
 * The theme the page is actually showing: the choice, or for "match device"
 * the device setting, live. For things the CSS can't reach, such as Google's
 * own sign-in button. On the server (and the first client render) it says
 * "light"; the real value follows right after hydration.
 */
export function useResolvedTheme(): "light" | "dark" {
  const [choice] = useTheme();
  const deviceDark = useSyncExternalStore(
    subscribeDevice,
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
  if (choice === "system") return deviceDark ? "dark" : "light";
  return choice;
}
