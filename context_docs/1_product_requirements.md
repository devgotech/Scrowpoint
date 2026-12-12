# 1_product_requirements.md: Escrow Product Requirements

## 1. Product Summary & Goal
Our application helps peer-to-peer gadget traders buy and sell safely using escrow protection to eliminate the risk of online scams. 

**MVP Success Metric:** The MVP is successful if 50 target users complete a gadget transaction from start to finish with zero reported fraud or lost funds within 30 days of launch.

## 2. Target Users & Permissions
*   **The Buyer:** Verifies identity, funds the escrow, inspects the device upon delivery, and accepts or disputes the item.
*   **The Seller:** Verifies identity, ships the device after funds are secured, and responds to disputes.
*   **The Admin:** Reviews dispute evidence, freezes funds during mediation, and executes final release or refund decisions.

## 3. Financial & Fee Model (P&L Rules)
*   **Platform Fee:** 2.5% standard (tiered 5%, 2.5%, 1.5%) charged to the Buyer at checkout.
*   **Payment Gateway Integration:** Paystack
*   **Gateway Fee Responsibility:** Paid by the buyer, shown before payment. Each naira order adds Paystack's processing fee (1.5% + ₦100, no ₦100 under ₦2,500, capped at ₦2,000, worked out so it covers itself) as its own line, "Payment processing (Paystack)". "Pass fees to customers" is off in the Paystack dashboard, so the total on our checkout is exactly what Paystack charges. Foreign cards cost Scrowpoint more than this; the platform absorbs the difference.
*   **Seller Payout:** Sellers receive 100% of their listed asking price. Zero seller fees.
*   **Dispute Refund:** If mediated in favor of the buyer, the buyer receives a 100% refund of the gadget price, but the platform fee is non-refundable.

## 4. Escrow State Machine Definitions
Transactions strictly follow these state transitions:
1.  `CREATED`: Transaction initialized by buyer/seller.
2.  `PENDING_PAYMENT`: Payment gateway invoice generated.
3.  `FUNDS_HELD`: Money confirmed in escrow vault. Seller notified to ship.
4.  `IN_TRANSIT`: Seller provided tracking or initiated local handoff.
5.  `INSPECTION_PERIOD`: Item marked delivered. 48-hour countdown timer starts.
6.  `COMPLETED`: Buyer approved or inspection timer expired; funds released to seller payout wallet.
7.  `DISPUTED`: Inspection rejected; funds frozen until Admin decision.
8.  `RESOLVED_REFUNDED`: Admin refunded buyer.
9.  `RESOLVED_RELEASED`: Admin force-released funds to seller.

## 5. Inspection & Dispute Rules
*   **Inspection Window Duration:** 48 hours from delivery confirmation.
*   **Auto-Release Policy:** If no dispute is opened within 48 hours, background cron automatically transitions state from `INSPECTION_PERIOD` to `COMPLETED`.
*   **Dispute Trigger:** Buyers must upload at least 1 photo/video proof and select an issue type to transition to `DISPUTED`.
*   **Return Timeline:** If a mediator rules a full refund to the buyer, the ruling first waits the 24-hour appeal window. Once it is final (and also when the seller accepts a return), the seller has 48 hours to give a return address in the escrow room: name, phone, street, city or area, state, and an optional note (for example a park they collect from). The seller is reminded once, 24 hours before. The buyer's 72 hours to ship the item back with tracking start only once the address is in; if the seller corrects it, the buyer gets 72 hours from the correction, never less than they had. Staff on the case can give the seller more time once (24 to 72 hours), with a reason; both sides are told and the buyer's 72 hours still wait for the address. If the seller gives no address in time, the buyer is refunded and keeps the gadget (with the escrow fee if the ruling said so; a return the seller accepted refunds the item price and delivery, as a checked return would). Only the buyer, the seller and staff on the case see the address, and it is deleted 14 days after the order ends or when the seller deletes their account. The seller then has until 72 hours (transit) + 48 hours after the tracking was added to confirm it came back as sent; silence counts as confirmed. The refund follows (with the escrow fee if the ruling said so). The seller is reminded once, 24 hours before that check is due. If it came back different, or the seller says it hasn't arrived (a guard against fake tracking; this stops the silence clock), a mediator rules again. If the buyer doesn't ship in time, the money goes to the seller. No return is needed when the item never arrived, or when the mediator ticks "No return needed" with a reason (counterfeit or unsafe, or not worth sending back). Split rulings (buyer keeps the item) and agreed offers don't change.
*   **Listing after a refund:** A fully refunded order's listing goes off sale ("unpublished", marked "back with you after a refund"); the seller checks the device and relists it.

## 6. External Verification Fallbacks
*   **Identity Verification Provider:** SmileID.
*   **Fallback Logic:** If the external API times out (503) or fails, the system sets verification status to `MANUAL_REVIEW_REQUIRED` and flags it for the Admin queue without blocking the user interface.
