/**
 * The site's theme choice (R23): "light", "dark" or "system" (match device).
 *
 * Stored on this device only (localStorage). A choice shows as
 * <html data-theme="light|dark">; "system" removes the attribute and the CSS
 * follows prefers-color-scheme (app/globals.css, the dark theme block).
 * ThemeScript applies the stored choice before the first paint; this module
 * keeps the page, every open tab and every switch on the page in step.
 */

export type ThemeChoice = "light" | "dark" | "system";

export const THEME_STORAGE_KEY = "scrowpoint-theme";

/**
 * The browser bar's colour: --color-paper in each theme. A <meta> needs a
 * literal colour, so these mirror the tokens in app/globals.css.
 */
export const THEME_COLOR = { light: "#F8F7F4", dark: "#121211" } as const;

const listeners = new Set<() => void>();

function isChoice(value: unknown): value is ThemeChoice {
  return value === "light" || value === "dark" || value === "system";
}

function readStored(): ThemeChoice {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isChoice(value) ? value : "system";
  } catch {
    // Storage blocked (private mode, a strict setting): match the device.
    return "system";
  }
}

let current: ThemeChoice | null = null;

/** Puts a choice on <html>. (The bar colour is ThemeColor's, rendered by React.) */
function apply(choice: ThemeChoice) {
  const root = document.documentElement;
  if (choice === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", choice);
}

function emit() {
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
  current = readStored();
  apply(current);
  emit();
}

export function subscribeTheme(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function getTheme(): ThemeChoice {
  if (current === null) current = readStored();
  return current;
}

/** The server (and the first client render) doesn't know the choice yet. */
export function getServerTheme(): ThemeChoice {
  return "system";
}

export function setTheme(choice: ThemeChoice) {
  current = choice;
  try {
    if (choice === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // Not stored; it still applies to this page.
  }
  apply(choice);
  emit();
}

/**
 * Runs in <head> before the body is parsed, so the first paint is already in
 * the chosen theme. Kept tiny and dependency-free; any error leaves "match
 * device", which the CSS handles on its own.
 */
// The key is written out, not built from a value: this string becomes inline
// script code, and code made from data is what CodeQL flags (alert 29). It
// must match THEME_STORAGE_KEY above.
export const THEME_SCRIPT =
  '(function(){try{var t=localStorage.getItem("scrowpoint-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}})()';
