# Trust and safety page (R7) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/trust-and-safety` as opening with Fig 1, paying a stranger with Fig 2, the rules accordion and one call to action, in the home page's look.

**Architecture:** A server page (`app/(marketing)/trust-and-safety/page.tsx`) with metadata and FAQPage JSON-LD, like `app/(marketing)/pricing/page.tsx`. Copy in `components/trust/trustContent.ts`; figures reused from `components/home` (`HeroFigure`, `BalanceScaleFigure`); rules through the shared `components/home/FaqSection.tsx`.

**Tech Stack:** Next.js 16 app router (`cacheComponents: true`), React 19, Tailwind v4 tokens in `app/globals.css`.

**Spec:** `docs/superpowers/specs/2026-12-11-trust-and-safety-design.md`

## Global Constraints

- Every number in a rule (48 hours, 3 days, 2-day extension, evidence windows, 3 strikes in 90 days, payout timing) is checked in core-backend; the report lists each with file:line.
- Sentence case, plain words, no scare copy ("100%", "loss"), no all-caps, `[01]` or mono labels, no breadcrumb; copy-lint (`node C:/Users/james/.claude/skills/design-taste-frontend/scripts/copy-lint.mjs <file> --kind software`) 0 FAIL.
- One call to action on the page: "Browse gadgets".
- Trust green only for held money; neutral icons otherwise.
- WCAG 2.2 AA: one h1, headings in order, 44px targets on phones, visible focus, 4.5:1 text; never white text on #FF5A25; figures rest under reduced motion.
- The home page's rendered HTML is unchanged by any shared-component change (compare `curl -s localhost:3002/` before and after, ignoring build hashes).
- Do not commit; the owner reviews screenshots first. Never touch core-backend, env files, `.claude`, `.vscode`, AGENTS.md, `frontend-web/.taste-skill`.

## Review Focus

- A rule that contradicts the backend (ship-by, extension, auto-cancel, strikes, evidence windows, payout).
- Two figures on one page: both animate once and rest; no layout shift; no horizontal scroll at 320.
- FaqSection override: home and pricing still show their own "more questions" link; trust shows its own or none.
- Old components still imported somewhere (sandbox, `app/pages`, marketing footers) after deletion: build breaks.
- Links into the page (nav, footers, home protection section, support) still land on `/trust-and-safety`.

---

### Task 1: The page

**Files:**
- Modify: `frontend-web/app/(marketing)/trust-and-safety/page.tsx` (rewrite as a server page; drop the `onNavigate*` props)
- Create: `frontend-web/components/trust/trustContent.ts` (h1, lead, caption steps, problems, `TRUST_FAQS`, heading, meta)
- Create: `frontend-web/components/trust/TrustHero.tsx`, `frontend-web/components/trust/StrangerSection.tsx` (names may differ)
- Modify: `frontend-web/components/home/FaqSection.tsx` (optional prop for the trailing link, default unchanged)
- Modify: `frontend-web/app/pages/page.tsx` (iframe of `/trust-and-safety`, as pricing), `frontend-web/app/sandbox/page.tsx` (remove entries of deleted components)
- Delete (grep first; only if unused elsewhere): `components/marketing/ProtocolComparisonWidget.tsx`, `TrustPillarsGrid.tsx`, `EscrowTimelineExplainer.tsx`, `PolicyAccordion.tsx`
- Modify: `CHANGELOG.md` (entry at the top of [Unreleased], "Trust and safety page (R7)")

**Interfaces:**
- Consumes: `HeroFigure({className})`, `BalanceScaleFigure({className})`, `PAINS`, `SITE` from `components/home`; `FaqSection({items, heading, more?})`; `Container`/`HomeSection`, `SectionHeading`, `FOCUS_RING`, link styles, `PRESS_STEP` from `components/home/parts.tsx`; the primary button style the home `CtaPair` uses.

- [ ] **Step 1: Check the facts** in core-backend (escrow_service.go `InspectionWindow`, ship_deadline.go `ShipByWindow` and the extension/auto-cancel constants, the strike rule, evidence windows, payout on release) and note each with file:line.
- [ ] **Step 2: Write `trustContent.ts`** from the spec's sections 1-4; copy-lint it.
- [ ] **Step 3: Build the page:** metadata (title "How Scrowpoint keeps your money safe | Scrowpoint" or similar, description, canonical and og:url `${SITE.url}/trust-and-safety`, og:image `/og-home.png`), Navbar, opening with h1 and Fig 1 plus the three-step caption as an `<ol>`, paying-a-stranger with Fig 2, the rules via `FaqSection`, closing with one "Browse gadgets" button, Footer; FAQPage JSON-LD from `TRUST_FAQS`.
- [ ] **Step 4: Remove** the old components and their gallery/sandbox entries.
- [ ] **Step 5: Verify:** `npx tsc --noEmit -p .`; eslint on changed paths; copy-lint 0 FAIL; `curl -s http://localhost:3002/trust-and-safety` shows the h1, every rule answer and the JSON-LD; home HTML unchanged; in a browser at 1440, 820, 390 and 320: no horizontal scroll, figures draw, accordion works by keyboard, one h1, 44px targets.
- [ ] **Step 6: CHANGELOG entry.**
