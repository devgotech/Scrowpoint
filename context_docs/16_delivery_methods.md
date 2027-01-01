# 16 · Delivery methods, delivery fees and returns

Status: agreed 8 Dec 2026. D1–D3 built (8 Dec 2026). Damage in delivery decided and built as D5 (9 Dec 2026). Courier partner built as D6 (11 Dec 2026), off until the Terminal Africa keys are set. This builds on `13_delivery_and_release.md`, which sets the deadlines and timers.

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

- **The seller's own courier needs the buyer's address** (built 12 Dec 2026, QA card on order 15EF0812). When the seller books the courier themselves (courier delivery on a listing that doesn't use courier through Scrowpoint), checkout asks for the recipient's name, phone (Nigerian mobile), street, city or area, and state, with the same checks as the D6 address; the state also prices the delivery. The order is refused without it, and so is payment for an older order without one. It's kept apart from the order (`OrderService.shipTo`, saved with the orders) and read through `GET /api/orders/{orderId}/delivery-address`, which has the order's own access (its buyer, its seller, an admin): the seller only once the buyer has paid, in a "Send it to" block while they need to send it and in the "time to ship" email. Never in the chat, order lists, listings or logs. It's deleted 14 days after the order is completed, released, refunded or cancelled (kept while a dispute or appeal is open, since a failed claim sends the phone back to the buyer), and when the buyer deletes their account. Courier through Scrowpoint (D6) keeps its own address flow, below; park delivery and meeting in person ask for none.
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

The buyer can send a return any way they like, including through a park. When a return starts (the seller accepts it, or a refund ruling is final), the seller gives the return address in the escrow room within 48 hours: name, phone, street, city or area, state, and an optional note such as "or send it through Jibowu park, I'll collect". Chat is closed during a dispute and park orders never had an address, so we don't rely on chat for it.

- The buyer's 72 hours to send it start only once the address is in. The seller can correct it until the item is sent; the buyer then gets 72 hours from the correction, never less than they had.
- If the seller gives no address in 48 hours, the buyer is refunded and keeps the gadget. Every ask to the seller (the escrow room, the reminder email and notice) says so plainly: "If we don't get a return address by <deadline, Lagos time>, the buyer is refunded and keeps the gadget."
- Staff on the case can give the seller more time once (24 to 72 hours, 48 by default), with a written reason that only staff see. Both sides are told the new deadline; the buyer's 72 hours still start only once the address is in. The extension is in the audit log with the new deadline only (decided 12 Dec 2026).
- Only the buyer (once the return has started), the seller and staff on the case see it. It is kept apart from the order and dispute, never in chat, notices or emails, and deleted 14 days after the order ends or when the seller deletes their account.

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

## Courier partner (D6, built 11 Dec 2026, off until keys)

Built behind a thin adapter (`core-backend/internal/courier`) with **Terminal Africa** as the first provider, so Shipbubble or another aggregator can replace it. Off unless `COURIER_PROVIDER=terminal` and `TERMINAL_API_KEY` are set (see `ENVIRONMENT_VARIABLES_GUIDE.md`); while it's off nothing in the app changes.

**The admin switch (17 Dec 2026).** On /admin/couriers an admin can turn Courier via Scrowpoint on and off by hand (`POST /api/admin/couriers/switch` with `{"on": true|false}`, admins only; support agents see the status, not the switch). The switch is saved with the app's other state, so it survives restarts and redeploys, and it starts on. The host's setting stays the master: with no `COURIER_PROVIDER` and key it's off whatever the switch says, and the panel says so and disables the switch. Two states in code: `Configured()` (the host has a provider) and `AcceptingNew()` (configured and switched on). **Off (not accepting new) refuses new things only:** live prices, checkout with courier (a price taken before the switch can't be used) and a seller newly choosing or publishing with Courier via Scrowpoint; other delivery methods work. A seller can still edit a listing that already uses it. **Off keeps running for orders already placed:** booking of a courier order that's paid (including one paid after the switch went off, because it was placed before it), the sweep, tracking refresh, provider webhooks, and cancelling the label after a refund. The panel shows "Turned off by <admin> on <date>" (Lagos time), the audit log records `courier.turned_off` / `courier.turned_on` with who and when, and a seller whose listing uses courier sees "Courier via Scrowpoint is paused. Buyers can't check out with it until it's back; other delivery options still work." on the edit listing page and in their listings.

**Address fields Terminal requires.** Every pickup and delivery address sent to Terminal has a second line, an email and a postcode, never empty. Second line: the city or area (we don't store a landmark). Email: `COURIER_CONTACT_EMAIL`, else `SUPPORT_INBOX_EMAIL`, else `support@scrowpoint.com`, the same on both addresses and never a user's own. Postcode: the one the person gave, else the state's main postcode from a small verified table (`courier/postcode.go`), else one generic code. The phone stays the person's so the courier can call.

**How it works**

1. **The seller picks "Courier via Scrowpoint"** as the delivery payment option (`deliveryFeeMode: courier`). It's offered only while couriers are on, needs courier as a delivery method, and needs the seller's pickup address (name, phone, street, city, state) saved on their profile. The pickup address goes to the courier provider only; buyers never see it.
2. **At checkout the buyer enters their delivery address** and gets live prices (courier, price, estimated days), cheapest first, and picks one. The prices are kept on the server for 15 minutes; the order is priced from the stored price, never from what the browser sends. An expired price is refused and the buyer gets new prices. Our escrow fee is on the item price only; Paystack's processing fee covers the delivery fee, as in option 1.
3. **The label is booked only after Paystack confirms the payment**, once per order (claimed under the order lock, saved before it's paid for, never retried automatically). If the price lapsed before payment, the same courier is priced again and booked at today's price; what Scrowpoint paid is recorded as the courier cost next to the delivery fee the buyer paid.
4. **If booking fails** (wallet empty, courier refuses, no answer), the order stays paid and the seller is told to send it the usual way, with the delivery fee paid to them on release as in option 1. Staff see the failure in `GET /api/admin/couriers`.
5. **The courier's updates come by webhook** (signed, deduplicated, older than 7 days refused):
   - collected → the order is marked sent with the courier's tracking number;
   - (Terminal doesn't always send the step's own event, so every shipment update and every "Check for updates" also carries how far the shipment has got by its status; collected may also be read from a tracking line's words, delivered only from Terminal's status. Each step is taken once.)
   - delivered → the buyer's 48-hour inspection starts. **No money moves.** The buyer can still report a problem or say it never arrived, and the usual auto-release after 48 hours applies;
   - returned, failed pickup, "take it to the hub", cancelled by the courier → both sides (or the seller) are told and staff alerted; no money moves.
   - During a ship-by cancel (`cancel_pending`, doc 13): collected *before* the cancel counts like the seller's dated proof (order back in transit, no strike); collected or delivered *after* it, the cancel stands, the buyer can keep the order if it arrives, and staff are alerted.
6. **Refund before pickup:** the label is cancelled with the provider (once; a failure goes to staff) so the wallet is refunded.

**Money, and where it differs from option 1**

| When | Option 1 (fee at checkout) | Courier via Scrowpoint, label booked |
|---|---|---|
| Release to the seller | Item price + delivery fee to the seller | **Item price only.** The delivery fee is Scrowpoint's (it paid the courier); it leaves escrow as a `courier_fee` ledger entry |
| Full refund (not sent, not received, seller at fault) | Buyer gets the delivery fee back | Same: the buyer gets the delivery fee back. If the courier had already collected it and the dispute ended with the buyer refunded because of the seller (not "never arrived"), Scrowpoint's courier cost comes out of the seller's next payout, unless the mediator waives it (see "Courier cost on at-fault refunds" below). Lost in transit or never arrived: Scrowpoint absorbs it and staff claim it from the courier |
| Partial refund / split | Seller keeps the delivery fee | The delivery fee is Scrowpoint's; the seller gets the rest of the item price |
| Booking failed or cancelled by the courier | n/a | As option 1: the seller sends it and gets the delivery fee |

Lost in delivery with a courier Scrowpoint booked follows the same rule for the buyer (full refund if there's no proof it arrived). Scrowpoint carries the loss, not the seller: the seller's payout is not touched and staff handle the claim with the courier.

**Courier cost on at-fault refunds (owner's decision, 17 Dec 2026; built).** When the courier Scrowpoint booked had collected the parcel (picked-up time set, label paid, courier cost above zero) and a dispute ends with the buyer refunded in full because of the seller, the courier cost (what Scrowpoint paid, never more) is taken from the seller's next payouts that haven't been sent, exactly like an approved return delivery cost (`courier_recharge.go`, sharing `takeFromPayoutsLocked` with `return_costs.go`). The money stays with Scrowpoint; it is not paid to the buyer. What a payout can't cover stays owed and is taken from the ones after; it shows to the seller as a pending line in their wallet, to admins under Payouts, and on the payout as "kept for courier cost, order #…" once taken.

- **When it applies:** only a full "refund the buyer" ending of a dispute on that order, by a mediator's ruling (or an appeal decision). Not for refunds with no ruling (the seller accepting the returned device, or giving no return address), and not for "never arrived" or "damaged in delivery" claims (usually the courier's fault), a label cancelled or a parcel the courier never collected, a mediator's partial refund, a release to the seller, or a refund that isn't from a dispute (buyer cancels, mutual cancel, ship-by cancels).
- **The ruling decides it.** The ruling form shows "the courier cost (₦X) comes out of the seller's next payout". The mediator can tick "Don't charge the seller the courier cost" and must write a reason (10 to 300 characters). The default is to charge. The choice is part of the ruling, so an appeal can change it, and the case history records both the charge and any waiver with its reason. The reason is kept on the ruling and the admin audit log only, never in server logs.
- **When it is charged.** Only once the refund has been paid (the order is refunded), which is after the appeal window or the appeal decision. So an appeal that changes the ruling changes the charge too: nothing exists to cancel, and nothing is ever taken for a ruling that is overturned. One charge per order, saved with the payment data so a restart or a second sweep can't charge twice.
- **The seller is told** in the ruling email and bell notice ("₦X for the courier on order #… will be taken from your next payout"), and again, with the mediator's notes, when the charge is made (email `courier_cost_charged` and a bell notice). A waived charge isn't mentioned.
- **Ledger.** Each amount taken is written to the order's ledger as a `courier_cost_recharge` entry (from the seller, to Scrowpoint). It doesn't change the escrow balance.
- **Not built:** an admin button to waive a charge after it was made (a mediator waives it in the ruling).

**Open questions (business)**

- **Insurance.** Not bought in this build. Terminal sells it per shipment; whether there's a ₦500,000 cap or another limit isn't in their docs. Decide whether to insure phones above a price and who pays.
- **Under-declared weight.** Terminal bills differences after the courier weighs the parcel (about 7 days later). We estimate weight by category (phone 0.5 kg, tablet 1 kg, laptop 2.5 kg). Who pays a surcharge: Scrowpoint, or the seller from their next payout?
- **Label cancel and refund.** Terminal says shipments can be cancelled before pickup and the wallet refunded; the timing and any fee aren't documented. Check in the sandbox.
- **Failed pickup.** Whether a failed pickup is charged, and who pays (seller not ready vs courier no-show).
- **Price changes between quote and booking:** Scrowpoint absorbs a higher price (or keeps a lower one).
- **Postcode.** Terminal's address form lists a zip code; Nigerian addresses usually have none, so it's sent empty. Check the sandbox accepts that.
- **Switching couriers off** while courier listings exist: buyers can't check out with courier on those listings until it's on again (other methods still work). Sellers see a pause notice on those listings (see the admin switch above).

## Build order

| # | Item | Notes |
|---|---|---|
| D1 | Remove the made-up ₦4,500 fee and courier picker from the listing form | Built |
| D2 | Delivery methods and delivery fee on listings, checkout and the escrow total | Built. Seller sets within-state and other-state fees, or "buyer pays on collection". Fee held in escrow, paid on release, refunded with the item, kept by the seller in a 50/50 split |
| D3 | Park / driver delivery | Built: park and driver fields, the driver's phone in the escrow room and email, "I've collected it", the seller warning. Not built: the arrival-waybill fallback (the seller uploads proof of arrival and the buyer has 24h to object), which couriers don't have either yet |
| D4 | Return costs | Mediator records the return cost; it's taken from the seller's next payouts |
| D5 | Damage in delivery | Built (9 Dec 2026): seller offers part of the price back, buyer accepts or a mediator decides; mediator can suggest or rule an amount |
| D6 | Courier partner | Built (11 Dec 2026), off until `COURIER_PROVIDER` and the Terminal Africa key are set. Quotes at checkout, label booked after payment, tracking by webhook; delivery fee kept by Scrowpoint on release when it paid for the label |
