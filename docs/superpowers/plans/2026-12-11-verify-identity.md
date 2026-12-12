# Verify identity and phone handoff (R4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move `/verify-identity` and `/kyc-handoff` into the sign-in frame with plain screens, role-aware next steps and a retryable handoff.

**Architecture:** Both routes render inside the `(auth)` frame (`AuthHeader`, centred main, `MinimalistAuthFooter`), by moving them into `app/(auth)/` or by a layout that reuses the same frame; URLs unchanged. The 660-line verify page is split into a state container plus small screen components under `components/kyc/`. A pure `safeNextPath` helper in `lib/` decides where to go after success.

**Tech Stack:** Next.js 16 app router (`cacheComponents: true`), React 19, Tailwind v4 tokens in `app/globals.css`. Pure helpers are checked with a Node script through `node --experimental-strip-types` (see `scripts/check-price-input.ts`, `npm run check:price`).

**Spec:** `docs/superpowers/specs/2026-12-11-verify-identity-design.md`

## Global Constraints

- URLs stay `/verify-identity` and `/kyc-handoff`; `lib/protected-routes.ts`, `proxy.ts`, `lib/app-chrome.ts` and `lib/launch-mode.ts` keep treating them as today.
- No jargon in user copy: KYC, protocol, biometric, merchant, NIMC, Desk; sentence case; no all-caps or mono labels; "Smile ID" may appear at most once in small text. copy-lint (`node C:/Users/james/.claude/skills/design-taste-frontend/scripts/copy-lint.mjs <file> --kind software`) 0 FAIL on content files.
- No raw provider or backend error text shown to users; map to plain sentences.
- Phone handoff mode (`?device=phone`) never redirects after success.
- No backend changes; Smile ID SDK flow, QR panel logic and manual upload fields unchanged.
- WCAG 2.2 AA: one h1 per screen, status changes announced politely, 44px targets on phones, visible focus, 4.5:1 text; never white text on #FF5A25; reduced motion respected.
- Do not commit; the owner reviews screenshots first. Never touch core-backend, env files, `.claude`, `.vscode`, AGENTS.md, `frontend-web/.taste-skill`.

## Review Focus

- `?next=` abuse: `//evil.com`, `https://evil.com`, `/\evil.com`, `javascript:`, encoded slashes, staff paths for a non-staff user: all fall back to the role default.
- A fresh account (`status` pending, `stage` not_started) sees the start screen, not "We're checking your ID".
- Polling stops on approved/rejected and on unmount; "Try again" after a rejection shows the start flow, not the old failed screen.
- Handoff: 401 shows the expired message with no retry; status 0 and 5xx show "Try again", which redeems the same kept code; 429 shows the too-many-attempts message.
- Phone mode success shows "go back to your computer" and does not navigate.

---

### Task 1: Safe next path and the verify page

**Files:**
- Create: `frontend-web/lib/safeNext.ts`; `frontend-web/scripts/check-safe-next.ts`; script `"check:next"` in `frontend-web/package.json`
- Modify/move: `frontend-web/app/(onboarding)/verify-identity/page.tsx` into the sign-in frame
- Create: screen components under `frontend-web/components/kyc/` (start, waiting, failed, verified) and `frontend-web/components/kyc/verifyContent.ts` (all copy)
- Modify: `frontend-web/components/kyc/ContinueOnPhonePanel.tsx`, `IdDetailsForm.tsx`, `ManualIdUploadForm.tsx` (copy only, where they carry jargon)

**Interfaces:**
- Produces: `safeNextPath(raw: string | null | undefined, opts: { isStaff: boolean }): string | null` (a same-site path or null); `afterVerifyPath(role: string, next: string | null): string` (next, else `/seller/post-gadget` for sellers, else `/marketplace`).

- [ ] **Step 1: Write the check:** `safeNextPath("/gadget/12")` → "/gadget/12"; `("//evil.com")`, `("https://evil.com")`, `("/\\evil.com")`, `("javascript:alert(1)")`, `("%2F%2Fevil.com")`, `("")`, `(null)` → null; a staff path (as `pathAfterSignIn` in `components/auth/authFlow.ts` defines them) with `isStaff:false` → null; `afterVerifyPath("seller", null)` → "/seller/post-gadget", `("buyer", null)` → "/marketplace", `("buyer", "/wallet")` → "/wallet".
- [ ] **Step 2: Run it, expect failure** (module missing).
- [ ] **Step 3: Implement `lib/safeNext.ts`**, then run the check, expect "ok".
- [ ] **Step 4: Rebuild the verify page** to the spec's Screens section: sign-in frame; loading state until the first status; start, waiting, failed, verified screens; polling every 5 s that stops on a terminal state and on unmount; backend statuses only (drop "verified", "pending_review"); success goes to `afterVerifyPath(user.role, safeNextPath(searchParams.next, ...))` unless phone mode; plain error mapping; one polite live region for status changes.
- [ ] **Step 5: Verify:** tsc, eslint on changed paths, `npm run -s check:next`, copy-lint on `verifyContent.ts`.

### Task 2: Handoff page, links in, clean-up

**Files:**
- Modify/move: `frontend-web/app/kyc-handoff/page.tsx` into the sign-in frame
- Modify: `frontend-web/components/Navbar.tsx`, `components/wallet/WarningStrip.tsx`, `components/settings/KYCStatusBadge.tsx`, `app/(protected)/seller/post-gadget/page.tsx` (pass `?next=` with the current path), `components/footers/MarketingFatFooter.tsx` (plain label)
- Modify: `frontend-web/app/pages/page.tsx` (iframe of `/verify-identity` as for pricing; drop the `onCompleteKyc`/`onNavigateHome` props)
- Modify: `CHANGELOG.md` (entry at the top of [Unreleased], "Verify your ID (R4)")

**Interfaces:**
- Consumes: `safeNextPath` (Task 1) is not needed here; links only build `?next=` with `encodeURIComponent(pathname + search)`.

- [ ] **Step 1: Handoff:** keep the code in a ref before scrubbing the URL; messages per the spec (missing, 401 expired, 0/5xx network with "Try again" that redeems the kept code, 429 too many attempts); success unchanged (`markAuthSession`, replace to `/verify-identity?device=phone`).
- [ ] **Step 2: Links in** carry `?next=`; footer label plain.
- [ ] **Step 3: Verify:** tsc, eslint, copy-lint; in a browser (staging test seller and buyer accounts from memory, never written to the repo or chat) at 1440 and 390: each screen, buyer and seller success paths with and without `next`, handoff with a bad code (401 message), with the API unreachable (network message, Try again), keyboard-only, no horizontal scroll at 320.
- [ ] **Step 4: CHANGELOG entry.**
