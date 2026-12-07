"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Copy, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { SOCIAL_LINKS } from "@/lib/social-links";
import { EscrowBench } from "@/components/marketing/waitlist/EscrowBench";
import { BalanceScale } from "@/components/marketing/waitlist/BalanceScale";
import "@/components/iso/iso.css";

/**
 * Founding waitlist.
 * Route: app/(marketing)/waitlist/page.tsx
 *
 * Four sections, little text, lots of room: hero with the sign-up form and
 * Fig 1 (escrow bench), the problem with Fig 2 (balance), FAQ, and a closing
 * call to action. Plan: context_docs/12_waitlist_redesign.md.
 */

type Role = "buyer" | "seller" | "both";

interface SavedPlace {
  firstName: string;
  queuePosition: number;
  referralCode: string;
  referralCount: number;
}

const STORAGE_KEY = "sp_waitlist_user";
const TOTAL_SLOTS = 500;
// Below this many sign-ups the page says "500 founding places" instead of a
// live count, so an early list doesn't look empty.
const SHOW_COUNT_FROM = 50;

const ROLES: { value: Role; label: string }[] = [
  { value: "buyer", label: "Buy" },
  { value: "seller", label: "Sell" },
  { value: "both", label: "Both" },
];

const PROBLEMS = [
  { title: "Fake bank alerts", body: "The phone is gone before the money ever lands." },
  { title: "Not what was listed", body: "A different model, a cracked screen, an iCloud lock." },
  { title: "Nobody to call", body: "Once you're blocked, the money is gone." },
];

const FAQS = [
  {
    q: "What is Scrowpoint?",
    a: "A place to buy and sell phones, laptops and other gadgets in Nigeria. The buyer's payment waits in escrow until they've checked the device.",
  },
  {
    q: "How does escrow protect me?",
    a: "You pay through Paystack and we hold the money; the seller doesn't get it yet. After delivery you have 48 hours to check the device. If it isn't as described, open a dispute and the money stays held while we review it.",
  },
  {
    q: "What does it cost?",
    a: "Joining is free. When you buy, an escrow fee is added to the price: 5% on items up to ₦150,000, 2.5% up to ₦750,000, and 1.5% above that.",
  },
  {
    q: "I sell gadgets. What do I need?",
    a: "Verify your ID once, which takes a few minutes. You'll know the buyer has paid before you ship, so there are no fake alerts to worry about.",
  },
  {
    q: "When can I start?",
    a: "We're inviting founding members first, in the order they joined. Every friend who joins with your link moves you up the list. We'll email you when it's your turn.",
  },
  {
    q: "Where does it work?",
    a: "Across Nigeria at launch.",
  },
];

function firstNameOf(name: string) {
  return name.trim().split(/\s+/)[0] || "";
}

export default function WaitlistPage() {
  const formRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("buyer");
  const [errors, setErrors] = useState<{ fullName?: string; email?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [alreadyJoined, setAlreadyJoined] = useState(false);
  const [place, setPlace] = useState<SavedPlace | null>(null);
  const [claimed, setClaimed] = useState(0);
  const [totalSlots, setTotalSlots] = useState(TOTAL_SLOTS);
  const [copied, setCopied] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // The confirmation email links here with ?code=, so people can see their
  // place on any device. Otherwise use the place saved on this one.
  useEffect(() => {
    let code = new URLSearchParams(window.location.search).get("code")?.trim().toUpperCase() || "";
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const saved = raw ? (JSON.parse(raw) as Partial<SavedPlace> & { fullName?: string }) : null;
      if (saved?.referralCode && (!code || saved.referralCode === code)) {
        code = saved.referralCode;
        // Restored after hydration to avoid an SSR mismatch.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setPlace({
          firstName: saved.firstName ?? firstNameOf(saved.fullName ?? ""),
          queuePosition: saved.queuePosition ?? 0,
          referralCode: saved.referralCode,
          referralCount: saved.referralCount ?? 0,
        });
      }
    } catch {}

    const query = code ? `?code=${encodeURIComponent(code)}` : "";
    fetch(`/api/waitlist/status${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        const data = payload?.data;
        if (!data) return;
        if (typeof data.claimedSlots === "number") setClaimed(data.claimedSlots);
        if (typeof data.totalSlots === "number" && data.totalSlots > 0) setTotalSlots(data.totalSlots);
        const entry = data.entry;
        if (entry?.referralCode) {
          setPlace((prev) => ({
            firstName: prev?.firstName || entry.firstName || "",
            queuePosition: entry.queuePosition ?? prev?.queuePosition ?? 0,
            referralCode: entry.referralCode,
            referralCount: entry.referralCount ?? 0,
          }));
        }
      })
      .catch(() => {});
  }, []);

  const toForm = () => {
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => nameRef.current?.focus({ preventScroll: true }), 450);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next: typeof errors = {};
    if (!fullName.trim()) next.fullName = "Enter your name";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = "Enter a valid email";
    setErrors(next);
    if (Object.keys(next).length) return;

    setSubmitting(true);
    setSubmitError(null);
    setAlreadyJoined(false);
    try {
      const referredBy = new URLSearchParams(window.location.search).get("ref") || undefined;
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: fullName.trim(), email: email.trim(), role, referredBy }),
      });
      const payload = await res.json().catch(() => null);
      const data = payload?.data;
      if (!res.ok) {
        setSubmitError(payload?.error || "We couldn't add you. Please try again.");
        return;
      }
      if (typeof data?.claimedSlots === "number") setClaimed(data.claimedSlots);
      if (data?.alreadyJoined) {
        setAlreadyJoined(true);
        return;
      }
      const entry = data?.entry;
      if (!entry?.referralCode) {
        setSubmitError("We couldn't add you. Please try again.");
        return;
      }
      const saved: SavedPlace = {
        firstName: firstNameOf(fullName),
        queuePosition: entry.queuePosition ?? 0,
        referralCode: entry.referralCode,
        referralCount: entry.referralCount ?? 0,
      };
      setPlace(saved);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      } catch {}
    } catch {
      setSubmitError("We couldn't reach Scrowpoint. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const origin = typeof window !== "undefined" ? window.location.origin : "https://scrowpoint.com";
  const inviteUrl = place ? `${origin}/waitlist?ref=${place.referralCode}` : "";
  // Someone else on this browser (a friend, a partner) wants to join too.
  const joinAnother = () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    const url = new URL(window.location.href);
    url.searchParams.delete("code");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    setPlace(null);
    setFullName("");
    setEmail("");
    setRole("buyer");
    setErrors({});
    setSubmitError(null);
    setAlreadyJoined(false);
    window.setTimeout(() => nameRef.current?.focus(), 50);
  };

  const copyInvite = () => {
    if (!inviteUrl || !navigator?.clipboard) return;
    navigator.clipboard.writeText(inviteUrl).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    });
  };
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(`I just joined the Scrowpoint waitlist: buy and sell gadgets with the money held in escrow until the device checks out. Join with my link: ${inviteUrl}`)}`;

  const remaining = Math.max(0, totalSlots - claimed);
  const slotsLine = claimed >= SHOW_COUNT_FROM ? `${remaining} of ${totalSlots} founding places left` : `${totalSlots} founding places`;

  return (
    <div className="min-h-screen bg-paper font-secondary text-ink antialiased selection:bg-accent-orange selection:text-paper">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link href="/" className="font-primary text-xl font-extrabold leading-none tracking-[-0.05em] text-ink">
            SCROWPOINT<span className="text-accent-orange">.</span>
          </Link>
          {place ? (
            <span className="inline-flex items-center gap-2 font-mono text-caption text-ink/70">
              <span className="h-1.5 w-1.5 rounded-full bg-trust" />
              {place.queuePosition ? `#${place.queuePosition} in line` : "On the list"}
            </span>
          ) : (
            <button type="button" onClick={toForm} className="btn-primary !px-5 !py-2 text-sm">
              Join the waitlist
            </button>
          )}
        </div>
      </header>

      <main>
        {/* 1. Hero */}
        <section className="px-5 pb-24 pt-16 sm:px-8 sm:pb-32 sm:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <p className="font-mono text-caption uppercase tracking-[0.14em] text-ink/55">Founding waitlist · Nigeria</p>
            <h1 className="mt-6 font-primary text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.045em] sm:text-7xl">
              Buy and sell gadgets
              <span className="block text-ink/35">without the risk.</span>
            </h1>
            <p className="mx-auto mt-7 max-w-xl text-base leading-relaxed text-ink-medium sm:text-lg">
              The money waits in escrow until the buyer has checked the device.
            </p>

            <div ref={formRef} className="mx-auto mt-12 max-w-xl scroll-mt-24">
              {place ? (
                <JoinedCard place={place} inviteUrl={inviteUrl} copied={copied} onCopy={copyInvite} whatsappUrl={whatsappUrl} onJoinAnother={joinAnother} />
              ) : (
                <form onSubmit={handleSubmit} noValidate className="text-left">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      inputRef={nameRef}
                      label="Your name"
                      autoComplete="name"
                      value={fullName}
                      onChange={setFullName}
                      error={errors.fullName}
                    />
                    <Field
                      label="Email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={setEmail}
                      error={errors.email}
                    />
                  </div>
                  <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                    <div role="radiogroup" aria-label="I want to" className="grid flex-1 grid-cols-3 rounded-full border border-ink-faint bg-surface p-1">
                      {ROLES.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={role === option.value}
                          onClick={() => setRole(option.value)}
                          className={cn(
                            "rounded-full py-2.5 text-sm font-medium transition-colors",
                            role === option.value ? "bg-ink text-paper" : "text-ink/60 hover:text-ink",
                          )}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="btn-primary inline-flex items-center justify-center gap-2 !px-7 !py-3.5 text-sm disabled:opacity-60"
                    >
                      {submitting ? "Joining…" : "Join the waitlist"}
                      {!submitting && <ArrowRight className="h-4 w-4" />}
                    </button>
                  </div>
                  <div aria-live="polite" className="mt-4 min-h-5 text-center text-sm">
                    {submitError ? (
                      <span className="text-state-error">{submitError}</span>
                    ) : alreadyJoined ? (
                      <span className="text-ink">You&apos;re already on the list. Check your inbox for your place and invite link.</span>
                    ) : (
                      <span className="font-mono text-caption text-ink/50">Free to join · {slotsLine}</span>
                    )}
                  </div>
                </form>
              )}
            </div>
          </div>

          <div className="mx-auto mt-20 max-w-6xl sm:mt-28">
            <EscrowBench />
          </div>
        </section>

        {/* 2. Problem */}
        <section className="border-t border-ink-faint px-5 py-24 sm:px-8 sm:py-32">
          <div className="mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-[1fr_1.15fr] lg:gap-20">
            <div>
              <h2 className="font-primary text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-5xl lg:text-[2.7rem]">
                Someone has to go first.
                <span className="block text-ink/35">That&apos;s where it goes wrong.</span>
              </h2>
              <ul className="mt-12 space-y-7">
                {PROBLEMS.map((item, index) => (
                  <li key={item.title} className="flex gap-5">
                    <span className="pt-0.5 font-mono text-caption tabular-nums text-ink/40">0{index + 1}</span>
                    <div>
                      <p className="font-primary text-lg font-semibold tracking-[-0.02em]">{item.title}</p>
                      <p className="mt-1 text-ink-medium">{item.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
            <BalanceScale />
          </div>
        </section>

        {/* 3. FAQ */}
        <section className="border-t border-ink-faint px-5 py-24 sm:px-8 sm:py-32">
          <div className="mx-auto max-w-3xl">
            <h2 className="text-center font-primary text-4xl font-semibold tracking-[-0.04em] sm:text-5xl">Questions</h2>
            <div className="mt-14 border-t border-ink-faint">
              {FAQS.map((item, index) => {
                const open = openFaq === index;
                return (
                  <div key={item.q} className="border-b border-ink-faint">
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={`faq-${index}`}
                      onClick={() => setOpenFaq(open ? null : index)}
                      className="flex w-full items-center justify-between gap-6 py-6 text-left"
                    >
                      <span className="font-primary text-lg font-medium tracking-[-0.02em] sm:text-xl">{item.q}</span>
                      <Plus className={cn("h-5 w-5 shrink-0 text-ink/50 transition-transform duration-300", open && "rotate-45")} />
                    </button>
                    <div
                      id={`faq-${index}`}
                      className={cn("grid transition-[grid-template-rows] duration-300 ease-out", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}
                    >
                      <p className="overflow-hidden pr-10 leading-relaxed text-ink-medium">
                        <span className="block pb-6">{item.a}</span>
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 4. Call to action */}
        <section className="border-t border-ink-faint px-5 py-28 text-center sm:px-8 sm:py-40">
          <h2 className="font-primary text-5xl font-semibold leading-[1.02] tracking-[-0.045em] sm:text-7xl">
            Be first in line.
            <span className="block text-ink/35">{place ? "You're in." : slotsLine.charAt(0).toUpperCase() + slotsLine.slice(1) + "."}</span>
          </h2>
          <div className="mt-12">
            {place ? (
              <button type="button" onClick={copyInvite} className="btn-primary inline-flex items-center gap-2 !px-7 !py-3.5 text-sm">
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "Link copied" : "Copy your invite link"}
              </button>
            ) : (
              <button type="button" onClick={toForm} className="btn-primary inline-flex items-center gap-2 !px-7 !py-3.5 text-sm">
                Join the waitlist
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-ink-faint px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-6 font-mono text-caption text-ink/50 sm:flex-row">
          <span className="order-3 sm:order-1">© {new Date().getFullYear()} Scrowpoint</span>
          <ul aria-label="Scrowpoint on social media" className="order-1 flex items-center gap-1 sm:order-2">
            {SOCIAL_LINKS.map(({ label, url, icon: Icon }) => (
              <li key={label}>
                {url ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={label}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-ink/55 transition-colors hover:bg-ink/5 hover:text-ink"
                  >
                    <Icon className="h-[18px] w-[18px]" stroke={1.6} />
                  </a>
                ) : (
                  <span title={`${label}: coming soon`} className="flex h-10 w-10 items-center justify-center text-ink/30">
                    <Icon className="h-[18px] w-[18px]" stroke={1.6} />
                    <span className="sr-only">{label} (coming soon)</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <nav className="order-2 flex gap-6 sm:order-3">
            <Link href="/legal/privacy" className="hover:text-ink">Privacy</Link>
            <Link href="/legal/terms" className="hover:text-ink">Terms</Link>
            <Link href="/" className="hover:text-ink">Home</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  error,
  type = "text",
  autoComplete,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  type?: string;
  autoComplete?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  return (
    <label className="block">
      <span className="sr-only">{label}</span>
      <input
        ref={inputRef}
        type={type}
        autoComplete={autoComplete}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={Boolean(error)}
        className={cn(
          "w-full rounded-full border bg-surface px-5 py-3.5 text-base text-ink outline-none transition-colors placeholder:text-ink/40 focus:border-ink",
          error ? "border-state-error" : "border-ink-faint",
        )}
      />
      {error && <span className="mt-1.5 block pl-5 text-sm text-state-error">{error}</span>}
    </label>
  );
}

function JoinedCard({
  place,
  inviteUrl,
  copied,
  onCopy,
  whatsappUrl,
  onJoinAnother,
}: {
  place: SavedPlace;
  inviteUrl: string;
  copied: boolean;
  onCopy: () => void;
  whatsappUrl: string;
  onJoinAnother: () => void;
}) {
  return (
    <div className="border border-ink-faint bg-surface px-6 py-8 text-center sm:px-10">
      <p className="font-mono text-caption uppercase tracking-[0.14em] text-trust-strong">You&apos;re on the list</p>
      {place.queuePosition > 0 && (
        <p className="mt-4 font-primary text-6xl font-semibold tracking-[-0.05em]">
          #{place.queuePosition}
        </p>
      )}
      <p className="mx-auto mt-3 max-w-sm text-ink-medium">
        {place.firstName ? `${place.firstName}, every` : "Every"} friend who joins with your link moves you up.
        {place.referralCount > 0 && ` ${place.referralCount} so far.`}
      </p>
      <div className="mt-6 flex items-center gap-2 rounded-full border border-ink-faint bg-paper p-1 pl-5">
        <span className="min-w-0 flex-1 truncate text-left font-mono text-caption text-ink/70">{inviteUrl.replace(/^https?:\/\//, "")}</span>
        <button type="button" onClick={onCopy} className="btn-primary inline-flex items-center gap-1.5 !px-4 !py-2 text-sm">
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="mt-4 inline-block text-sm font-medium text-ink underline decoration-ink/25 underline-offset-4 hover:decoration-ink">
        Share on WhatsApp
      </a>
      <p className="mt-6 border-t border-ink-faint pt-5 text-sm text-ink/50">
        {place.firstName ? `Not ${place.firstName}?` : "Someone else?"}{" "}
        <button type="button" onClick={onJoinAnother} className="font-medium text-ink underline decoration-ink/25 underline-offset-4 hover:decoration-ink">
          Join with another email
        </button>
      </p>
    </div>
  );
}
