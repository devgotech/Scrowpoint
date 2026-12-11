# Home page design (R5)

Date: 11 Dec 2026. Board card: R5 · Home page (needed at launch).

## Intent and the why

The home page (`/`, shown when `NEXT_PUBLIC_LAUNCH_MODE=open`) is the first page people see when marketing brings them in. It replaces today's page (step cards, "ENFORCED" stamps, ALL-CAPS headings, "P2P Escrow Engine v.2026"), which the owner finds unprofessional.

The problem Scrowpoint solves is trust between buyers and sellers of used gadgets in Nigeria: fake bank alerts, items not as listed, sellers who vanish. A visitor should understand, without the page announcing "this is an escrow site", that here the money is held until the buyer has checked the device. The page shows it.

It reads as a story, not a pitch: the problem, how Scrowpoint fixes it, proof, then the invitation. It must look like a professional, established product, feel welcoming and trustworthy, and be built with SEO, copy, product design and marketing in mind.

## Audience

Buyers and sellers, equally. Both get a way in from the first screen.

## Goals

- In the first screen: what Scrowpoint is (gadgets, Nigeria, money held until checked) and the two ways in.
- The money flow is understandable by seeing it, through one interactive, scroll-driven demo.
- Trust built from true, concrete rules, never invented numbers.
- Ranks for searches like "buy used iPhone Nigeria", "safe way to buy phone online Nigeria", "escrow Nigeria".
- WCAG 2.2 AA; fast on a mid-range Android phone on mobile data.

## Non-goals

- The waitlist page (`/waitlist`) stays as it is; it is what signed-out visitors see before launch.
- No new backend endpoints. No reviews, press logos or customer counts until real ones exist.
- No blog or guides in this card (internal links to them can come later).

## Anti-goals (a failure even if it works)

- Invented statistics, testimonials, reviews or press logos.
- An empty-looking shop section at launch.
- Every block fading in on scroll; scroll-jacking; motion that hides content when scripts are slow.
- Jargon or ALL-CAPS labels ("protocol", "enforced", "engine").
- Text that would be false: the fee, the 48 hours and who verifies ID must match the product.

## Facts the page may state (checked in code, 11 Dec 2026)

- Buyers pay an escrow fee added at checkout: 5% up to ₦150,000, 2.5% up to ₦750,000, 1.5% above (`frontend-web/lib/escrowFees.ts`), plus Paystack's payment fee. Sellers pay nothing.
- After delivery the buyer has 48 hours to check the device; if they say nothing, the money is released when the 48 hours end. A problem reported in time keeps the money held while a mediator reviews it.
- Payment is by card or bank through Paystack; Scrowpoint holds it; the seller sees it is held before sending.
- Sellers verify their ID (NIN or BVN) before posting; buyers don't.
- Every listing records the device's IMEI or serial number; the buyer checks it on delivery.
- Delivery: courier with tracking, a motor-park driver, or in person.
- Disputes: mediators decide; a ruling can be appealed.

## Approaches considered

- **A. Story first, with the shop woven in (chosen).** Problem → money-flow demo → shop (only with listings) → protection → sellers → fees → FAQ → close. Tells the trust story first and uses the marketplace as proof; longest to build.
- **B. Marketplace first** (Jiji, Back Market): search, categories and listings on top. Standard for large catalogues, but thin at launch and puts the reason to trust after the stock.
- **C. Escrow service first** (Escrow Village): a pure explainer. Explains trust but hides the marketplace and gives visitors nothing to look at.

The owner chose A, with one rule: the shop section appears only when there are live listings.

## Page structure (decided)

1. **Nav.** Logo, Marketplace, How it works (anchor), Fees, Sign in, and a "Sell a gadget" pill. Phone: a menu button.
2. **Hero, alone on the first screen.** H1 names the category and place (for example "Buy and sell used gadgets in Nigeria, without the risk"; final wording is the copy pass's call within these terms). One sub-line saying the money is held until the buyer has checked the device. Two equal-weight buttons: "Browse gadgets" and "Sell a gadget". One hard fact line (for example "48 hours to check · Sellers ID-verified · Paid through Paystack"). Visual: an anatomy figure (the escrow bench, Fig 1, reworked for the hero, or a new hero figure in the same style), never a photograph. Plays its entrance once on load.
3. **The problem.** "Someone has to go first." with the type moment (words light up as you scroll past) and the three pains: fake bank alerts, not what was listed, nobody to call. Fig 2 (balance scale) may sit beside it.
4. **"Where's your money?"** The main moment and the anchor for "How it works". An interactive, scroll-driven demo built with the anatomy skill: a phone with a price, the buyer pays, the money is held, the phone is delivered, the 48-hour check, the money is released to the seller. A visible branch for "something's wrong": the money stays held and a mediator reviews. Each step names who holds the money and what each side does. Keyboard and button controls let anyone step through without scrolling; under reduced motion it shows as clear static steps. It can evolve the existing escrow bench (Fig 1) rather than start over.
5. **Shop (only when listings exist).** Category links plus up to 8 live listings from `listingsApi`. If the API returns none (or fails), the whole section is not rendered. Never a placeholder.
6. **Protection.** The concrete rules: 48 hours to check, sellers ID-verified, IMEI/serial on every listing, a mediator for disputes, appeals. Short, scannable.
7. **For sellers.** Paid before you ship (you see the money is held), no fake alerts, sellers pay no fee, verify once. Button: "Sell a gadget".
8. **Fees.** One worked example (for example a ₦300,000 phone → 2.5% escrow fee) plus the three bands, linking to `/pricing`.
9. **FAQ.** Visible, in plain words, including "Is it safe to buy a phone online in Nigeria?", "How does escrow protect me?", "What does it cost?", "I sell gadgets. What do I need?", "What if the phone isn't as described?". No waitlist-only questions.
10. **Closing call to action.** Both buttons again.
11. **Footer.** The existing site footer.

## Motion (decided)

- Hero entrance once on load.
- The money-flow demo is driven by scroll inside its own section, with buttons and keys as an alternative.
- One type moment in the problem section.
- Hover and press micro-interactions on cards, photos, buttons and links; figures react to the pointer.
- No section or card fades in on scroll. Under `prefers-reduced-motion` everything rests and stays visible.

## SEO (decided)

- Title about 60 characters, for example "Escrow Marketplace for Used Phones and Laptops in Nigeria | Scrowpoint"; meta description about 150 characters naming the 48-hour check.
- One H1 containing the main terms; headings in order.
- Server-rendered content: the text, steps and FAQ are in the HTML, not only drawn by script.
- JSON-LD: Organization, WebSite with SearchAction (to `/marketplace?q=`), FAQPage matching the visible FAQ.
- Internal links to the marketplace and its categories, `/pricing`, `/trust-and-safety`, `/support`.
- Open Graph and share image.

## Constraints

- Build in `frontend-web` (Next.js 16 app router, React 19, Tailwind v4, tokens in `app/globals.css`); public pages use the waitlist style (sentence case, pill buttons, plain words). Read `node_modules/next/dist/docs/` for this Next version before writing code.
- Taste-skill house rules apply (hero alone on the first screen, one section per screen, equal edges, no captions under images, no invented facts, its finish gate). Pictures are anatomy figures only (owner's decision); no stock photographs.
- WCAG 2.2 AA: 4.5:1 text contrast, never white text on the orange accent, visible focus, 44px targets on phones, reduced motion honoured.
- Waitlist mode is unchanged: before launch, signed-out visitors still get `/waitlist`.
- Nothing is committed or sent to staging until the owner has reviewed screenshots.

## Settled after the builder check (Claude's calls unless marked)

- **Shop data is fetched on the server.** `GET /api/listings` is public (no sign-in; checked against staging). The page fetches up to 8 live listings on the server, from the API's absolute URL, revalidating about every 60 seconds, so the section is in the HTML, never pops in, and is simply absent when there are none or the call fails. No client fetch for this section.
- **Who sees `/`.** Only in open launch mode; waitlist mode is unchanged. Signed-in people see the same page, with the nav showing their account instead of "Sign in" (the existing navbar already does this). No redirect. `app/pages` is an old prototype gallery, out of scope.
- **The figures exist.** Fig 1 is `frontend-web/components/marketing/waitlist/EscrowBench.tsx` and Fig 2 is `.../waitlist/BalanceScale.tsx` (isometric SVG, `components/iso`, with reduced-motion and offscreen pausing already handled). The money-flow demo evolves Fig 1 with the anatomy skill.
- **Links.** In open mode `/marketplace`, `/pricing` and `/trust-and-safety` are open to everyone, so no fallbacks are needed.
- **No animation library.** Motion uses plain React, `requestAnimationFrame`, `IntersectionObserver` and scroll position, as the existing figures do; no CSS scroll-timeline (older Android WebViews). No new dependency.
- **Pictures: figures only (owner's decision, 11 Dec 2026).** No stock or stand-in photographs. The page is illustrated with the anatomy figures; the only photographs are the real listing photos in the shop section, when it shows. This overrides the taste-skill's real-photograph rule; waive that check in its gate with this as the reason.

## Left to the builder

- Final copy within the facts and terms above.
- Which figure leads the hero (Fig 1 reworked or a new one), within the anatomy skill.
- The exact form of the money-flow figure, within the anatomy skill.
- Which old marketing components become unused and are deleted (`HeroSection`, `ValuePropGrid`, etc.), after checking nothing else imports them.
