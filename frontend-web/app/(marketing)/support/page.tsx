"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, LifeBuoy, Mail, MessageCircle, ShieldAlert } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { SUPPORT_EMAIL } from "@/components/support/chat-window/storage";

/**
 * Help centre: answers to common questions and the ways to reach the support
 * team (chat, email). Linked from every footer and from the support chat.
 */

interface FaqItem {
  id: string;
  question: string;
  answer: React.ReactNode;
}

const FAQS: FaqItem[] = [
  {
    id: "how-escrow-works",
    question: "How does Scrowpoint escrow work?",
    answer: (
      <>
        The buyer pays into escrow, not to the seller. The seller ships, the buyer confirms delivery and inspects the
        gadget, and the money is released to the seller only after the inspection. If something is wrong, the buyer
        opens a dispute and the money stays held until it is resolved. See{" "}
        <Link className="underline" href="/trust-and-safety">How escrow works</Link>.
      </>
    ),
  },
  {
    id: "inspection",
    question: "How does the 48-hour inspection work?",
    answer: (
      <>
        When the buyer confirms the gadget has arrived, a 48-hour inspection window starts. Check that it matches the
        listing (condition, IMEI or serial number, battery health, accessories). If you are happy, release the funds.
        If not, open a dispute from the order&apos;s escrow room before the 48 hours end. Read the{" "}
        <Link className="underline" href="/legal/buyer-protection">buyer protection rules</Link>.
      </>
    ),
  },
  {
    id: "payouts",
    question: "When does the seller get paid?",
    answer: (
      <>
        After the buyer releases the funds, or when the inspection window ends without a dispute. Payouts go to the
        bank account you added in Settings, which must be in your verified legal name. With two-step sign-in on, a
        withdrawal also needs your authenticator code.
      </>
    ),
  },
  {
    id: "disputes",
    question: "How do I open a dispute?",
    answer: (
      <>
        Open the order&apos;s escrow room and choose <strong>Report Issue / Dispute</strong> during the inspection
        window. The money is held while the case is open. You have 24 hours to add evidence such as an unboxing video
        and photos, and the seller has 24 hours to respond. If a return is agreed, the item must be sent back within 72
        hours. A Scrowpoint mediator reviews the evidence and decides.
      </>
    ),
  },
  {
    id: "identity",
    question: "Why do I need to verify my identity?",
    answer: (
      <>
        Sellers verify their identity with Smile ID (a selfie and a government ID) before they can sell and get paid.
        The name on your ID becomes your verified legal name, and payout bank accounts must match it. This keeps
        fraudsters off the marketplace. Start from{" "}
        <Link className="underline" href="/verify-identity">Verify identity</Link>.
      </>
    ),
  },
  {
    id: "account",
    question: "I can't sign in or I lost my authenticator",
    answer: (
      <>
        Use <Link className="underline" href="/forgot-password">Forgot password</Link> to reset your password. If you
        lost your authenticator app, sign in with one of your recovery codes. If you lost the recovery codes too,
        choose &quot;Lost your authenticator and recovery codes?&quot; on the code screen to request account recovery;
        our team reviews every request.
      </>
    ),
  },
];

function openChat() {
  window.dispatchEvent(new CustomEvent("sp_open_live_chat"));
}

export default function SupportPage() {
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased">
      <Navbar />

      <main className="flex-1 w-full">
        <div className="border-b border-ink-faint py-12 sm:py-16">
          <div className="mx-auto max-w-[1100px] px-4 sm:px-8">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-[0.12em] text-ink/65 hover:text-accent-orange"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Home</span>
            </Link>
            <h1 className="mt-4 font-primary text-3xl sm:text-5xl font-bold tracking-[-0.04em] uppercase">
              Help &amp; Support<span className="text-accent-orange">.</span>
            </h1>
            <p className="mt-3 max-w-2xl text-sm text-ink/70">
              Answers to common questions, and how to reach the Scrowpoint support team. A real person reads every
              message.
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-[1100px] px-4 sm:px-8 py-10 grid gap-10 lg:grid-cols-[1fr_320px]">
          <section aria-labelledby="faq-heading" className="space-y-4">
            <h2 id="faq-heading" className="font-primary text-xl font-bold tracking-[-0.02em]">
              Common questions
            </h2>
            {FAQS.map((faq) => (
              <details
                key={faq.id}
                id={faq.id}
                className="group border border-ink-faint bg-surface rounded-card p-4 scroll-mt-24 target:border-accent-orange"
              >
                <summary className="cursor-pointer list-none font-semibold text-sm flex items-center justify-between gap-4">
                  <span>{faq.question}</span>
                  <span aria-hidden="true" className="text-ink/40 group-open:rotate-45 transition-transform">
                    +
                  </span>
                </summary>
                <div className="mt-3 text-sm text-ink/75 leading-relaxed">{faq.answer}</div>
              </details>
            ))}
          </section>

          <aside className="space-y-4" aria-label="Contact support">
            <div className="border border-ink/15 bg-surface rounded-card p-5 space-y-3">
              <div className="flex items-center gap-2 font-semibold">
                <MessageCircle className="h-4 w-4 text-trust-strong" />
                <span>Chat with us</span>
              </div>
              <p className="text-xs text-ink/70">
                Send us a message and we&apos;ll reply in the chat and by email. You&apos;ll get a ticket number.
              </p>
              <button
                type="button"
                onClick={openChat}
                className="h-10 w-full rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-orange transition-colors"
              >
                Start a chat
              </button>
            </div>

            <div className="border border-ink/15 bg-surface rounded-card p-5 space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <Mail className="h-4 w-4 text-trust-strong" />
                <span>Email</span>
              </div>
              <a className="text-sm underline break-all" href={`mailto:${SUPPORT_EMAIL}`}>
                {SUPPORT_EMAIL}
              </a>
              <p className="text-xs text-ink/70">Include your order number if your question is about a trade.</p>
            </div>

            <div className="border border-ink/15 bg-surface rounded-card p-5 space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <LifeBuoy className="h-4 w-4 text-trust-strong" />
                <span>Problem with an order?</span>
              </div>
              <p className="text-xs text-ink/70">
                Open a dispute from the order&apos;s <Link className="underline" href="/escrow">escrow room</Link>{" "}
                during the inspection window. That holds the money while we look into it.
              </p>
            </div>

            <div className="border border-ink/15 bg-surface rounded-card p-5 space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldAlert className="h-4 w-4 text-trust-strong" />
                <span>Security issue</span>
              </div>
              <p className="text-xs text-ink/70">
                Found a vulnerability? Email{" "}
                <a className="underline" href="mailto:security@scrowpoint.com">security@scrowpoint.com</a>. Never
                share your password or codes with anyone, including us.
              </p>
            </div>
          </aside>
        </div>
      </main>

      <Footer />
    </div>
  );
}
