# 16 · Delivery methods, delivery fees and returns

Status: agreed 8 Dec 2026. D1–D3 built (8 Dec 2026). Damage in delivery decided and built as D5 (9 Dec 2026). This builds on `13_delivery_and_release.md`, which sets the deadlines and timers.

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

## Damage in delivery (D5, decided 9 Dec 2026)

We looked at what others do before building the agreed 50/50 split. eBay lets a seller offer a partial refund that the buyer may accept and keep the item; when they don't agree, the buyer returns it for a full refund and the seller pays the return. eBay doesn't impose a partial refund. None of eBay, Escrow.com, Back Market or Swappa uses a fixed 50/50. So instead of a fixed split:

1. **The seller can answer a dispute with an offer** of part of the item price back, instead of accepting a return or contesting. The site suggests 25%, 50% and 75%; any amount above zero and below the item price works. Not for "never arrived" (nothing to keep) or "counterfeit, locked or blacklisted" (the buyer mustn't keep it).
2. **Both sides agree in the app:** if the buyer accepts, they keep the device and get the offer back; the seller gets the rest of the item price and any delivery fee. The dispute ends.
3. **If the buyer declines, or doesn't answer within 48 hours, a mediator decides** (changed 9 Dec 2026; the first build started a return instead). The seller can make another offer while the mediator has the case.
4. **A mediator can suggest an amount.** Both sides must accept within 48 hours; a no or no answer leaves it with the mediator.
5. **A mediator rules** a full refund (device returned), a release to the seller, or a **partial refund of an amount they set** (the buyer keeps the device). There's no fixed 50/50 ruling any more. A ruling closes any offer still waiting.
6. **Our fees aren't refunded on a partial refund,** agreed or ruled, because the trade went through.
7. **The liability wording** in the terms of service is checked by the lawyer (P10).

## Courier partner (later)

A delivery aggregator (one company whose service books many couriers) would give delivery quotes at checkout and tracking we can read automatically. The 48h inspection could then start by itself, and most "not received" disputes would go away. Candidates to look into: Shipbubble, Sendbox, Terminal Africa. Their current prices and terms haven't been checked. Take this on once real orders show where delivery causes problems.

## Build order

| # | Item | Notes |
|---|---|---|
| D1 | Remove the made-up ₦4,500 fee and courier picker from the listing form | Built |
| D2 | Delivery methods and delivery fee on listings, checkout and the escrow total | Built. Seller sets within-state and other-state fees, or "buyer pays on collection". Fee held in escrow, paid on release, refunded with the item, kept by the seller in a 50/50 split |
| D3 | Park / driver delivery | Built: park and driver fields, the driver's phone in the escrow room and email, "I've collected it", the seller warning. Not built: the arrival-waybill fallback (the seller uploads proof of arrival and the buyer has 24h to object), which couriers don't have either yet |
| D4 | Return costs | Mediator records the return cost; it's taken from the seller's next payouts |
| D5 | Damage in delivery | Built (9 Dec 2026): seller offers part of the price back, buyer accepts or a mediator decides; mediator can suggest or rule an amount |
| D6 | Courier partner | After launch |
