"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  CookieConsentModal,
  REJECT_NON_ESSENTIAL,
  type CookieConsentChoices,
} from "@/components/CookieConsentModal";

/**
 * Shows the NDPR cookie notice until the visitor makes a choice, saves the
 * choice in this browser, and reopens the preferences from any link to
 * "#cookie-settings" (the footers' "Cookie settings").
 *
 * Today the site sets only strictly necessary cookies (the session). Anything
 * optional added later must check readCookieConsent() first.
 */

const STORAGE_KEY = "sp_cookie_consent";
/** Raise when the categories change, so everyone is asked again. */
const CONSENT_VERSION = 1;
const CHANGE_EVENT = "sp:cookie-consent-change";
export const COOKIE_SETTINGS_HASH = "#cookie-settings";

interface SavedConsent {
  version: number;
  choices: CookieConsentChoices;
  savedAt: string;
}

function parse(raw: string | null): SavedConsent | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as SavedConsent;
    if (saved?.version !== CONSENT_VERSION || typeof saved.choices !== "object") return null;
    return saved;
  } catch {
    return null;
  }
}

/** The visitor's saved choices, or null if they haven't chosen yet. */
export function readCookieConsent(): CookieConsentChoices | null {
  if (typeof window === "undefined") return null;
  return parse(window.localStorage.getItem(STORAGE_KEY))?.choices ?? null;
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

const getSnapshot = () => window.localStorage.getItem(STORAGE_KEY);
// On the server and during hydration nothing is known, so nothing shows.
const getServerSnapshot = () => "pending";

export function CookieConsent() {
  const raw = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const saved = raw === "pending" ? undefined : parse(raw);
  const [editing, setEditing] = useState(false);

  // "Cookie settings" links anywhere on the page reopen the preferences.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a");
      if (!link || !link.getAttribute("href")?.endsWith(COOKIE_SETTINGS_HASH)) return;
      event.preventDefault();
      setEditing(true);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  const save = (choices: CookieConsentChoices) => {
    const next: SavedConsent = { version: CONSENT_VERSION, choices: { ...choices, necessary: true }, savedAt: new Date().toISOString() };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(CHANGE_EVENT));
    setEditing(false);
  };

  return (
    <CookieConsentModal
      // Keyed so reopening from the footer starts in the preferences view.
      key={editing ? "edit" : "first"}
      open={editing || saved === null}
      initialView={editing ? "preferences" : "summary"}
      initialChoices={saved?.choices ?? REJECT_NON_ESSENTIAL}
      onConsent={save}
    />
  );
}

export default CookieConsent;
