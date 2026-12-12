# Admin courier problems screen, design

Approved by the owner on 12 Dec 2026 ("Approve design"). Board card: "Admin:
courier problems screen (for the design worker)". Backend live since D6
(commit 7411e88).

## Why
Courier deliveries raise problems the system can't settle itself (failed
booking, label not cancelled after a refund, returned parcel, failed pickup,
courier cancelled, collected or delivered after a cancel). Staff can only see
them through the API today.

## Screen
- Nav: "Couriers" (lucide `Truck`) after Payouts in `components/admin/AdminShell.tsx`
  `NAV`, with a `couriers` count from `useAdminCounts` (open problems =
  `items.length`). While couriers are off (`enabled:false`, or the endpoint
  answers 404 because it isn't set up) the count is undefined, not 0.
- Route `app/admin/couriers/page.tsx` rendering `components/admin/CourierQueue.tsx`,
  modelled on `PayoutQueue` and `AdminList`. Admins only (backend
  `PermAdmin`); others see "Couriers are for admins." like Payouts.
- Rows, newest first: order (link to `/escrow/{orderId}` if staff can open it,
  else `shortId`), courier and shipment ID, the `alert` sentence as is,
  how long ago (`ago`), delivery fee against courier cost (`formatMoney`).
- Expanded row: tracking number and link, booking status, escrow state, loaded
  lazily from `couriersApi.forOrder(orderId)`.
- "Mark dealt with": `ConfirmDialog` ("Mark this courier problem as dealt with?
  It leaves this list."), then the row is removed and a `ListNotice`
  confirms. A 404 (already closed) says so and reloads.
- States: loading skeleton; error with "Try again"; empty "No courier
  problems."; off "Courier delivery is switched off."
- API: `adminApi.listCouriers()` and `adminApi.resolveCourier(orderId)` in
  `lib/api.ts`, following `listMoney`/`retryMoney`; guard `items: null`.
- Admin tokens and parts only; no new colours; WCAG 2.2 AA.

## Not in scope
Backend changes (follow-up card: add the tracking number to the list item;
record who resolved and why). A live check against a real courier problem
needs the courier sandbox switched on (other worker).
