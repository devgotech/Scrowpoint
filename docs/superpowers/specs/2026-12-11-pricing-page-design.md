# Pricing page (R6), design

Approved by the owner on 11 Dec 2026 ("Approve design").

## Why
Visitors reach `/pricing` from the new home page (nav "Fees", the fees
section's "See how fees work"). Today it is an all-caps editorial page with
SaaS tier cards. It should answer one question fast, "what will I pay, and
what does the seller get?", in the home page's voice and look.

## Goals
- The calculator is the first thing on the page.
- Numbers come only from `lib/escrowFees.ts` (`estimateEscrow`,
  `ESCROW_FEE_BANDS`), the same code the home page uses; checkout still shows
  the server's own quote.
- Same look and parts as the home page (`components/home/parts.tsx`: container,
  `SectionHeading`, `FOCUS_RING`, link styles, `PRESS_STEP`; `CtaPair`).
- WCAG 2.2 AA; mobile-first; reduced motion respected.

## Non-goals / anti-goals
- No tier cards, no "Most common" badge, no preset amount buttons, no "copy
  estimate", no "Start a trade" button from the calculator.
- No figure on this page (the home page carries them).
- No all-caps headings, `[01]` labels or breadcrumb.

## The page, top to bottom
1. **Calculator (first screen).** Plain h1 (sentence case) and one line.
   - One labelled price input, `inputMode="numeric"`, grouped thousands as you
     type (₦ prefix shown beside it, not typed). Starts at ₦300,000 (the home
     page's worked example).
   - Folded under a "Seller charges delivery?" disclosure: an optional delivery
     fee input, capped at ₦100,000 (as the current calculator does).
   - The result, live: item price, delivery (only when set), escrow fee with
     its rate, Paystack's payment fee, **total you pay**, and a highlighted line
     "The seller gets ₦X" (item price + delivery). Announced politely to screen
     readers (one `aria-live` summary, not every keystroke spam: debounce).
   - Empty or ₦0: no result rows; a short hint to enter a price. Above
     ₦50,000,000: an error under the field ("Enter a price up to ₦50,000,000.").
     Paste of "₦1,200,000" or "1 200 000" works (digits kept).
   - One small line: "Estimate. Checkout shows the exact amount before you pay."
2. **Fee table.** The three bands from `ESCROW_FEE_BANDS` (5% up to ₦150,000,
   2.5% up to ₦750,000, 1.5% above), plus "Sellers pay no fee" and one line on
   Paystack's fee (1.5% + ₦100, ₦100 waived under ₦2,500, capped at ₦2,000).
   Band edges: ₦150,000 is 5%, ₦150,001 is 2.5% (the fee code already does it).
3. **FAQ.** 5–6 questions as native `<details>` accordions, built like the home
   page's FaqSection (first open), plus FAQPage JSON-LD from the same list.
   Topics: when the seller is paid; who pays the fee and why; what Paystack's
   fee is; delivery fees; refunds and the fee if a dispute is won; does the
   seller pay anything.
4. **Closing.** One line and `CtaPair` (Browse gadgets / Sell a gadget).

## Page level
- Server page with metadata (title, description with "escrow fee", canonical
  `${SITE.url}/pricing`, og), only the calculator is a client component.
- Navbar and Footer as today.
- Delete `PricingTierCards.tsx` and the old `EscrowFeeCalculator.tsx` and their
  sandbox entries once nothing imports them.

## Left to the builder
Exact copy (plain, sentence case, copy-lint 0 FAIL), spacing, and the
calculator's layout at each width, within the home page's system.
