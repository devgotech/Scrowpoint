/**
 * Pages that stand on their own, without the app's mobile bottom bar or the
 * floating support chat button. These are landing pages with their own header
 * and footer, where the app's navigation would lead people away from the one
 * thing the page asks them to do.
 */
const STANDALONE_PAGES = ["/waitlist"];

export function isStandalonePage(pathname: string | null | undefined) {
  if (!pathname) return false;
  return STANDALONE_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`));
}
