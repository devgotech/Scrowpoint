/**
 * The release the site is running, shown in the dashboard footer and its
 * "Release notes" window. Update this when tagging a release on main (the
 * same version as the git tag and the CHANGELOG heading).
 */
export const RELEASE = {
  version: "2.13.0",
  date: "9 Dec 2026",
  title: "Seller reviews, senior mediators and social links in emails",
  url: "https://github.com/devgotech/Scrowpoint/releases/tag/v2.13.0",
  highlights: [
    {
      title: "Rate the seller",
      text: "Once a trade ends, rate the seller from 1 to 5 stars in the escrow room. Sellers can answer each review once.",
    },
    {
      title: "Ratings on listings",
      text: "Each listing shows the seller's rating, completed sales and their reviews. Reviews can be reported.",
    },
    {
      title: "Senior mediators",
      text: "Big and risky disputes go to a senior mediator, who approves large rulings and decides appeals of them.",
    },
    {
      title: "Social links in emails",
      text: "Customer emails now end with links to Scrowpoint's social profiles.",
    },
  ],
} as const;
