import type { Metadata } from "next";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Mail, MessageCircle, PackageSearch, ShieldAlert } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SITE } from "@/components/home/homeContent";
import { FaqSection } from "@/components/home/FaqSection";
import { Container, HomeSection, LINK_LABEL, SectionHeading, STANDALONE_LINK } from "@/components/home/parts";
import { OpenLinkedAnswer } from "@/components/support/OpenLinkedAnswer";
import { StartChatButton } from "@/components/support/StartChatButton";
import {
  SUPPORT_CONTACT,
  SUPPORT_FAQ_HEADING,
  SUPPORT_FAQS,
  SUPPORT_HERO,
  SUPPORT_META,
} from "@/components/support/supportContent";
import "@/components/home/home-motion.css";

/**
 * Help and support (R8). Route: app/(marketing)/support/page.tsx.
 * Spec: docs/superpowers/specs/2026-12-12-legal-and-support-design.md, "Support".
 *
 * In this order: the h1 and one line, the six common questions (FaqSection,
 * every answer in the HTML and in the FAQPage JSON-LD, each at its own anchor
 * for the support chat's quick links), and the ways to reach us. A server
 * page; only the "Start a chat" button and the anchor opener run in the
 * browser. Open to signed-out visitors before launch (lib/launch-mode.ts).
 */

const PAGE_URL = `${SITE.url}/support`;

const SHARE_IMAGE = {
  url: "/og-home.png",
  width: 1200,
  height: 630,
  alt: "Scrowpoint: buy and sell used phones and laptops in Nigeria. 48 hours to check, sellers ID-verified, paid through Paystack.",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { absolute: SUPPORT_META.title },
  description: SUPPORT_META.description,
  alternates: { canonical: PAGE_URL },
  openGraph: {
    type: "website",
    url: PAGE_URL,
    siteName: SITE.name,
    title: SUPPORT_META.title,
    description: SUPPORT_META.description,
    locale: "en_NG",
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: SUPPORT_META.title,
    description: SUPPORT_META.description,
    images: [SHARE_IMAGE],
  },
};

const FAQ_LD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: SUPPORT_FAQS.map(({ q, a }) => ({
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

/** One way to reach us: a neutral icon, an h3, a line and its action. */
function Way({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="border-t border-ink-faint pt-6">
      <div className="flex items-center gap-3">
        <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-ink-medium" />
        <h3 className="font-primary text-lg font-medium tracking-[-0.02em] text-ink sm:text-xl">{title}</h3>
      </div>
      <div className="mt-3 space-y-3 leading-relaxed text-ink-medium">{children}</div>
    </div>
  );
}

function MailLink({ address }: { address: string }) {
  return (
    <a href={`mailto:${address}`} className={`${STANDALONE_LINK} break-all`}>
      <span className={LINK_LABEL}>{address}</span>
    </a>
  );
}

export default function SupportPage() {
  const { chat, email, order, security } = SUPPORT_CONTACT;
  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <JsonLd data={FAQ_LD} />
      <OpenLinkedAnswer />

      <Navbar />

      <main className="w-full flex-1">
        {/* 1. The h1 and one line. */}
        <section aria-labelledby="support-heading" className="pb-16 pt-10 sm:pb-20 sm:pt-14 lg:pt-16">
          <Container>
            <h1
              id="support-heading"
              className="hero-enter-h1 max-w-4xl font-primary text-[2.4rem] font-semibold leading-[1.04] tracking-[-0.045em] text-ink sm:text-5xl lg:text-[3.5rem]"
            >
              {SUPPORT_HERO.heading}
            </h1>
            <p className="hero-enter-up mt-5 max-w-xl text-base leading-relaxed text-ink-medium sm:text-lg">
              {SUPPORT_HERO.lead}
            </p>
          </Container>
        </section>

        {/* 2. The six answers; each keeps its anchor for the chat's quick links. */}
        <FaqSection items={SUPPORT_FAQS} heading={SUPPORT_FAQ_HEADING} more={null} />

        {/* 3. Ways to reach us: "Start a chat" is the page's one primary button. */}
        <HomeSection id="contact">
          <div className="mx-auto max-w-3xl">
            <SectionHeading id="contact" className="text-center">
              {SUPPORT_CONTACT.heading}
            </SectionHeading>
            <div className="mt-14 grid gap-10 sm:grid-cols-2 sm:gap-x-12">
              <Way icon={MessageCircle} title={chat.title}>
                <p>{chat.body}</p>
                <StartChatButton>{chat.action}</StartChatButton>
              </Way>
              <Way icon={Mail} title={email.title}>
                <p>{email.body}</p>
                <MailLink address={email.address} />
              </Way>
              <Way icon={PackageSearch} title={order.title}>
                <p>{order.body}</p>
                <Link href={order.link.href} className={STANDALONE_LINK}>
                  <span className={LINK_LABEL}>{order.link.label}</span>
                </Link>
              </Way>
              <Way icon={ShieldAlert} title={security.title}>
                <p>{security.body}</p>
                <MailLink address={security.address} />
              </Way>
            </div>
          </div>
        </HomeSection>
      </main>

      <Footer />
    </div>
  );
}
