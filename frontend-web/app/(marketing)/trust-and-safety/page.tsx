import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SITE } from "@/components/home/homeContent";
import { FaqSection } from "@/components/home/FaqSection";
import { HomeSection, PRESS_STEP, SectionHeading } from "@/components/home/parts";
import { StrangerSection } from "@/components/trust/StrangerSection";
import { TrustHero } from "@/components/trust/TrustHero";
import { TRUST_CLOSE, TRUST_FAQ_HEADING, TRUST_FAQ_MORE, TRUST_FAQS, TRUST_META } from "@/components/trust/trustContent";
import "@/components/iso/iso.css";

/**
 * Trust and safety page (R7). Route: app/(marketing)/trust-and-safety/page.tsx.
 * Spec: docs/superpowers/specs/2026-12-11-trust-and-safety-design.md.
 *
 * In this order: the h1 with Fig 1 and the three steps of a trade, paying a
 * stranger with Fig 2, the rules (FaqSection, every answer in the HTML and in
 * the FAQPage JSON-LD), and one call to action. A server page; only the two
 * figures run in the browser. Every number in the rules is the backend's
 * (components/trust/trustContent.ts lists where).
 * Motion: the opening's entrance once on load, the figures' own motion
 * (both rest under reduced motion), and the hover and press layer.
 */

const PAGE_URL = `${SITE.url}/trust-and-safety`;

const SHARE_IMAGE = {
  url: "/og-home.png",
  width: 1200,
  height: 630,
  alt: "Scrowpoint: buy and sell used phones and laptops in Nigeria. 48 hours to check, sellers ID-verified, paid through Paystack.",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { absolute: TRUST_META.title },
  description: TRUST_META.description,
  alternates: { canonical: PAGE_URL },
  openGraph: {
    type: "website",
    url: PAGE_URL,
    siteName: SITE.name,
    title: TRUST_META.title,
    description: TRUST_META.description,
    locale: "en_NG",
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: TRUST_META.title,
    description: TRUST_META.description,
    images: [SHARE_IMAGE],
  },
};

const FAQ_LD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: TRUST_FAQS.map(({ q, a }) => ({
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

export default function TrustAndSafetyPage() {
  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <JsonLd data={FAQ_LD} />

      <Navbar />

      <main className="w-full flex-1">
        {/* 1. The h1, Fig 1 and the three steps of a trade. */}
        <TrustHero />

        {/* 2. Paying a stranger: what goes wrong and what Scrowpoint does, with Fig 2. */}
        <StrangerSection />

        {/* 3. The rules: native disclosures; the FAQPage JSON-LD reads the same list. */}
        <FaqSection items={TRUST_FAQS} heading={TRUST_FAQ_HEADING} more={TRUST_FAQ_MORE} />

        {/* 4. The page's one call to action. */}
        <HomeSection id="close" className="py-28 text-center sm:py-40">
          <SectionHeading
            id="close"
            lead={TRUST_CLOSE.lead}
            className="mx-auto max-w-4xl leading-[1.02] tracking-[-0.045em] sm:text-6xl"
          >
            {TRUST_CLOSE.heading}
          </SectionHeading>
          <div className="mt-12 flex flex-col sm:flex-row sm:justify-center">
            <ButtonLink href={TRUST_CLOSE.browse.href} size="lg" className={cn("sm:min-w-52", PRESS_STEP)}>
              {TRUST_CLOSE.browse.label}
            </ButtonLink>
          </div>
        </HomeSection>
      </main>

      <Footer />
    </div>
  );
}
