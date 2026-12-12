/**
 * The legal documents' addresses (/legal/<slug>), in the order the sidebar
 * lists them. Their text is in lib/legalDocuments.ts. Kept apart so proxy.ts
 * can answer an unknown slug with a 404 without loading the documents. The
 * slugs are addresses other pages link to (footers, sign-up, checkout, the
 * cookie notice): don't rename them.
 */
export const LEGAL_SLUGS = [
  "buyer-protection",
  "seller-guarantee",
  "dispute-resolution",
  "escrow-agreement",
  "escrow-rules",
  "kyc-policy",
  "prohibited-items",
  "privacy",
  "terms",
] as const;

export type LegalSlug = (typeof LEGAL_SLUGS)[number];

/**
 * Each document's title, sentence case: the page heading, the sidebar label
 * and the footer link all use it, so a link always matches the page it opens.
 * Kept here (not in legalDocuments.ts) so the footers can read the titles
 * without loading the documents' text.
 */
export const LEGAL_TITLES: Record<LegalSlug, string> = {
  "buyer-protection": "Buyer protection",
  "seller-guarantee": "Getting paid as a seller",
  "dispute-resolution": "Dispute rules",
  "escrow-agreement": "How payments are held",
  "escrow-rules": "Checking your gadget in 48 hours",
  "kyc-policy": "Identity verification",
  "prohibited-items": "What you can't sell",
  privacy: "Privacy policy",
  terms: "Terms of service",
};

export function isLegalSlug(slug: string): slug is LegalSlug {
  return (LEGAL_SLUGS as readonly string[]).includes(slug);
}
