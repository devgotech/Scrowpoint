# Pricing page (R6) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/pricing` as calculator first, fee table, FAQ and closing, in the home page's look.

**Architecture:** A server page (`app/(marketing)/pricing/page.tsx`) with metadata and FAQPage JSON-LD; one client component for the calculator; all copy in `components/pricing/pricingContent.ts`; all numbers from `lib/escrowFees.ts`. Reuses `components/home/parts.tsx` and `CtaPair`.

**Tech Stack:** Next.js 16 app router (`cacheComponents: true`), React 19, Tailwind v4 tokens in `app/globals.css`. No test runner in frontend-web: pure helpers are checked with a Node script run through `node --experimental-strip-types`.

**Spec:** `docs/superpowers/specs/2026-12-11-pricing-page-design.md`

## Global Constraints

- Numbers only from `lib/escrowFees.ts` (`estimateEscrow`, `escrowFeeRate`, `paystackFee`, `ESCROW_FEE_BANDS`); no fee number typed into copy by hand except through those.
- Calculator starts at ₦300,000; price max ₦50,000,000; delivery max ₦100,000; `inputMode="numeric"`.
- Sentence case, plain words, copy-lint (`node C:/Users/james/.claude/skills/design-taste-frontend/scripts/copy-lint.mjs <file> --kind software`) 0 FAIL.
- WCAG 2.2 AA: visible linked labels, errors under the field and announced, 44px targets on phones, visible focus, 4.5:1 text; never white text on #FF5A25.
- No tier cards, presets, copy-estimate, trade button, all-caps headings, `[01]` labels, breadcrumb or figure.
- Do not commit; the owner reviews screenshots first. Never touch core-backend, env files, `.claude`, `.vscode`, AGENTS.md.

## Review Focus

- Pasted or typed "₦1,200,000", "1 200 000", "abc", leading zeros: digits kept, field shows grouped thousands, caret does not jump to an odd place mid-number.
- Band edges: ₦150,000 → 5%, ₦150,001 → 2.5%, ₦750,000 → 2.5%, ₦750,001 → 1.5%.
- Empty / ₦0: no result rows, a hint instead; > ₦50,000,000: error under the field, result hidden.
- Screen readers: one polite live summary after typing settles, not one per keystroke.
- Delivery fee folded away by default; when set it shows in the result and in "The seller gets".

---

### Task 1: Calculator

**Files:**
- Create: `frontend-web/lib/priceInput.ts`
- Create: `frontend-web/components/pricing/pricingContent.ts`
- Create: `frontend-web/components/pricing/PriceCalculator.tsx` (`"use client"`)
- Create: `frontend-web/scripts/check-price-input.ts` (Node check, not shipped)

**Interfaces:**
- Produces: `parseNairaInput(raw: string): number` (digits only, `NaN`-free, 0 for empty), `groupThousands(n: number): string`, `PRICE_MAX = 50_000_000`, `DELIVERY_MAX = 100_000`, `START_PRICE = 300_000` in `lib/priceInput.ts`.
- Produces: `PriceCalculator()` (no props) and `PRICING` copy object in `pricingContent.ts` used by Task 2.

- [ ] **Step 1: Write the check** in `scripts/check-price-input.ts`: asserts `parseNairaInput("₦1,200,000") === 1200000`, `("1 200 000") === 1200000`, `("abc") === 0`, `("") === 0`, `("007") === 7`; `groupThousands(1200000) === "1,200,000"`; and through `estimateEscrow`: rate at 150000 is 0.05, at 150001 is 0.025, at 750000 is 0.025, at 750001 is 0.015.
- [ ] **Step 2: Run it, expect failure** (module missing): `node --experimental-strip-types scripts/check-price-input.ts`.
- [ ] **Step 3: Implement `lib/priceInput.ts`.**
- [ ] **Step 4: Run the check, expect "ok".**
- [ ] **Step 5: Build `PriceCalculator`** to the spec's section 1: labelled price field with ₦ shown beside it; delivery field inside a disclosure "Seller charges delivery?"; result as a `<dl>` (item price, delivery when > 0, escrow fee with rate, Paystack fee, total you pay, highlighted "The seller gets ₦X"); empty → hint; over max → error linked with `aria-describedby` and `aria-invalid`; one visually hidden `aria-live="polite"` summary updated ~600 ms after typing stops; estimate note line. Keep the caret sensible when regrouping digits.
- [ ] **Step 6: tsc, eslint on the new files, copy-lint on `pricingContent.ts`.**

### Task 2: Page, fee table, FAQ, closing, clean-up

**Files:**
- Modify: `frontend-web/app/(marketing)/pricing/page.tsx` (rewrite as a server page)
- Create: `frontend-web/components/pricing/FeeTable.tsx`, `frontend-web/components/pricing/PricingFaq.tsx`
- Delete: `frontend-web/components/marketing/PricingTierCards.tsx`, `frontend-web/components/marketing/EscrowFeeCalculator.tsx`, and their entries/imports in `frontend-web/app/sandbox/page.tsx` (grep first; delete only if nothing else imports them)
- Modify: `CHANGELOG.md` (one entry at the top of [Unreleased], "Pricing page (R6)")

**Interfaces:**
- Consumes: `PriceCalculator`, `PRICING` (Task 1); `Container`/`HomeSection`, `SectionHeading`, `FOCUS_RING`, `TEXT_LINK`, `STANDALONE_LINK`, `LINK_LABEL` from `components/home/parts.tsx`; `CtaPair`; `SITE` from `components/home/homeContent.ts`; `ESCROW_FEE_BANDS` / `paystackFee` from `lib/escrowFees.ts`.

- [ ] **Step 1: Rewrite the page:** metadata (title "Fees for buying and selling gadgets | Scrowpoint" or similar, description with "escrow fee", canonical and og:url `${SITE.url}/pricing`), Navbar, h1 + calculator first, FeeTable, PricingFaq (native `<details>`, first open, same look as `components/home/FaqSection.tsx`), closing line + `CtaPair`, Footer; FAQPage JSON-LD from the same FAQ list.
- [ ] **Step 2: FeeTable** from `ESCROW_FEE_BANDS` (labels as the home page derives them), "Sellers pay no fee", and the Paystack fee line.
- [ ] **Step 3: Remove** the tier cards and old calculator files and sandbox entries.
- [ ] **Step 4: Verify:** `npx tsc --noEmit -p .`, eslint on changed files, copy-lint 0 FAIL on content files, `curl -s http://localhost:3002/pricing` shows the h1, the fee table, every FAQ answer and the JSON-LD; in a browser at 1440, 820 and 390: calculator works, band edges correct, empty/over-max states, delivery disclosure, keyboard-only use, no horizontal scroll; first screen shows the calculator at 1440x900 and 390x844.
- [ ] **Step 5: CHANGELOG entry.**
