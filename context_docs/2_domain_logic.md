# 2_domain_logic.md: Business Rules & Domain Logic

## 1. Device Grading Framework
All listings must conform to a standardized device grading condition:
*   **Mint (A-Grade):** Flawless physical condition, 95%+ battery health, original parts.
*   **Good (B-Grade):** Minor micro-scratches visible under direct light, 85-94% battery health, fully functional.
*   **Fair (C-Grade):** Visible scratches or minor dents, 75-84% battery health, fully functional.
*   **Salvage (D-Grade):** Cracked glass, defective modules, or battery below 75%.

## 2. Inventory SKU Architecture
Format: `CATEGORY-BRAND-MODEL-STORAGE-GRADE`
Example: `PHN-APL-IP14PM-256-MINT`

## 3. Financial P&L and Escrow Fee Model
*   **Platform Fee:** Tiered 5% (≤150K), 2.5% (150K-750K), 1.5% (>750K) added to Buyer's total at checkout.
*   **Payment Gateway Fee:** Paid by the buyer as its own line (`gatewayFee`, `db.PaystackFee`): Paystack's local fee on the item price plus escrow fee, worked out so it covers itself, capped at ₦2,000. It is added after any discount or fee credit, isn't part of escrow (a `gateway_fee` ledger entry takes it out at funding) and, like the escrow fee, is only refunded when a mediator refunds the fee too.
*   **Seller Payout:** Sellers receive 100% of their listed asking price. Zero seller fees.
*   **Dispute Refund:** 100% refund of gadget price; platform fee is non-refundable.

## 4. KYC & Identity Verification SLA
*   Accounts require email verification and profile completion.
*   Transactions require ID Verification (Govt ID + Selfie via SmileID).
*   Verification SLA is configured to a "Review Pending" state lasting 24-48 hours.

## 5. Fulfillment & Inspection Rules
*   **Fulfillment Types:** `SHIPPING` or `LOCAL_HANDOFF`.
*   **Inspection Cycle:** 48-hour inspection period upon delivery confirmation.
*   **Auto-Release:** If 48h timer expires with no action, funds auto-release to Seller.
*   **Return Logistics:** If a mediator's ruling favors the buyer with a full refund, the return starts when the ruling is final (after the 24h appeal window, or at the appeal decision): 72h return deadline for the buyer to add tracking (no label is issued; the buyer asks the seller for the address in the trade chat). The money stays held: no refund and no payout until the seller confirms receipt as sent, or stays silent until tracking + 72h transit + 48h, which counts as confirmed. The seller gets one reminder 24h before the check is due. "Came back different" or "It hasn't arrived" (the silence clock stops) sends the case back to a mediator; a missed 72h deadline releases the money to the seller. Exceptions that refund at once: "not received", and a mediator's "No return needed" with a reason. After any full refund the listing moves from locked to removed (off sale) for the seller to relist.
