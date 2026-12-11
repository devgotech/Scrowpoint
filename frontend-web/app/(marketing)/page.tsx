import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { getHomeListings } from "@/lib/homeListings";
import { FAQS, SITE } from "@/components/home/homeContent";
import { Hero } from "@/components/home/Hero";
import { HeroFigure } from "@/components/home/HeroFigure";
import { BalanceScaleFigure } from "@/components/home/BalanceScaleFigure";
import { ProblemSection } from "@/components/home/ProblemSection";
import { MoneyFlowSection } from "@/components/home/MoneyFlowSection";
import { ShopSection } from "@/components/home/ShopSection";
import { ProtectionSection } from "@/components/home/ProtectionSection";
import { SellersSection } from "@/components/home/SellersSection";
import { FeesSection } from "@/components/home/FeesSection";
import { FaqSection } from "@/components/home/FaqSection";
import { ClosingSection } from "@/components/home/ClosingSection";
import "@/components/iso/iso.css";

/**
 * Home page (R5). Route: app/(marketing)/page.tsx, shown at "/" in open launch
 * mode (before launch proxy.ts sends signed-out visitors to /waitlist).
 *
 * A story, in this order: hero, the problem, where your money is (the "How it
 * works" anchor), the shop (only when there are live listings), protection,
 * sellers, fees, questions, the closing call to action, the footer.
 * Spec: docs/superpowers/specs/2026-12-11-home-page-design.md.
 *
 * Sections live in components/home/*. Figures: Fig 1 in the hero, Fig 2 (the
 * balance scale) beside the problem, Fig 3 (where the money is) after it.
 * Motion: the hero's entrance once on load, the problem heading's light-up,
 * Fig 3's scroll steps, and the hover and press layer; nothing fades in.
 */

/** The share image: public/og-home.png, the wordmark, the h1 and the three facts in the page's colours. */
const SHARE_IMAGE = {
  url: "/og-home.png",
  width: 1200,
  height: 630,
  alt: "Scrowpoint: buy and sell used phones and laptops in Nigeria. 48 hours to check, sellers ID-verified, paid through Paystack.",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { absolute: SITE.title },
  description: SITE.description,
  alternates: { canonical: SITE.url },
  openGraph: {
    type: "website",
    url: SITE.url,
    siteName: SITE.name,
    title: SITE.title,
    description: SITE.description,
    locale: "en_NG",
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE.title,
    description: SITE.description,
    images: [SHARE_IMAGE],
  },
};

const ORGANIZATION_LD = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${SITE.url}/#organization`,
  name: SITE.name,
  url: SITE.url,
  description: SITE.description,
  areaServed: { "@type": "Country", name: "Nigeria" },
  contactPoint: {
    "@type": "ContactPoint",
    contactType: "customer support",
    email: "support@scrowpoint.com",
    url: `${SITE.url}/support`,
  },
};

const WEBSITE_LD = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${SITE.url}/#website`,
  name: SITE.name,
  url: SITE.url,
  publisher: { "@id": `${SITE.url}/#organization` },
  potentialAction: {
    "@type": "SearchAction",
    target: {
      "@type": "EntryPoint",
      urlTemplate: `${SITE.url}/marketplace?q={search_term_string}`,
    },
    "query-input": "required name=search_term_string",
  },
};

const FAQ_LD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQS.map(({ q, a }) => ({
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

export default async function HomePage() {
  const listings = await getHomeListings();

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <JsonLd data={ORGANIZATION_LD} />
      <JsonLd data={WEBSITE_LD} />
      <JsonLd data={FAQ_LD} />

      <Navbar />

      <main className="w-full flex-1">
        {/* 1. Hero: the page's only h1, with Fig 1; its entrance plays once on load. */}
        <Hero figure={<HeroFigure />} />

        {/* 2. The problem, with its light-up heading and Fig 2 (the balance scale). */}
        <ProblemSection figure={<BalanceScaleFigure />} />

        {/* 3. Where's your money? The "How it works" anchor: Fig 3, stepped by scroll, buttons or keys. */}
        <MoneyFlowSection />

        {/* 4. Shop: renders nothing without live listings, never a placeholder. */}
        <ShopSection listings={listings} />

        {/* 5. Protection. */}
        <ProtectionSection />

        {/* 6. For sellers. */}
        <SellersSection />

        {/* 7. Fees. */}
        <FeesSection />

        {/* 8. Questions: every answer is in the HTML; the FAQPage JSON-LD reads the same list. */}
        <FaqSection />

        {/* 9. Closing call to action: both ways in again. */}
        <ClosingSection />
      </main>

      <Footer />
    </div>
  );
}
