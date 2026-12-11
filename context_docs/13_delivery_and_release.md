# 13 · Delivery, inspection and release (M1 + M2)

Status: agreed 7 Dec 2026. Part 1 is built (see "Build order" below). Built on Option A (the buyer confirms receipt, with fallbacks), restructured so neither side carries more risk than the other.

## How others do it

| Platform | When the inspection clock starts | If the buyer goes silent | Burden of proof |
|---|---|---|---|
| Escrow.com | Buyer marks received, or Escrow.com verifies delivery. Transit time never counts | Period ends and funds release, but only with evidence the goods were shipped/delivered | Seller proves shipment before the clock can start |
| Mercari | Carrier-confirmed delivery | Auto-release after 72h | Tracking |
| Vinted | Parcel marked delivered | Order completes after 2 days | Tracking |
| Bybit P2P | n/a (no shipping). Each side has its own countdown | When a countdown lapses the platform steps in; the side that doesn't respond or show proof loses the appeal | Whoever claims something must show proof |

What they share: silence never freezes money forever, a timer moves it, and that timer only starts once there's evidence. Bybit adds the part we want most: **both sides have a deadline, and both lose by going quiet.**

## Our rules

1. **Each side has one job with a deadline.** The seller ships; the buyer checks.
2. **Silence is resolved by a timer, and both sides are warned before the timer moves money.**
3. **Whoever makes a claim brings the evidence.** The seller proves it was sent and arrived; the buyer proves what's wrong with it.
4. **A dispute stops every clock.** Nothing auto-releases or auto-refunds while a mediator is looking.

## The flow

| Stage | Seller's job, with its deadline | Buyer's job, with its deadline | If the seller goes silent | If the buyer goes silent |
|---|---|---|---|---|
| **Paid, funds held** | Ship within **3 days**, with courier name and tracking number or a waybill photo | none | Day 3: buyer can cancel. The refund lands in their wallet at once but stays locked for **24h**, while the seller can object with proof it was sent before the deadline. Day 5: the same, without the buyer having to cancel *(M10, see below)* | n/a |
| **In transit** | Upload proof of delivery if the buyer hasn't confirmed by the expected date | Tap **"I've received it"** (the 48h starts), or **"Not received"** once the expected date has passed | n/a | Expected date (3 days same state, 7 days interstate): we ask the buyer. If the seller uploads proof of delivery, the buyer gets **24h to object**; if they don't, the 48h starts from the delivery time on the proof |
| **Inspection, 48h** | none | Tap **"Release payment"** or **"Report a problem"** (photos required) | n/a | Reminders at 24h and 12h left. At 0h, funds release *(Escrow.com/Mercari/Vinted model)* |
| **Dispute** | Respond with evidence within **48h** | Respond with evidence within **48h** | Mediator decides on the buyer's evidence | Mediator decides on the seller's evidence |

### When the seller doesn't ship (M10)

The idea: the buyer gets their money back fast, and the 24h lock keeps that reversible if the seller really did ship.

1. **Reminders to the seller** at 24h and at 6h before the ship-by deadline.
2. **One extension.** Before the deadline, the seller can ask for 2 more days once (for a holiday, a closed courier, or waiting on stock). The buyer accepts or declines in one tap; with no answer in 12h, the extension is granted.
3. **Day 3, buyer taps "Cancel and refund".** Everything the buyer paid, **including our fee**, goes into their Scrowpoint wallet as a *pending* balance: visible, but not withdrawable or spendable for 24h. The order moves to `cancel_pending`.
4. **Seller gets an email:** "Order cancelled: shipping time ran out. If you already sent it, show proof within 24h. If you haven't, don't send it."
5. **After 24h with no objection**, the refund becomes final and withdrawable, the order is `refunded`, and the seller gets a strike (3 strikes in 90 days pauses their listings).
6. **Day 5 with no cancel** (the buyer didn't open the app): the same steps 3 to 5 run on their own.

**Edge cases**

| Case | What happens |
|---|---|
| Seller shipped on time but forgot to mark it | They object within 24h with a waybill or receipt **dated before the cancel**. The pending refund goes back into escrow, the order returns to *in transit*, the buyer is told why, and no strike is given. This is what the lock is for. |
| Seller's proof is dated after the cancel | Rejected automatically, because they shipped after being told not to. The refund stands. |
| Buyer doubts the seller's proof (wrong tracking number, blurry photo) | The buyer taps "This isn't right", which opens a dispute. The money stays locked until a mediator decides, so the 24h no longer applies. |
| Item arrives after the cancel (the seller shipped late anyway) | The buyer can tap "I got it, keep the order": the pending balance goes back into escrow and the normal 48h inspection starts. If the refund is already final and the buyer keeps both the phone and the money, the seller opens a dispute with the courier timestamp, and we debit the buyer's wallet or restrict the account. |
| Seller objects after 24h | The refund is already final. Their only route is a dispute, and recovery depends on the buyer's wallet balance. The email states the 24h clearly. |
| Buyer wants to cancel before day 3 | Only by mutual cancel: the seller agrees and the refund is instant, with no lock and no strike. |
| Buyer tries to spend the pending refund on another order | Not allowed until it clears, so a reversed refund never has to be clawed back from a second order. |
| Buyer would rather have it back on their card | After the 24h, they can withdraw to their bank, or ask for a card refund through Paystack (5 to 10 working days). The wallet is the default because it's instant. |

**Built so far (steps 1, 2 and 3, 11 Dec 2026):** step 1: the seller can cancel a paid order before sending it (`POST /api/orders/{id}/seller-cancel`, with a reason). The buyer is refunded everything, fee included, straight back through Paystack (no wallet needed), the listing comes off sale or goes back on depending on the reason, and the seller gets a strike: 3 in 90 days pause their listings until staff remove one (`GET /api/admin/users/{id}/strikes`, `POST .../strikes/remove`). **Step 2 (mutual cancel) is built:** before it is sent, either side can ask the other to cancel (`POST /api/orders/{id}/cancel-request`, accept / decline / withdraw; one open request, lapses after 24h or when the order is sent, cancelled or disputed). Accepting is an instant full refund including our fee, no strike, and the listing goes back on sale (`cancelReason` `mutual`). Sellers see their strikes on their dashboard and listings page; staff see and remove them on the admin user page, and the seller is emailed when one is removed. **Step 3 (the ship-by deadline) is built**, as below.

**Built: the ship-by deadline (step 3, 11 Dec 2026).** Every paid order gets `shipBy` = paid time + 3 days (orders already paid when this shipped get a fresh 3 days from the first start, since their sellers were never told a deadline). The seller is reminded by email and bell 24h and 6h before it, once each. They can ask once, before it, for 2 more days (holiday, courier closed, waiting on stock, or other with a note); the buyer accepts or declines in one tap, and with no answer in 12h it's granted. After the deadline the buyer can "Cancel and refund", and on day 5 (deadline + 2 days) the cancel starts on its own. The order moves to `cancel_pending` and the seller gets the "Order cancelled: shipping time ran out" email. A waybill photo dated before the cancel, sent within 24h, puts the order back in transit with no strike; one dated after is refused. With no valid proof after 24h, the buyer is refunded everything, fee included, the listing comes off sale and the seller gets a `ship_deadline_missed` strike. During the 24h the buyer can say "I got it, keep the order" (the 48h check starts, no strike); after accepted proof they can say "This isn't right", which opens a "not received" dispute. Marking it shipped is refused during `cancel_pending`.

**Until there's a buyer wallet, the 24h lock is held in escrow.** Step 3 above describes a *pending* wallet balance; we don't have a buyer wallet, so during `cancel_pending` the money simply stays held in escrow for 24h, and then the refund goes straight back through Paystack (card refunds take 5 to 10 working days). The "Buyer tries to spend the pending refund" and "withdraw to their bank" rows don't apply yet. When a wallet exists, the end of the 24h can credit it instead.

**What this needs that we don't have:**
- A **buyer wallet**. Today only sellers have a balance (`/seller/wallet`), so it would become one wallet per user with *pending* and *available* amounts.
- ~~A `cancel_pending` escrow state.~~ Built with step 3.
- ~~A refund path that returns the fee.~~ Built with step 1 (`RefundBuyerWithFee`, fee included); step 3 uses it too.

### Local hand-off (meet in person)
- The buyer's escrow room shows a **6-digit code**. The buyer reads it to the seller only once they're holding the phone; the seller enters it, and the 48h starts.
- If the seller taps "Handed over" without a code, the buyer gets **24h to object**. If they say nothing, the 48h starts.
- The 48h still applies after a hand-off, because some faults (battery, iCloud lock, network lock) only show up after a day of use.

## Why this is balanced

| Risk | Protects the buyer | Protects the seller |
|---|---|---|
| The other side vanishes | Seller misses the ship-by → refund | Buyer goes quiet → release after proof plus 24h plus 48h, at most about 10 days |
| False claim | Seller must show courier proof before any clock starts | "Not received" only after the expected date, and the seller's delivery proof wins unless the buyer rebuts it |
| Rushed decision | Full 48h to test, which hand-off doesn't skip | Inspection is capped at 48h, so it can't be stretched |
| Dispute stalling | 48h response deadline on the seller | 48h response deadline on the buyer |

## Fixes that ride along
- Buyer release goes through `ReleaseFundsToSeller`, so the release always writes a ledger entry. Today `ConfirmReceipt` completes the order with no ledger entry.
- Separate endpoints, each checking it's the right side calling:
  - `POST /orders/:id/received` (buyer)
  - `POST /orders/:id/not-received` (buyer)
  - `POST /orders/:id/release` (buyer)
  - `POST /orders/:id/delivery-proof` (seller)
  - `POST /orders/:id/handoff` (seller, with code)
- Today the router sends `deliver` and `release` to a handler that rejects them, and the frontend calls a `/confirm` route that doesn't exist.
- The escrow room reads the real order state and real deadlines instead of mock data.

## Build order (agreed 7 Dec 2026)

Keep the principles above, but launch lean: fewer timers, and a mediator handles rare cases by hand until real data shows which ones to automate.

1. **Part 1 (now):**
   - received / not received / release
   - 48h inspection with auto-release, and reminders
   - ledger fix and endpoint split
   - escrow room wired to the real order
2. **IMEI/serial and returns (built).** The IMEI or serial is recorded at listing; shipping needs a packing photo and the last 4 digits, which must match. On a return, the seller enters the IMEI or serial of what came back: a match in the same condition refunds the buyer, anything else goes to a mediator with photos from each step. A mediator's full refund ruling asks for the item back the same way once it is final (72 hours to send it; the seller's silence until tracking + 72h + 48h counts as "as sent"; the seller is reminded a day before and can say it hasn't arrived, which goes to a mediator), unless it never arrived or the mediator ticked "No return needed" with a reason. Buyer-side fraud (swaps, false "not as described", false "not received") is the bigger risk.
3. **Part 2:** local hand-off code.
4. **Later: M10 cancel flow and buyer wallet.** On hold until the licensing question below is answered. Until then, a mediator handles seller no-shows, refunding through Paystack to the original payment method.

### Open question: holding balances
Holding a user's money as a withdrawable balance (the seller wallet today, and a buyer wallet later) may count as stored value under CBN rules. Ask Paystack and a fintech lawyer before building the buyer wallet.

What decides it is where the money sits. If it's in Paystack, a licensed partner bank or a trust account and the app only shows a balance, that's safer. If it's in Scrowpoint's own account as customer money, that's the risky case.

**Ask Paystack**
- Can we hold seller and buyer balances and pay them out later from our Paystack balance or subaccounts?
- Is that allowed under your terms and your licence, or do we need our own?
- Can a refund go back to the buyer's original card or bank account, and how long does it take?

**Ask a Nigerian fintech lawyer**
- Does an escrow marketplace that holds funds per order need a CBN licence, and which one?
- Does a withdrawable wallet balance, for sellers now and buyers later, change that?
- What must our terms of service say about holding funds, release timers and refunds?

Sources:
- Escrow.com inspection period: https://www.escrow.com/inspection-period
- Escrow.com, unresponsive buyer: https://www.escrow.com/support/faqs/what-if-the-buyer-forgets-to-accept-or-decline-the-items-online-at-escrowcom
- Mercari Buyer Protection: https://www.mercari.com/help_center/article/235
- Vinted, order completion: https://www.vinted.com/help/1522
- Bybit P2P appeal rules: https://bybit.nl/nl-NL/help-center/article/P2P-Appeal-Handling-Rules
