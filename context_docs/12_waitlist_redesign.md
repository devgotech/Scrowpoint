# Waitlist page redesign (W5)

Plan agreed before the build, 6 Dec 2026. Scope: hero, problem + FAQ, and the
closing call to action. Nothing else on the page.

## What a pre-launch waitlist page needs

These are the common practices for pre-launch pages for marketplaces and fintech
products:

1. **One promise, said once.** The page leads with a headline that names the
   outcome ("buy and sell gadgets without the risk"), followed by one supporting line.
2. **A short form above the fold.** Every extra field loses sign-ups. We ask
   for name, email, and whether you want to buy, sell or both. Phone, city, gadgets and volume
   are dropped. We can ask for them later, in the invite email, when people are more
   committed.
3. **Show how it works, don't describe it.** A picture of the mechanism is easier to read than a
   paragraph about it. Our picture is the escrow bench (Fig 1 below).
4. **Name the pain.** People join because the problem is real to them: fake
   bank alerts, the wrong or faulty device, nobody to call.
5. **Honest proof only.** Real numbers or none. The place count appears once
   50 people have joined. No invented sign-ups or member logos.
6. **Answer objections in a FAQ.** Cover safety, cost, timing, who can sell, and
   where it works. Every answer must match what the product actually does today.
7. **Ask again at the end.** The page closes with a second call to action for people
   who scrolled to read.
8. **Give the person something after sign-up.** They see their place in line,
   get a personal invite link, and receive the confirmation email (already built).

## Reference

polaris.sh is a DNS test tool, so we use **polar.sh** as the reference. We
take its layout: a big two-line headline with the second line in grey, a single
pill button, lots of empty space, and small drawings that explain the product. We use our
own colours and fonts: paper background, ink text, the orange accent, Space Grotesk headings.

## Sections

| # | Section | Content |
|---|---|---|
| 1 | Hero | Small label, two-line headline, short form, "Free to join". Below it, **Fig 1** in a full-width card with a three-step caption. |
| 2 | Problem | "Someone has to go first." **Fig 2** next to three one-line problems. |
| 3 | FAQ | Six questions in an accordion. |
| 4 | CTA | "Be first in line." and a button that scrolls to the form (or shows your place if you've joined). |

## Illustrations (anatomy skill, light theme, animated)

- **Fig 1: Escrow bench.** A buyer tray with a stack of ₦ coins, a vault in the middle,
  and a seller tray. A parcel rides a rail to an inspection stand with a 48-hour
  dial. The loop: the coins go into the vault and are held, the parcel ships, the dial
  sweeps, the vault lamp turns on, and the coins go to the seller. The readout shows the
  current step.
- **Fig 2: Who goes first.** A balance scale with coins on one pan and a parcel
  on the other. It tips back and forth until the escrow block settles it level.

Motion is slow and eased. It stops when off screen, and the figures stand still when the
system asks for reduced motion.

## Facts the copy may use

- Buyer fee: 5% on items up to ₦150,000, 2.5% up to ₦750,000, 1.5% above.
- 48-hour inspection window after delivery.
- Payment goes through Paystack. Sellers verify their ID (Smile ID) before payouts.
- Nigeria only at launch.
- **Do not promise** fee waivers or "first 5 trades free". None of this is built.
