import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SITE } from "@/components/home/homeContent";
import { CtaPair } from "@/components/home/CtaPair";
import { FaqSection } from "@/components/home/FaqSection";
import { HomeSection, SectionHeading } from "@/components/home/parts";
import { FeeTable } from "@/components/pricing/FeeTable";
import { PricingHero } from "@/components/pricing/PricingHero";
import { PRICING_CLOSE, PRICING_FAQ_HEADING, PRICING_FAQS, PRICING_META } from "@/components/pricing/pricingContent";

/**
 * Pricing page (R6). Route: app/(marketing)/pricing/page.tsx.
 * Spec: docs/superpowers/specs/2026-12-11-pricing-page-design.md.
 *
 * In this order: the h1 and the calculator (the first screen), the fee table,
 * questions about fees, the closing call to action. A server page; only the
 * calculator runs in the browser. Every number comes from lib/escrowFees.ts.
 * Motion: the home hero's entrance once on load (home-motion.css), nothing else.
 */

const PAGE_URL = `${SITE.url}/pricing`;

const SHARE_IMAGE = {
  url: "/og-home.png",
  width: 1200,
  height: 630,
  alt: "Scrowpoint: buy and sell used phones and laptops in Nigeria. 48 hours to check, sellers ID-verified, paid through Paystack.",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { absolute: PRICING_META.title },
  description: PRICING_META.description,
  alternates: { canonical: PAGE_URL },
  openGraph: {
    type: "website",
    url: PAGE_URL,
    siteName: SITE.name,
    title: PRICING_META.title,
    description: PRICING_META.description,
    locale: "en_NG",
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: PRICING_META.title,
    description: PRICING_META.description,
    images: [SHARE_IMAGE],
  },
};

const FAQ_LD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: PRICING_FAQS.map(({ q, a }) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: { "@type": "Answer", text: a },
  })),
};

function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      // "<" escaped so no string in the data can close the script tag.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export default function PricingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <JsonLd data={FAQ_LD} />

      <Navbar />

      <main className="w-full flex-1">
        {/* 1. The h1 and the calculator: the first screen. */}
        <PricingHero />

        {/* 2. The fee bands, sellers' nothing, and Paystack's fee. */}
        <FeeTable />

        {/* 3. Questions: every answer is in the HTML; the FAQPage JSON-LD reads the same list. */}
        <FaqSection items={PRICING_FAQS} heading={PRICING_FAQ_HEADING} />

        {/* 4. Closing call to action: both ways in. */}
        <HomeSection id="close" className="py-28 text-center sm:py-40">
          <SectionHeading
            id="close"
            lead={PRICING_CLOSE.lead}
            className="mx-auto max-w-4xl leading-[1.02] tracking-[-0.045em] sm:text-6xl"
          >
            {PRICING_CLOSE.heading}
          </SectionHeading>
          <CtaPair className="mt-12 sm:justify-center" />
        </HomeSection>
      </main>

      <Footer />
    </div>
  );
}
