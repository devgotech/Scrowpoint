/**
 * The release the site is running, shown in the dashboard footer and its
 * "Release notes" window. Update this when tagging a release on main (the
 * same version as the git tag and the CHANGELOG heading).
 */
export const RELEASE = {
  version: "2.12.0",
  date: "9 Dec 2026",
  title: "Live payments, disputes end to end and account security",
  url: "https://github.com/devgotech/Scrowpoint/releases/tag/v2.12.0",
  highlights: [
    {
      title: "Payments and payouts are live",
      text: "Buyers pay through Paystack and see the full total first. Sellers are paid and buyers refunded for real.",
    },
    {
      title: "Trades run start to finish",
      text: "Sellers mark orders shipped with an IMEI check, buyers confirm delivery to release the money, and unpaid orders lapse after 24 hours.",
    },
    {
      title: "Disputes work end to end",
      text: "Sellers answer disputes or offer part of the money back, pay the return delivery when at fault, and a mediator's ruling can be appealed once.",
    },
    {
      title: "Account security",
      text: "Set or change your password, see and sign out signed-in devices, link Google, and turn on two-step sign-in.",
    },
  ],
} as const;
