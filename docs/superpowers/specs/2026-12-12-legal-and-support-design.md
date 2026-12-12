# Legal and support pages (R8), design

Approved by the owner on 12 Dec 2026 ("Approve design").

## Why
`/legal/[slug]` (9 documents from `lib/legalDocuments.ts`) and `/support` are
still in the old look: all-caps h1s with an orange full stop, two h1s on
legal, 12-14px body text, document IDs (`SPP-POL-2026-001`...), a "Payments by
Paystack" pill, sidebar badges ("48h check", "Paystack", "Smile ID"), a
"v2.026" chip, green icons and boxes, a hand-rolled button that turns orange,
and three names for the dispute action. Unknown legal slugs silently show
Buyer Protection.

## Goals
- Same look and parts as home, pricing and trust (`components/home/parts.tsx`,
  `components/ui/button.tsx`, `FaqSection`).
- Server pages with metadata (title, description, canonical, og), like
  `app/(marketing)/pricing/page.tsx`; client islands only where needed (legal
  phone menu, support chat button).
- WCAG 2.2 AA: one h1, headings in order, 16px body text, 44px targets on
  phones, visible focus, 4.5:1 text, `aria-current` on the current document.
- Plain words, sentence case (context_docs/17_ui_redesign.md).

## Legal
- One h1: the document title. One quiet line under it: "Last updated <the
  document's effective date>". Clause titles are h2; body text 16px.
- Removed: `docId` (field and data), the Paystack pill, sidebar badges, the
  version chip, "Legal & Trust Shield", jurisdiction bar, Print button, the
  "TRUST & LEGAL." header and breadcrumb.
- The summary box stays, in neutral (not trust green).
- "Questions? support@scrowpoint.com" is a `mailto:` link (and the plain
  emails in the document data render as links where they appear).
- Sidebar: a plain list of the 9 documents, the current one marked with
  `aria-current="page"`; on phones a simple menu (client island). One list of
  titles shared by the sidebar and the documents (no second copy).
- Unknown slug: `notFound()` (the site 404). `generateStaticParams` from the
  document keys; `generateMetadata` per document.
- Slugs unchanged (`kyc-policy` keeps its address; its title becomes
  "Identity verification").
- The documents' wording is not rewritten (lawyer review P10); only
  presentation, the doc IDs and link markup change.

## Support
- h1 "Help and support", one line.
- Common questions: the six answers through `FaqSection` (same look as home);
  the anchors `how-escrow-works`, `inspection`, `payouts`, `disputes`,
  `identity`, `account` keep working (the chat's quick links use them).
- Ways to reach us: "Start a chat" as the one primary button (shared
  `Button`, client island firing the existing `sp_open_live_chat` event);
  email as a link; "Problem with an order? Open the order and choose Report a
  problem" linking to `/escrow`; security issues by email. Neutral icons.
- "Report a problem" is the one name for the dispute action wherever users
  see it: the support page, the chat quick links (`FAQQuickLinks`), the report
  dialog (`ReportDialog`), the return forms (`ReturnForms`, "Report a Problem"
  capitalised), and the waitlist's "open a dispute" line. The legal
  documents' own text is left as it is.

## Non-goals
No change to legal document wording, slugs, the site 404 page (logged on the
board), the chat window itself, or backend.

## Left to the builder
Exact support copy (home voice, copy-lint clean), layout widths, the phone
menu control.
