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

export function isLegalSlug(slug: string): slug is LegalSlug {
  return (LEGAL_SLUGS as readonly string[]).includes(slug);
}
