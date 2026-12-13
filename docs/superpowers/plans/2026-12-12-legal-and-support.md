# Legal and support pages (R8) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/legal/[slug]` and `/support` in the home page's look, with one h1, 16px text, 404 for unknown slugs and one name for the dispute action.

**Architecture:** Both become server pages with metadata, following `app/(marketing)/pricing/page.tsx`. Legal uses `generateStaticParams`/`generateMetadata`/`notFound()` over `lib/legalDocuments.ts`; small client islands for the legal phone menu and the support chat button.

**Tech Stack:** Next.js 16 app router (`cacheComponents: true`), React 19, Tailwind v4 tokens in `app/globals.css`.

**Spec:** `docs/superpowers/specs/2026-12-12-legal-and-support-design.md`

## Global Constraints

- Slugs unchanged: buyer-protection, seller-guarantee, dispute-resolution, escrow-agreement, escrow-rules, kyc-policy, prohibited-items, privacy, terms. Every existing link into them keeps working.
- Legal document wording unchanged except removing `docId` and turning plain email addresses into `mailto:` links.
- Sentence case, plain words, no all-caps, mono labels or orange full stops; copy-lint (`node C:/Users/james/.claude/skills/design-taste-frontend/scripts/copy-lint.mjs <file> --kind software`) 0 FAIL on new content files.
- Trust green only for held money; icons neutral.
- WCAG 2.2 AA: one h1 per page, headings in order, 16px body text, 44px targets on phones, visible focus, 4.5:1 text; never white text on #FF5A25; `aria-current="page"` on the current document.
- Shared parts only (`components/home/parts.tsx`, `components/ui/button.tsx`, `FaqSection`); no new colours.
- Do not commit; the owner reviews screenshots first. Never touch core-backend, env files, `.claude`, `.vscode`, AGENTS.md, `frontend-web/.taste-skill`.

## Review Focus

- `/legal/xyz` and `/legal/` variants: 404, not Buyer Protection; all nine real slugs render.
- Links from signup consent (`CredentialsStep`), checkout, cookie modal and footers still land on the right document.
- Support anchors `#how-escrow-works`, `#inspection`, `#payouts`, `#disputes`, `#identity`, `#account` open the right answer when linked from the chat.
- "Start a chat" still opens the chat window (event `sp_open_live_chat`).
- No other page changes look because of a shared-component change (FaqSection, Navbar, footers).

---

### Task 1: Legal pages

**Files:**
- Modify: `frontend-web/app/(marketing)/legal/[slug]/page.tsx` (server page)
- Modify: `frontend-web/lib/legalDocuments.ts` (drop `docId`; single title list; "Identity verification" title for kyc-policy)
- Modify or replace: `frontend-web/components/marketing/LegalSidebarNav.tsx`, `frontend-web/components/marketing/ProseTypography.tsx`
- Modify: `frontend-web/app/pages/page.tsx` (legal entry as an iframe of `/legal/buyer-protection`, as for pricing) and any sandbox entry

- [ ] **Step 1:** Rebuild the page to the spec's Legal section: `generateStaticParams`, `generateMetadata` (title "<Document> | Scrowpoint", description from the document summary, canonical `${SITE.url}/legal/<slug>`), `notFound()` for unknown slugs, Navbar, sidebar or phone menu, document, Footer.
- [ ] **Step 2:** Verify: tsc; eslint on changed paths; `curl -s -o /dev/null -w "%{http_code}" http://localhost:3002/legal/xyz` → 404; each of the nine slugs → 200 with exactly one `<h1`; no "SPP-" anywhere in the HTML; screenshots at 1440 and 390.

### Task 2: Support page, one name for the dispute action, CHANGELOG

**Files:**
- Modify: `frontend-web/app/(marketing)/support/page.tsx` (server page); create `frontend-web/components/support/supportContent.ts` and a small client chat button
- Modify: `frontend-web/components/support/**/FAQQuickLinks.tsx`, `ReportDialog.tsx`, `components/escrow/dispute/ReturnForms.tsx`, the waitlist line (dispute wording only)
- Modify: `CHANGELOG.md` (one entry at the top of [Unreleased], "Legal and support pages (R8)", covering both tasks)

- [ ] **Step 1:** Rebuild support to the spec's Support section; FAQPage JSON-LD from the same six answers.
- [ ] **Step 2:** Replace the dispute-action wordings listed in the spec with "Report a problem" (sentence case).
- [ ] **Step 3:** Verify: tsc; eslint; copy-lint on `supportContent.ts`; `curl` `/support` shows one h1, the six answers with their ids, JSON-LD; in a browser at 1440 and 390: "Start a chat" opens the chat, anchors open their answers, keyboard-only use, no horizontal scroll at 320.
- [ ] **Step 4:** CHANGELOG entry.
