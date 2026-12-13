# Trust and safety page (R7), design

Approved by the owner on 11 Dec 2026 ("Okay carry it out").

## Why
`/trust-and-safety` is linked from the nav, footers, the home page's
protection section and support. Today it is in the old look (all-caps h1,
`[01]` labels, breadcrumb) and explains the same idea four times (a 4-tab
comparison widget, four pillar cards, a five-step timeline, an accordion),
with scare copy ("100% Loss of Device & Cash"). It should show how the money
is held once, name the real risks calmly, then give the rules.

## Goals
- Same look and parts as the home and pricing pages
  (`components/home/parts.tsx`, `SectionHeading`, `FOCUS_RING`, link styles,
  `PRESS_STEP`, `HomeSection`/`Container`).
- A server page with its own metadata (title, description, canonical and
  og:url `${SITE.url}/trust-and-safety`, og:image `/og-home.png` 1200x630,
  summary_large_image), like `app/(marketing)/pricing/page.tsx`.
- Every rule stated matches core-backend; the builder cites file:line for
  each number in the report.
- WCAG 2.2 AA; mobile-first; reduced motion respected (the figures already
  rest under it).

## Non-goals / anti-goals
- No comparison widget, pillar cards, five-step timeline, breadcrumb, all-caps
  headings, `[01]` labels, mono labels, or scare copy (no "100%", no "loss").
- No second call to action. No new figures: reuse the home page's.
- Trust green only for escrow (held money); neutral icons otherwise.

## The page, top to bottom
1. **Opening.** h1 "How Scrowpoint keeps your money safe" and one line.
   **Fig 1** = the home `HeroFigure`, with a three-step caption under it
   (an ordered list): "You pay. Scrowpoint holds the money." / "The seller
   sends the device." / "You check it for 48 hours, then the seller is paid."
2. **Paying a stranger.** **Fig 2** = the home `BalanceScaleFigure`, beside
   the real problems in calm words (fake bank alerts, the device isn't what was
   listed, nobody to call once the money is gone), each answered by what
   Scrowpoint does. Reuse the home `PAINS` content where it fits; a plain
   `SectionHeading` (not the scroll-lit heading) is fine.
3. **The rules.** The shared `FaqSection` (native details/summary; screen
   readers announce open/closed, which meets the card's "aria-expanded" ask),
   with a trust-specific list and heading. Items (wording the builder's, facts
   from the backend):
   - Your 48 hours to check the device (what to check, how to report).
   - The seller has 3 days to send it (the extension and what happens after).
   - Keep the trade and the chat on Scrowpoint.
   - Fake, stolen or locked devices.
   - How a mediator decides a problem (evidence windows).
   - Seller strikes (3 in 90 days pauses listings).
   - How and when sellers get paid.
   FaqSection's trailing "more questions" link must be overridable (it is
   fixed to home content today); add an optional prop, home output unchanged.
   FAQPage JSON-LD from the same list.
4. **Closing.** One button, "Browse gadgets" (to the marketplace).

## Removed
`ProtocolComparisonWidget`, `TrustPillarsGrid`, `EscrowTimelineExplainer`,
`PolicyAccordion` (and sandbox / `app/pages` gallery entries: the gallery shows
the real route in an iframe, as for pricing), if nothing else imports them.
The page's dead `onNavigate*` props go.

## Left to the builder
Exact copy (home voice, `copy-lint` clean), section spacing, whether Fig 2's
problems are a list or short rows.
