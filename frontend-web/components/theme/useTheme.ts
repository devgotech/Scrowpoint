"use client";

import { useSyncExternalStore } from "react";
import { getServerTheme, getTheme, setTheme, subscribeTheme, type ThemeChoice } from "./theme-store";

/**
 * The theme choice and a setter. Every caller shares one store, so the
 * footer switch and the Settings section move together, and a change in
 * another tab arrives through the storage event.
 */
export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const choice = useSyncExternalStore(subscribeTheme, getTheme, getServerTheme);
  return [choice, setTheme];
}
