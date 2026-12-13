# Verify identity and phone handoff (R4), design

Approved by the owner on 11 Dec 2026 ("Okay carry it out").

## Why
`/verify-identity` is a 660-line client page under the full navbar, written
in vendor jargon ("SmileID Biometric Protocol", "NIMC/BVN", "merchants",
"Merchant Desk"), with an all-caps h1, a spinning clock and a "Check Status
Refresh" button although it polls, and it sends everyone to post a gadget
after success. `/kyc-handoff` (the phone side of the QR flow) has no logo and
cannot retry, because the code is scrubbed from the URL on the first try.

## Goals
- A focused frame like sign-in: `AuthHeader` (logo), the page, and
  `MinimalistAuthFooter`; no Navbar. Reuse the `(auth)` layout's frame
  (move the routes or share the frame); URLs stay `/verify-identity` and
  `/kyc-handoff`; protected-route, proxy and app-chrome lists updated if paths
  or groups change.
- Plain words (context_docs/17_ui_redesign.md rule 3: no KYC, protocol,
  merchant, NIMC, Desk); sentence-case headings; no all-caps or mono labels.
- WCAG 2.2 AA, mobile-first, reduced motion.

## Screens
- **Start.** h1 "Verify your ID", one line ("We check your NIN or BVN and a
  quick selfie. It takes about two minutes."), one primary button "Verify my
  ID". Kept, in plainer words: "Use your phone instead" (QR panel), the
  "Upload my ID instead" fallback after a failure, the ID details form while a
  session is open, and the staging-only test outcomes. A quiet loading state
  until the first status reply (not the start form).
- **Waiting.** "We're checking your ID": usually a few minutes; up to 48 hours
  if our team reviews it; you can leave this page. No spinner, no refresh
  button. Polling (5 s) stops on approved or rejected.
- **Failed.** "We couldn't verify your ID", three short tips (good light, no
  glasses, the whole ID in the frame), "Try again". The provider's raw reason
  is not shown (accepted cost: less specific). Errors from starting the check
  or the SDK map to plain sentences, never raw vendor text.
- **Verified.** "Your ID is verified". Then:
  - a safe `?next=` (same-site path: starts with "/", not "//", not a staff
    path for non-staff) wins for everyone;
  - else sellers: "Post a gadget" to `/seller/post-gadget`;
  - else everyone else: to the marketplace.
  - Phone handoff mode never redirects: "All done. You can go back to your
    computer."
- Links into the page (Navbar, wallet WarningStrip, settings KYCStatusBadge,
  post-gadget's needs-ID error) pass `?next=<current path>`; the auth
  seller_ready step keeps its own flow.
- Status handling matches the backend: `status` in pending, approved,
  rejected, manual_review_required; `stage` in not_started, awaiting_result,
  in_review, approved, rejected. Remove the dead "verified" and
  "pending_review" checks.

## Handoff page
- `AuthHeader` frame. Keep the code in a ref before scrubbing the URL.
- 401: "This link has expired or was already used. Show a new QR code on your
  computer and scan it again." (no retry; the code is single-use).
- Network error (status 0) or 5xx: "We couldn't reach Scrowpoint. Check your
  connection and try again." with a "Try again" button that redeems the kept
  code again. 429 keeps the existing too-many-attempts message.
- Missing code: the existing "scan the QR code again" message.

## Also
- Footer label "SmileID Biometric Verification" (MarketingFatFooter) becomes
  plain ("ID checks for sellers").
- `app/pages` gallery: shows the real route in an iframe, as for pricing.

## Non-goals
No backend changes; no change to the Smile ID SDK flow, the QR panel's logic,
the manual upload form's fields, or the admin identity screens.

## Left to the builder
Exact copy (home voice), component split of the 660-line page, the safe-next
helper's home (a small `lib/` function, checked by a Node script like
`check:price`).
