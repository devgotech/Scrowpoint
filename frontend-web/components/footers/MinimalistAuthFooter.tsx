import { SiteFooter } from "./SiteFooter";

/**
 * Footer for sign-in, onboarding, checkout and other single-task pages. It's
 * the same clean footer as the rest of the site (see SiteFooter).
 */
export interface MinimalistAuthFooterProps {
  className?: string;
}

export function MinimalistAuthFooter({ className }: MinimalistAuthFooterProps) {
  return <SiteFooter className={className} />;
}

export default MinimalistAuthFooter;
