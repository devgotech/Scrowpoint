"use client";

import React, { useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { AvatarChangeCard } from "@/components/settings/AvatarChangeCard";
import { KYCStatusCard } from "@/components/settings/KYCStatusCard";
import { ProfileDetailsForm } from "@/components/settings/ProfileDetailsForm";
import { ReferralCard } from "@/components/settings/ReferralCard";
import { SecuritySettings } from "@/components/settings/SecuritySettings";
import { DeleteAccountCard } from "@/components/settings/DeleteAccountCard";
import { ThemeSwitch } from "@/components/theme/ThemeSwitch";
import { PageHeading } from "@/components/ui/page-heading";
import { CopyButton } from "@/components/ui/copy-button";
import { InfoTip } from "@/components/ui/info-tip";
import { useAuth } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";

/**
 * Route: /settings/profile (R14, context_docs/17_ui_redesign.md).
 *
 * One page in six sections, with a menu that jumps between them: down the
 * side on desktop, a scrolling row of pills on phones. Each section has an id,
 * so a link can open it directly (/settings/profile#security).
 */

export interface SettingsProfilePageProps {
  onNavigateHome?: () => void;
  onNavigateVerifyIdentity?: () => void;
}

const SECTIONS = [
  { id: "profile", label: "Profile" },
  { id: "verification", label: "Verification" },
  { id: "security", label: "Sign-in & security" },
  { id: "appearance", label: "Appearance" },
  { id: "invite", label: "Invite friends" },
  { id: "delete", label: "Delete account" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept for app/pages, which passes these
export default function SettingsProfilePage(_props: SettingsProfilePageProps) {
  const { user, isStaff } = useAuth();
  // Staff identity is checked at hiring and staff get no invites or founding perk.
  const sections = isStaff ? SECTIONS.filter((s) => s.id !== "verification" && s.id !== "invite") : SECTIONS;
  const [current, setCurrent] = useState<SectionId>("profile");

  // Highlight the section being read: the last one whose top has passed the
  // top of the screen (below the sticky header and menu).
  useEffect(() => {
    const onScroll = () => {
      let active: SectionId = SECTIONS[0].id;
      for (const s of SECTIONS) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top <= 160) active = s.id;
      }
      // Scrolled to the very bottom, the last short section can't reach the top.
      const doc = document.documentElement;
      if (window.scrollY > 0 && window.innerHeight + window.scrollY >= doc.scrollHeight - 4) active = SECTIONS[SECTIONS.length - 1].id;
      setCurrent(active);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    // The cards load their data after the page appears, which moves the sections.
    const resized = new ResizeObserver(onScroll);
    resized.observe(document.body);
    return () => {
      window.removeEventListener("scroll", onScroll);
      resized.disconnect();
    };
  }, []);

  // On phones the menu is a scrolling row: keep the highlighted pill in view.
  useEffect(() => {
    const pill = document.querySelector<HTMLElement>(`[data-section-link="${current}"]`);
    const row = pill?.parentElement?.parentElement;
    if (!pill || !row || row.scrollWidth <= row.clientWidth) return;
    row.scrollTo({ left: pill.offsetLeft - 16, behavior: "smooth" });
  }, [current]);

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />

      <main className="w-full flex-1 py-8 pb-24 sm:py-12 md:pb-12">
        <div className="mx-auto max-w-5xl space-y-6 px-4 sm:px-8">
          <PageHeading title="Settings" description={isStaff ? "Your profile and sign-in." : "Your profile, identity check, sign-in and invites."} />

          <div className="lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-10">
            {/* Section menu: pills on phones, a list down the side on desktop. */}
            <nav
              aria-label="Settings sections"
              className="sticky top-16 z-10 -mx-4 mb-6 border-b border-ink/10 bg-paper/95 px-4 py-2 backdrop-blur sm:-mx-8 sm:px-8 lg:top-24 lg:mx-0 lg:mb-0 lg:self-start lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none"
            >
              <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 [scrollbar-width:none] lg:flex-col lg:gap-1 lg:overflow-visible">
                {sections.map((s) => (
                  <li key={s.id} className="shrink-0">
                    <a
                      href={`#${s.id}`}
                      data-section-link={s.id}
                      aria-current={current === s.id ? "location" : undefined}
                      onClick={() => setCurrent(s.id)}
                      className={cn(
                        "inline-flex min-h-11 items-center whitespace-nowrap rounded-full border px-4 text-sm font-medium transition-colors lg:w-full lg:rounded-ui lg:border-0 lg:px-3",
                        current === s.id
                          ? "border-ink bg-ink text-surface lg:bg-surface-muted lg:text-ink"
                          : "border-ink/15 text-ink-medium hover:text-ink lg:hover:bg-surface-muted",
                        s.id === "delete" && current !== s.id && "lg:text-state-error-strong",
                      )}
                    >
                      {s.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="min-w-0 space-y-10">
              <section id="profile" aria-labelledby="profile-title" className="scroll-mt-36 space-y-4 lg:scroll-mt-24">
                <SectionTitle id="profile-title">Profile</SectionTitle>

                <div className="rounded-card border border-ink-faint bg-surface p-5 sm:p-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1 text-sm font-medium">
                        Account ID
                        <InfoTip label="About your account ID">Support may ask for this to find your account.</InfoTip>
                      </p>
                      <p className="mt-1 break-all font-mono text-sm text-ink" translate="no">
                        {user?.id ?? "…"}
                      </p>
                    </div>
                    {user?.id && <CopyButton text={user.id} size="md" srLabel="Copy account ID" className="shrink-0" />}
                  </div>
                </div>

                <AvatarChangeCard />
                <ProfileDetailsForm />
              </section>

              {!isStaff && (
                <section id="verification" aria-labelledby="verification-title" className="scroll-mt-36 space-y-4 lg:scroll-mt-24">
                  <SectionTitle id="verification-title">Verification</SectionTitle>
                  <KYCStatusCard />
                </section>
              )}

              <section id="security" aria-labelledby="security-title" className="scroll-mt-36 space-y-4 lg:scroll-mt-24">
                <SectionTitle id="security-title">Sign-in &amp; security</SectionTitle>
                <SecuritySettings />
              </section>

              <section id="appearance" aria-labelledby="appearance-title" className="scroll-mt-36 space-y-4 lg:scroll-mt-24">
                <SectionTitle id="appearance-title">Appearance</SectionTitle>
                <div className="rounded-card border border-ink-faint bg-surface p-5 sm:p-6">
                  <ThemeSwitch
                    variant="full"
                    hint="Match device follows the light or dark setting on your phone or computer. Saved on this device only."
                  />
                </div>
              </section>

              {!isStaff && (
                <section id="invite" aria-labelledby="invite-title" className="scroll-mt-36 space-y-4 lg:scroll-mt-24">
                  <SectionTitle id="invite-title">Invite friends</SectionTitle>
                  <ReferralCard />
                </section>
              )}

              <section id="delete" aria-labelledby="delete-title" className="scroll-mt-36 space-y-4 lg:scroll-mt-24">
                <SectionTitle id="delete-title">Delete account</SectionTitle>
                <DeleteAccountCard />
              </section>
            </div>
          </div>
        </div>
      </main>

      <DashboardUtilityBar />
    </div>
  );
}

function SectionTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="font-primary text-xl font-semibold tracking-[-0.02em] sm:text-2xl">
      {children}
    </h2>
  );
}
