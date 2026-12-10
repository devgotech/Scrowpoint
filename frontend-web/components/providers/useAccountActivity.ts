"use client";

import { useContext } from "react";
import {
  AccountActivityContext,
  SIGNED_OUT_ACTIVITY,
  type AccountActivity,
} from "@/components/providers/AccountActivityProvider";

export { announceActivityChanged } from "@/components/providers/AccountActivityProvider";
export type { AccountActivity, EscrowTrade } from "@/components/providers/AccountActivityProvider";

/**
 * The signed-in user's escrow trades (as buyer and seller) and notifications,
 * shared by every component through <AccountActivityProvider>. Signed out (or
 * outside the provider), everything is empty, so badges never show for guests.
 */
export function useAccountActivity(): AccountActivity {
  return useContext(AccountActivityContext) ?? SIGNED_OUT_ACTIVITY;
}
