"use client";

import { useSyncExternalStore } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { naira } from "./walletUtils";

/**
 * "Hide amounts" on the wallet, like a banking app. The choice is kept on
 * this device (localStorage) and shared by every <Amount> through one small
 * store. The server and the first render always show amounts; a saved
 * "hidden" applies right after (useSyncExternalStore), so there's no
 * hydration mismatch.
 */

const STORAGE_KEY = "sp.wallet.hideAmounts";
const CHANGE_EVENT = "sp-wallet-hide-amounts";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function getSnapshot(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

const getServerSnapshot = () => false;

function setHidden(hidden: boolean) {
  try {
    if (hidden) window.localStorage.setItem(STORAGE_KEY, "1");
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked (private browsing): the choice lasts until the page closes.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Whether wallet amounts are hidden, and a way to change it. */
export function useHideAmounts(): [boolean, (hidden: boolean) => void] {
  return [useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot), setHidden];
}

/**
 * A naira amount that respects "Hide amounts". Hidden, it shows "₦ •••••"
 * and screen readers hear "Amount hidden".
 */
export function Amount({ value, className }: { value: number; className?: string }) {
  const [hidden] = useHideAmounts();
  if (!hidden) return <span className={cn("tabular-nums", className)}>{naira(value)}</span>;
  return (
    <span className={cn("whitespace-nowrap tabular-nums", className)}>
      <span aria-hidden="true">₦ •••••</span>
      <span className="sr-only">Amount hidden</span>
    </span>
  );
}

/** The eye button that hides or shows every amount on the wallet. */
export function HideAmountsButton({ className }: { className?: string }) {
  const [hidden, set] = useHideAmounts();
  return (
    // A toggle keeps one label; aria-pressed says whether amounts are hidden.
    <Button
      variant="ghost"
      size="icon"
      aria-pressed={hidden}
      aria-label="Hide amounts"
      title={hidden ? "Show amounts" : "Hide amounts"}
      onClick={() => set(!hidden)}
      className={cn("[&_svg]:size-5", className)}
    >
      {hidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
    </Button>
  );
}
