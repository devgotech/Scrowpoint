# Referral and founding rewards (W6)

Agreed 7 Dec 2026. The rules for the founding-group invite and the referral
reward, plus what to build. The numbers come from the launch-economics calculator
(private artifact: https://claude.ai/artifact/QN6X4WHqYKP8wsFZFjY39C). Its
starting figures are guesses. Replace them with real costs before you rely on
the totals.

## The idea in one line

Reward only completed trades, in fee credit rather than cash, with a cap on
every reward. We pay only for referrals that brought in revenue. A credit is fee
we don't collect, not money leaving the account.

## 1. Founding group (Founding Cohort 01, 500 places)

| Rule | Value |
|---|---|
| Who | People invited from the waitlist, in queue order, who create an account from the invite |
| Perk | **One fee-free first purchase**, waiving up to **₦3,000** of the buyer fee |
| Time limit | Must be used within **90 days** of claiming the place |
| When it is used up | When that order completes. If the order is cancelled or refunded, the perk comes back |
| Non-cash perks | "Founding member" badge on the profile and on listings; founding sellers get payouts reviewed first |

Rejected: **0% fee forever** (it was in the README). It means the most active
early users never pay. Also rejected: **3 free trades up to ₦5,000 each**. In
the model that waives about ₦1.8M over two months. It would only pay for itself
if it more than doubled how many founding members trade, and the barrier is the
first trade, not the second and third.

The buyer pays the fee, so the fee perk does nothing for someone who only sells.
The badge and payout priority are what founding sellers get.

## 2. Referral reward

| Rule | Value |
|---|---|
| Friend gets | **50% off the buyer fee on their first purchase**, at most **₦3,000** |
| Referrer gets | **₦2,000 fee credit** for each friend |
| When the referrer earns it | When the friend's **first trade completes**: inspection window closed, no open dispute, money released to the seller |
| Cap | **10 rewarded friends per person** (₦20,000 at most) |
| Credit use | Only reduces Scrowpoint's buyer fee. Cannot be cashed out, sent to a bank or moved to another account |
| Credit expiry | 6 months after it's earned |
| Waitlist stage | Unchanged: each friend who joins moves the referrer 15 places up the queue |

**Milestone bonus (proposed, decide before launch):** an extra ₦3,000 credit
when 3 of a person's friends have completed trades. The referrer has already
earned us about ₦7,000 of net margin by then.

## 3. Rules against abuse

- The referral is fixed when the friend's account is created, from their
  waitlist entry or the `?ref=` link. It can't be added or changed later.
- The friend must pass ID verification, with an ID number (NIN or BVN) that no
  other account has used.
- No reward if the referrer is the buyer or the seller on the friend's first
  trade, which stops people trading with themselves.
- No reward for a friend who joins with the referrer's own email, phone,
  ID or payout bank account.
- An admin can cancel unused credit if fraud is found. Every credit and
  cancellation is written to a ledger with the reason.

## 4. Budget rule

Rewards (founding waivers + friend discounts + referrer credits) should stay
**under 30% of the month's escrow fees**. If they go over two months in a row,
lower the friend discount first, then the referrer credit.

## 5. What it adds up to

Starting figures from the calculator (sample guesses: ₦2M / ₦1.5M running costs, 100 / 150
founding members trading, 4 in 10 traders bring a friend who buys):

| | Month 1 | Month 2 |
|---|---|---|
| Trades | 220 | 384 |
| Escrow fees | ₦1.90M | ₦3.32M |
| Rewards | ₦466k | ₦295k |
| Left after Paystack, rewards, ID checks | ₦973k | ₦2.25M |
| After running costs | −₦1.03M | +₦752k |

Rewards come to about 15% of fees over the two months. Break-even is about 222
full-fee trades a month at ₦1.5M running costs. Per trade on average: a
full-fee trade leaves about ₦6,770, and a friend's discounted first trade leaves
about ₦2,330.

**Targets:** month 1 at least 220 trades, 40 of them by referred friends. Month 2
around 380 to 400 trades, 70 of them referred. If month 2 falls short, each
missing ₦100k is about 15 full-fee trades.

## 6. What to build

**Status (7 Dec 2026):** part 1 (the waitlist side) is built on
`feat/w6-waitlist`: items 1, 2 and 6, the `FoundingCohort` email, the profile
invite link and badge. Decided while building it:
- Every account gets an invite link, not only waitlist members.
- Invites go out in batches chosen by an admin.
- Referrers who only sell get nothing usable for MVP.
- No milestone bonus yet.

Part 2 (items 3 to 5, the fee quote, credit ledger, reward trigger and the
`ReferralReward` email, and the website lines) is built on `feat/w6-rewards`.
Decided while building it:
- The discount and credit are fixed on the order when it's created. An unpaid
  order holds them for 24 hours; after that it can't be paid, its credit comes
  back, and the next checkout counts as the first purchase again. A refunded
  order also gives its credit back and doesn't use up the first purchase.
- Credit is used soonest expiry first. Unused credit is written off as an
  `expire` entry 6 months after it was earned.
- The reward is paid by a sweep every 30 seconds, not inside the release, so a
  friend who verifies their ID after their trade still earns the referrer the
  credit. A purchase released by a mediator after a dispute doesn't count.
- "Same ID" means the same ID number: it is stored as a keyed hash
  (`IDENTITY_HASH_KEY`, else `JWT_SECRET`) on each check and compared across accounts.
- `GET /api/admin/rewards/summary?month=` reports the budget rule in section 4.
  There is no admin screen yet; credit is cancelled with
  `POST /api/admin/users/{id}/credits/cancel`.

**Don't send founding invites until part 2 is live:** the invite email promises
the fee-free first purchase.

Backend (`core-backend`):
1. **Founding flag on the account.** When an invited waitlist member signs up,
   link the account to the waitlist entry and record `founding_member_since`.
2. **Referral on the account.** Store `referred_by_user_id` at sign-up, from the
   waitlist entry's `ReferredBy` or the `?ref=` code.
3. **Fee quote applies one discount** (`db` escrow quote, currently a flat 5% /
   2.5% / 1.5%):
   - If this is the buyer's first purchase and they have the founding perk, waive up to ₦3,000.
   - Otherwise, if it's their first purchase and they were referred, take 50% off, up to ₦3,000.
   - Then apply any fee credit they have.
   - Never take the fee below zero, and never combine the founding waiver with the friend discount.
   Show the discount as its own line on the receipt.
4. **Credit ledger:** earn, spend, expire and cancel entries, each with a reason. The balance is the sum
   of the entries.
5. **Trigger on order completion** (the auto-release or buyer-confirm path):
   - If it's the buyer's first completed order, they were referred, and the abuse rules pass, earn the referrer's credit.
   - Then send `ReferralReward`.
6. **Admin invite action** on `/admin/waitlist`: invite the next N by queue position or selected rows.
   Send `FoundingCohort` and record `invited_at` so nobody is invited twice.

Emails (`internal/emails/onboarding.go`):
- `FoundingCohort`: add "Your first purchase is fee-free (up to ₦3,000) for 90
  days" and the badge. The invite link should carry the waitlist code, so the
  account can be linked.
- `ReferralReward`: the reward line is "₦2,000 off your next escrow fee". The
  email names the friend's trade completing, not just them joining.

Website (`frontend-web`):
- The waitlist FAQ adds one line: friends who buy through your link give you fee credit
  once their first trade completes.
- Checkout and the fee receipt show the founding or friend discount and any
  credit used.
- The account page shows the credit balance and its expiry.

Docs:
- README fee line changed from "0% for Founding Cohort 01" to the founding perk above (done).

## 7. Still to settle

- **Real costs:** monthly running costs, Smile ID cost per check, and Paystack's
  actual rates (the model assumes 1.5% + ₦100, capped at ₦2,000, and ₦50 per payout).
- **Sellers as referrers:** credit only reduces the buyer fee, so a referrer who
  only sells gets nothing usable. For MVP, accept this. Later options are seller perks or a
  small cash bonus after N referred trades.
- **The fee jump at ₦150k and ₦750k:** a ₦150,000 item pays ₦7,500, but a ₦160,000
  item pays ₦4,000, because the rate applies to the whole price. Worth smoothing
  (for example, charging each rate only on the part of the price in its band)
  before launch.
- **The milestone bonus** in section 2.
