/**
 * Where the app's mobile bottom bar and floating support chat button show.
 *
 * The bottom bar is for moving between the main areas of the app (market,
 * escrow, seller hub, profile). It's hidden where a page has one job to finish
 * and a way out would only lead people away from it, and on admin screens,
 * which have their own menu.
 *
 * The chat button stays on checkout, the escrow room and the identity check,
 * because that's where people get stuck and need help.
 */

type Match = (path: string) => boolean;

const under =
  (...roots: string[]): Match =>
  (path) =>
    roots.some((root) => path === root || path.startsWith(`${root}/`));

// One escrow room (/escrow/123), not the list of trades (/escrow).
const escrowRoom: Match = (path) => /^\/escrow\/[^/]+/.test(path);

const landing = under("/waitlist");
// One listing (/gadget/123): its own buy bar takes the bottom of the screen on phones.
const listingPage: Match = (path) => /^\/gadget\/[^/]+\/?$/.test(path);
const signIn = under("/login", "/register", "/forgot-password", "/mediator-invite");
const payingOrChecking = under("/checkout", "/verify-identity", "/kyc-handoff");
// Staff screens: everything under /admin. (/dashboard and /disputes/* only
// redirect there now, in next.config.ts.)
const admin = under("/admin");
// Selling a gadget: one job, with its own Back / Continue bar at the bottom.
const sellForm: Match = (path) => /^\/(seller\/)?post-gadget\/?$/.test(path);

const NO_BOTTOM_BAR: Match[] = [landing, signIn, payingOrChecking, escrowRoom, listingPage, sellForm, admin];
const NO_CHAT_BUTTON: Match[] = [landing, signIn, admin];

const matches = (rules: Match[], pathname: string | null | undefined) => Boolean(pathname) && rules.some((rule) => rule(pathname!));

export function hidesBottomBar(pathname: string | null | undefined) {
  return matches(NO_BOTTOM_BAR, pathname);
}

export function hidesChatButton(pathname: string | null | undefined) {
  return matches(NO_CHAT_BUTTON, pathname);
}

/**
 * An order's escrow room has its own "Message" button for the trade chat,
 * so the floating support bubble stays out of the way there; the room links
 * to support instead, and that link still opens the same support window.
 */
export function hidesSupportBubble(pathname: string | null | undefined) {
  // The sell form does the same: a "Need help?" link at the top opens the window.
  return /^\/escrow\/[^/]+\/?$/.test(pathname ?? "") || sellForm(pathname ?? "");
}

/** The sell page has a Back / Continue bar fixed to the bottom on phones and tablets, so the chat window opens above it. */
export function hasStepActionBar(pathname: string | null | undefined) {
  return /^\/(seller\/)?post-gadget\/?$/.test(pathname ?? "");
}

/** A listing page has a sticky buy bar on phones and tablets, so the chat button sits above it. */
export function hasBuyBar(pathname: string | null | undefined) {
  return listingPage(pathname ?? "");
}
