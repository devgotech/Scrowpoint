import { SiteFooter } from "./SiteFooter";

/**
 * The footer on in-app pages (dashboards, wallet, escrow, settings, admin).
 *
 * R2: it used to show the API's health, whether Paystack test or live keys
 * were set, the release number and keyboard shortcuts that didn't exist.
 * People need help and the legal pages here, nothing else, so it's now the
 * compact site footer. Staff check system health on the admin dashboard.
 */
export interface DashboardUtilityBarProps {
  className?: string;
}

export function DashboardUtilityBar({ className }: DashboardUtilityBarProps) {
  return <SiteFooter compact className={className} />;
}

export default DashboardUtilityBar;
