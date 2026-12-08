# 16 · Delivery methods, delivery fees and returns

Status: agreed 8 Dec 2026. D1–D3 built (8 Dec 2026). The open questions about damage in delivery are listed near the end; they are to be discussed before that part is built. This builds on `13_delivery_and_release.md`, which sets the deadlines and timers.

## Why

Many sellers don't use a courier with tracking numbers. They send phones through a bus park: a driver takes the parcel, and the buyer collects it at the arrival park. There's no tracking number, just the park, the driver's name and the driver's phone number. If we only accept tracked couriers, those sellers will trade off Scrowpoint. So we support park delivery properly, warn sellers about the risk, and make the seller responsible for the driver they choose.

## Where we are today

- **Delivery isn't charged.** The buyer pays the item price plus our 2.5% fee. There is no delivery fee on the order.
- **The listing form shows a made-up delivery fee.** It adds a fixed ₦4,500 "Insured Waybill & Tamper-Seal Dispatch" line to the buyer's estimate, and has a GIG / DHL / Kwik picker. Neither is saved or charged (`seller/post-gadget/page.tsx`).
- **Shipping** asks for a courier name, a tracking number, a packing photo and the last 4 digits of the IMEI. Both courier and tracking are free text, so sellers squeeze park details into them. A driver's phone number typed in the trade chat gets hidden by the chat filter.
- **Returns** use the same kind of form, filled in by the buyer. Nothing says who pays for the return.

## Delivery methods

The seller picks the methods they accept when listing; the buyer picks one at checkout.

| Method | What the seller records when sending | When the 48h inspection starts |
|---|---|---|
| **Courier** (GIG, DHL, Kwik, any courier with tracking) | Courier, tracking number, packing photo, last 4 of the IMEI (as today) | The buyer taps "I've received it", or the seller uploads proof of delivery and the buyer has 24h to object (as in doc 13) |
| **Park / driver** | Departure park, arrival park, driver's name, driver's phone, waybill or receipt photo, photo of the sealed parcel with the driver, last 4 of the IMEI | The buyer taps "I've collected it". If they don't, the seller can upload the arrival park's waybill photo and the buyer has 24h to object |
| **Meet in person** | The buyer's 6-digit hand-off code (designed in doc 13, Part 2) | At hand-off |

- **The driver's phone is a field of its own.** It's shown only to the buyer and seller of that order, in the escrow room, never in the chat. So the chat filter doesn't need an exception.
- **Expected arrival** for park delivery: 3 days within a state and 7 days between states, the same as for couriers.

## Warning to sellers

Shown when the seller chooses park delivery on the listing form, and again when they mark the order sent.

> Use a reliable courier or driver. Scrowpoint holds the buyer's payment until the phone arrives and is checked, but we aren't responsible for a phone that is lost or damaged on the way. If a phone goes missing in delivery, the buyer is refunded and you'll need to take it up with the driver or courier.

- The first sentence matters. We protect the payment, not the parcel; saying only "we aren't liable" would make buyers doubt the escrow itself.
- The same wording goes into the terms of service. It's added to the questions for the fintech lawyer in doc 13.

## Who pays for delivery

The buyer, as is normal in Nigeria. The seller picks one option per listing:

1. **Delivery fee at checkout.** The seller sets two prices: within their state, and to other states. The buyer pays the fee with the order, and it's held in escrow.
   - On release, the seller gets the item price plus the delivery fee.
   - If the seller never sends the phone, the buyer gets the delivery fee back with everything else.
   - Our escrow fee (5%, 2.5% or 1.5% by price) is on the item price only, not on delivery. Paystack's processing fee does cover it.
2. **Buyer pays on collection.** The buyer pays the driver or park when collecting, which is common at parks. No delivery money passes through us. Checkout says so clearly: "You'll pay for delivery when you collect it."

A seller who wants to offer free delivery builds it into the item price and picks option 1 with a fee of zero.

## Lost in delivery

The seller carries the loss, because they chose the driver or courier.

- The buyer reports "Not received" after the expected date, as in doc 13.
- If the seller can't show proof that it arrived (the buyer's collection, or the arrival waybill), the buyer gets a full refund.
- The seller takes it up with the driver, park or courier. Couriers that sell insurance handle the claim with the seller.

## Returns

The buyer can send a return any way they like, including through a park. The return address is shown only once a return is agreed.

| Who was at fault | Who pays for the return | What the buyer gets back |
|---|---|---|
| **Seller** (fake, faulty, not as described) | The seller. The buyer pays the courier or driver and uploads the receipt; the mediator records the amount, and it's taken from the seller's next payouts or wallet balance | Full refund, including the delivery fee they paid |
| **Buyer** (the claim fails) | The buyer, both ways | Nothing; the phone goes back to them and the seller is paid |
| **Change of mind** | No return | Not offered |

Until it's automated, the mediator decides who was at fault and records the return cost by hand.

## Damage in delivery (to discuss later)

Agreed so far: damage in delivery goes to mediation, and both sides can agree to split the item price 50/50.

To decide before building it:

1. **Both sides must agree in the app.** If either says no, the mediator decides on the evidence: the packing photo and the IMEI check often show whether the phone was already damaged when it left. If it was, it isn't delivery damage, and the seller carries it.
2. **What happens to the phone in a split:**
   - The buyer keeps the damaged phone and gets half the item price back; the seller gets the other half.
   - Or the buyer returns it and gets a full refund, with the return paid as in "Returns".
   The buyer chooses which.
3. **Our 2.5% fee in a split.** Suggested: we keep it, because the trade went through.
4. **Fixed 50/50, or a percentage the mediator suggests** (a cracked screen versus a dead board). Suggested: fixed 50/50 to start, and add custom percentages if disputes show the need.
5. **The liability wording** in the terms of service, checked by the lawyer.

## Courier partner (later)

A delivery aggregator (one company whose service books many couriers) would give delivery quotes at checkout and tracking we can read automatically. The 48h inspection could then start by itself, and most "not received" disputes would go away. Candidates to look into: Shipbubble, Sendbox, Terminal Africa. Their current prices and terms haven't been checked. Take this on once real orders show where delivery causes problems.

## Build order

| # | Item | Notes |
|---|---|---|
| D1 | Remove the made-up ₦4,500 fee and courier picker from the listing form | Built |
| D2 | Delivery methods and delivery fee on listings, checkout and the escrow total | Built. Seller sets within-state and other-state fees, or "buyer pays on collection". Fee held in escrow, paid on release, refunded with the item, kept by the seller in a 50/50 split |
| D3 | Park / driver delivery | Built: park and driver fields, the driver's phone in the escrow room and email, "I've collected it", the seller warning. Not built: the arrival-waybill fallback (the seller uploads proof of arrival and the buyer has 24h to object), which couriers don't have either yet |
| D4 | Return costs | Mediator records the return cost; it's taken from the seller's next payouts |
| D5 | Damage in delivery | After the questions above are decided |
| D6 | Courier partner | After launch |
