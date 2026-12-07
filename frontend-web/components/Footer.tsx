"use client";

import {
  SiteFooter,
  MarketingFatFooter,
  MinimalistAuthFooter,
  DashboardUtilityBar,
  type MarketingFatFooterProps,
  type MinimalistAuthFooterProps,
  type DashboardUtilityBarProps,
} from "./footers";

/**
 * Main Footer Export for Scrowpoint.
 *
 * Deploys the Three Distinct Footer Strategies:
 * 1. MarketingFatFooter: For Public Marketing Pages, Marketplace, Pricing, Legal, Trust & Safety.
 * 2. MinimalistAuthFooter: For Auth, Onboarding (KYC), Checkout, Post Gadget Wizard, and Admin Arbitration Room.
 * 3. DashboardUtilityBar: For Dashboards, Wallet & Payouts, Escrow Room, Settings, and Notifications.
 *
 * The default export `Footer`, used by the public pages, is the clean SiteFooter
 * (same layout as the waitlist). MarketingFatFooter is kept for the sandbox.
 */

export { MarketingFatFooter, MinimalistAuthFooter, DashboardUtilityBar };
export type { MarketingFatFooterProps, MinimalistAuthFooterProps, DashboardUtilityBarProps };

export const Footer = SiteFooter;
export default Footer;
