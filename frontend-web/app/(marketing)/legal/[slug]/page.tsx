import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SITE } from "@/components/home/homeContent";
import { Container } from "@/components/home/parts";
import { LegalDocumentView } from "@/components/legal/LegalDocumentView";
import { LegalPhoneMenu } from "@/components/legal/LegalPhoneMenu";
import { LegalSidebar } from "@/components/legal/LegalSidebar";
import { getLegalDocument, LEGAL_SLUGS } from "@/lib/legalDocuments";

/**
 * Legal documents (R8). Route: app/(marketing)/legal/[slug]/page.tsx.
 * Spec: docs/superpowers/specs/2026-12-12-legal-and-support-design.md (Legal).
 *
 * The nine documents in lib/legalDocuments.ts, one per slug; any other slug
 * is the site 404. A server page: the list of documents is a sidebar from lg
 * up and a small menu (the only client island) below that, then the document
 * with the page's one h1. Open to signed-out visitors before launch
 * (lib/launch-mode.ts doesn't close /legal).
 */

type Params = { slug: string };

const SHARE_IMAGE = {
  url: "/og-home.png",
  width: 1200,
  height: 630,
  alt: "Scrowpoint: buy and sell used phones and laptops in Nigeria. 48 hours to check, sellers ID-verified, paid through Paystack.",
};

export function generateStaticParams(): Params[] {
  return LEGAL_SLUGS.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const doc = getLegalDocument(slug);
  if (!doc) return {};

  const url = `${SITE.url}/legal/${slug}`;
  const title = `${doc.title} | ${SITE.name}`;
  return {
    metadataBase: new URL(SITE.url),
    title: { absolute: title },
    description: doc.summary,
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      url,
      siteName: SITE.name,
      title,
      description: doc.summary,
      locale: "en_NG",
      images: [SHARE_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description: doc.summary,
      images: [SHARE_IMAGE],
    },
  };
}

export default async function LegalDocumentPage({ params }: { params: Promise<Params> }) {
  const { slug } = await params;
  const doc = getLegalDocument(slug);
  if (!doc) notFound();

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />

      <main className="w-full flex-1">
        <Container className="pb-24 pt-8 sm:pb-32 sm:pt-12 lg:pt-16">
          <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-16 xl:gap-24">
            {/* The list of documents: a sidebar from lg up, a menu below that. */}
            <LegalSidebar activeSlug={slug} className="hidden lg:sticky lg:top-24 lg:block lg:self-start" />
            <LegalPhoneMenu activeSlug={slug} className="mb-10 lg:hidden" />

            {/* The document: the page's only h1, its date, summary and clauses. */}
            <LegalDocumentView doc={doc} />
          </div>
        </Container>
      </main>

      <Footer />
    </div>
  );
}
