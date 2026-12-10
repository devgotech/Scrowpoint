"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, Boxes, Search, ShieldCheck } from "lucide-react";

// Atomic Primitives
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// Custom Domain & Shell Components
// Custom Domain & Shell Components
import { EmptyState } from "@/components/EmptyState";
import { EscrowStatusBar } from "@/components/EscrowStatusBar";
import { CookieConsentModal, type CookieConsentChoices } from "@/components/CookieConsentModal";
import { Navbar } from "@/components/Navbar";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import {
  MarketingFatFooter,
  MinimalistAuthFooter,
  DashboardUtilityBar,
} from "@/components/footers";
import { GadgetListingCard, type GadgetListingData } from "@/components/GadgetListingCard";
import { GadgetListingSkeleton } from "@/components/GadgetListingSkeleton";
import { SearchBar } from "@/components/SearchBar";
import { EscrowTrackerStepper } from "@/components/EscrowTrackerStepper";
import { ToastProvider } from "@/components/Toast";

// Marketing & Trust Components (Phase 1)
import { InstitutionalHero } from "@/components/marketing/InstitutionalHero";
import { TrustPillarsGrid } from "@/components/marketing/TrustPillarsGrid";
import { PolicyAccordion } from "@/components/marketing/PolicyAccordion";
import { EscrowTimelineExplainer } from "@/components/marketing/EscrowTimelineExplainer";
import { PricingTierCards } from "@/components/marketing/PricingTierCards";
import { EscrowFeeCalculator } from "@/components/marketing/EscrowFeeCalculator";
import { LegalSidebarNav } from "@/components/marketing/LegalSidebarNav";

// Auth & Onboarding Components (Phase 1 & Phase 2)
import { AuthForm } from "@/components/auth/AuthForm";
import { FormHelperText } from "@/components/auth/FormHelperText";
import { CameraCaptureWidget } from "@/components/onboarding/CameraCaptureWidget";
import { DocumentUploadArea } from "@/components/onboarding/DocumentUploadArea";

// Escrow & Checkout Components (Phase 2 & Phase 4)
import { OrderSummaryCard, type EscrowOrderData } from "@/components/escrow/OrderSummaryCard";
import { SecureCheckoutButton } from "@/components/escrow/SecureCheckoutButton";
import { SystemMilestoneBubble } from "@/components/escrow/SystemMilestoneBubble";
import { EvidenceUploadForm } from "@/components/escrow/EvidenceUploadForm";

// Seller Components (Phase 3)
import { SellerStatsOverview, SAMPLE_SELLER_STATS } from "@/components/seller/SellerStatsOverview";
import { RecentOrdersTable, SAMPLE_SELLER_ORDERS } from "@/components/seller/RecentOrdersTable";
import { QuickActionBanner } from "@/components/seller/QuickActionBanner";
import { BalanceCard } from "@/components/seller/BalanceCard";
import { BankAccList } from "@/components/seller/BankAccList";
import { TransactionHistoryLedger } from "@/components/seller/TransactionHistoryLedger";

// User & Support Components (Phase 5)
import { AvatarChangeCard } from "@/components/settings/AvatarChangeCard";
import { ProfileDetailsForm } from "@/components/settings/ProfileDetailsForm";
import { SecuritySettings } from "@/components/settings/SecuritySettings";
import { KYCStatusBadge } from "@/components/settings/KYCStatusBadge";
import { NotificationFeed, SAMPLE_NOTIFICATIONS } from "@/components/notifications/NotificationFeed";
import { FAQQuickLinks } from "@/components/support/FAQQuickLinks";

// Admin Mediation Components (Phase 6)
import { DisputeQueueDataTable, SAMPLE_DISPUTE_QUEUE } from "@/components/admin/DisputeQueueDataTable";
import { KYCManualApprovalQueue, SAMPLE_PENDING_KYC } from "@/components/admin/KYCManualApprovalQueue";
import { EvidenceViewer, SAMPLE_EVIDENCE } from "@/components/admin/EvidenceViewer";
import { ReadonlyChatTranscript, SAMPLE_TRANSCRIPT } from "@/components/admin/ReadonlyChatTranscript";
import { VerdictActionGroup } from "@/components/admin/VerdictActionGroup";

import { AuthProvider } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";

/**
 * Live Design System and Component Documentation Registry for Scrowpoint.
 *
 * Requirements (4_ui_system.md — Design Variation 7):
 * - Two-column layout:
 *   - Left: Fixed navigation sidebar with category filtering.
 *     Categories: "All", "Tokens & Rules", "Tier 1 Atoms", "Tier 2 Marketplace", "Tier 3 Escrow", "Marketing & Trust", "Seller & Wallet", "User & Support", "Admin Mediation", "Forms", "Overlays"
 *   - Right: Main component viewing area.
 * - Structural Geometry: 0px sharp architectural cards (`1px solid rgba(17, 17, 19, 0.12)`), 999px pill primary CTAs (`.btn-primary`) & status badges.
 * - Enforces --bg (#F8F7F4), --color-bg-card (#FFFFFF), --ink (#111113), --accent (#FF5A25).
 * - Typography: Space Grotesk for headings (`font-primary`, -0.04em), Plus Jakarta Sans for body/UI (`font-secondary`), Space Grotesk monospace for technical labels, currency & IDs (`font-mono` / `.label`).
 */

export type ComponentCategory =
  | "all"
  | "Tokens & Rules"
  | "Tier 1 Atoms"
  | "Tier 2 Marketplace"
  | "Tier 3 Escrow"
  | "Marketing & Trust"
  | "Seller & Wallet"
  | "User & Support"
  | "Admin Mediation"
  | "Forms"
  | "Overlays";

export interface ComponentRegistryItem {
  id: string;
  title: string;
  category: ComponentCategory;
  tierLabel: string;
  description: string;
  tags: string[];
  render: () => React.ReactNode;
}

// ============================================================================
// MOCK DATA FIXTURES
// ============================================================================

const MOCK_LISTING: GadgetListingData = {
  id: "lst-macbook-pro-m2",
  title: "Apple MacBook Pro 14' M2 Max 32GB 1TB",
  brand: "Apple",
  model: "MacBook Pro 14-inch",
  category: "Laptops & MacBooks",
  price: 185000000, // ₦1,850,000 in kobo
  isPriceInKobo: true,
  currency: "NGN",
  condition: "mint",
  images: [
    "https://images.unsplash.com/photo-1517336714731-489689fd1ca8?w=800&auto=format&fit=crop&q=80",
  ],
  location: "Ikeja, Lagos",
  batteryHealth: 98,
  storage: "1TB SSD",
  sellerName: "Adeola Tech Hub",
  sellerVerified: true,
  isSaved: false,
};

const MOCK_ORDER_DATA: EscrowOrderData = {
  orderId: "SP-ORD-9421",
  gadgetId: "g-001",
  gadgetTitle: "Apple iPhone 14 Pro Max 256GB Deep Purple",
  gadgetImage:
    "https://images.unsplash.com/photo-1678685888221-cda773a3dcdb?w=600&auto=format&fit=crop&q=80",
  condition: "mint",
  amount: 850000,
  escrowFee: 21250,
  logisticsFee: 4500,
  totalDeposit: 875750,
  buyerName: "Adeola Fashola",
  sellerName: "Chidi Tech Hub",
  status: "FUNDED",
};

function CookieConsentSandboxDemo() {
  const [isOpen, setIsOpen] = useState(false);
  const [lastChoice, setLastChoice] = useState<CookieConsentChoices | null>(null);

  return (
    <div className="flex flex-col items-center justify-center p-6 border border-dashed border-ink/20 bg-paper text-center space-y-3 w-full max-w-md mx-auto rounded-card">
      <div>
        <h4 className="font-primary text-sm font-bold text-ink tracking-[-0.02em]">Cookie Consent Modal</h4>
        <p className="font-secondary text-xs text-ink/65 mt-0.5">
          Presentational only. Open it, try Customize, and the chosen categories show below. Nothing is saved.
        </p>
      </div>
      <Button variant="default" size="sm" onClick={() => setIsOpen(true)}>
        Open Cookie Consent Preview
      </Button>
      {lastChoice && (
        <p className="font-mono text-caption text-ink/65">
          Last choice: {Object.entries(lastChoice).filter(([, on]) => on).map(([id]) => id).join(", ")}
        </p>
      )}
      <CookieConsentModal
        open={isOpen}
        onConsent={(choices) => {
          setLastChoice(choices);
          setIsOpen(false);
        }}
      />
    </div>
  );
}

function EvidenceUploadSandboxDemo() {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="flex flex-col items-center justify-center p-6 border border-dashed border-ink/20 bg-paper text-center space-y-3 w-full max-w-md mx-auto rounded-card">
      <div className="flex h-10 w-10 items-center justify-center bg-state-error/15 text-state-error-strong">
        <AlertTriangle className="h-5 w-5" />
      </div>
      <div>
        <h4 className="font-primary text-sm font-bold text-ink tracking-[-0.02em]">Dispute Evidence Submission Modal</h4>
        <p className="font-secondary text-xs text-ink/65 mt-0.5">
          Modal stays closed by default. Tap the button below to test opening, reviewing, and dismissing the arbitration drawer.
        </p>
      </div>
      <Button
        variant="default"
        size="sm"
        onClick={() => setIsOpen(true)}
        className="gap-2"
      >
        <AlertTriangle className="h-4 w-4 text-state-warning" />
        <span>Open Dispute Modal Preview</span>
      </Button>

      <EvidenceUploadForm
        orderId="SP-ORD-9421"
        orderAmount={850000}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        onSubmitDispute={() => {
          setIsOpen(false);
        }}
      />
    </div>
  );
}

// ============================================================================
// COMPONENT REGISTRY CATALOG
// ============================================================================

export const COMPONENT_REGISTRY: ComponentRegistryItem[] = [
  // --------------------------------------------------------------------------
  // DESIGN SYSTEM TOKENS & RULES (4_ui_system.md — Variation 7)
  // --------------------------------------------------------------------------
  {
    id: "tokens-quick-reference",
    title: "4_ui_system.md Design Tokens & Strict Rules (Variation 7)",
    category: "Tokens & Rules",
    tierLabel: "Design Variation 7 Core",
    description: "Warm editorial paper palette (#F8F7F4), deep carbon ink (#111113), vermilion orange accent (#FF5A25), Space Grotesk + Plus Jakarta Sans typography, and the 6 NEVER rules from 4_ui_system.md.",
    tags: ["Variation 7", "Tokens", "Space Grotesk", "Plus Jakarta Sans", "6 NEVER Rules"],
    render: () => (
      <div className="w-full space-y-6">
        <div>
          <span className="label block mb-3">
            [01] Color Palette &amp; Semantic Tokens (Variation 7)
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 border border-ink-faint bg-paper rounded-card">
              <div className="h-6 w-full bg-paper border border-ink/15 mb-2 rounded-ui" />
              <div className="font-mono font-bold text-ink">--bg / --color-bg-base</div>
              <div className="font-mono text-caption text-ink/65">#F8F7F4 (Warm Paper)</div>
            </div>
            <div className="p-3 border border-ink-faint bg-surface rounded-card">
              <div className="h-6 w-full bg-ink mb-2" />
              <div className="font-mono font-bold text-ink">--ink / --action-primary</div>
              <div className="font-mono text-caption text-ink/65">#111113 (Deep Carbon Ink)</div>
            </div>
            <div className="p-3 border border-ink-faint bg-surface rounded-card">
              <div className="h-6 w-full bg-accent-orange mb-2" />
              <div className="font-mono font-bold text-ink">--accent</div>
              <div className="font-mono text-caption text-ink/65">#FF5A25 (Vermilion Orange)</div>
            </div>
            <div className="p-3 border border-ink-faint bg-surface rounded-card">
              <div className="h-6 w-full bg-surface-muted border border-ink-faint mb-2 rounded-ui" />
              <div className="font-mono font-bold text-ink">--color-bg-muted</div>
              <div className="font-mono text-caption text-ink/65">#F0EFEA (Warm Stone)</div>
            </div>
            <div className="p-3 border border-ink-faint bg-surface rounded-card">
              <div className="h-6 w-full bg-trust mb-2" />
              <div className="font-mono font-bold text-ink">--color-trust</div>
              <div className="font-mono text-caption text-ink/65">#22c55e (Escrow &amp; KYC)</div>
            </div>
            <div className="p-3 border border-ink-faint bg-surface rounded-card">
              <div className="h-6 w-full bg-trust-strong mb-2" />
              <div className="font-mono font-bold text-ink">--color-trust-strong</div>
              <div className="font-mono text-caption text-ink/65">#15803d (WCAG Trust Text)</div>
            </div>
            <div className="p-3 border border-ink-faint bg-surface rounded-card">
              <div className="h-6 w-full bg-state-warning mb-2" />
              <div className="font-mono font-bold text-ink">--color-state-warning</div>
              <div className="font-mono text-caption text-ink/65">#ecc94b (48H SLA / Dispute)</div>
            </div>
            <div className="p-3 border border-ink-faint bg-surface rounded-card">
              <div className="h-6 w-full bg-state-error mb-2" />
              <div className="font-mono font-bold text-ink">--color-state-error</div>
              <div className="font-mono text-caption text-ink/65">#f56565 (Verification Fail)</div>
            </div>
          </div>
        </div>

        <div>
          <span className="label block mb-3">
            [02] Structural Geometry &amp; Typography Semantics (Variation 7)
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 border border-ink-faint bg-paper rounded-card">
              <span className="font-mono font-bold text-ink block">.card (Responsive Radius Frame)</span>
              <p className="font-secondary text-ink/70 text-meta mt-1">
                Architectural cards, tables, and containers use <code className="font-mono bg-surface px-1 border border-ink-faint rounded-card">1px solid rgba(17,17,19,0.12)</code> on <code className="font-mono bg-surface px-1 border border-ink-faint rounded-card">#FFFFFF</code> with <code className="font-mono bg-surface px-1 border border-ink-faint rounded-ui">rounded-card</code> corners (8px desktop · 6px tablet · 4px mobile).
              </p>
            </div>
            <div className="p-3 border border-ink-faint bg-paper rounded-card">
              <span className="font-mono font-bold text-ink block">.btn-primary &amp; Badges (999px Pill)</span>
              <p className="font-secondary text-ink/70 text-meta mt-1">
                Primary CTAs (<code className="font-mono bg-surface px-1 border border-ink-faint rounded-card">#111113</code> fill, <code className="font-mono bg-surface px-1 border border-ink-faint rounded-card">#FF5A25</code> hover) and status badges use <code className="font-mono bg-surface px-1 border border-ink-faint rounded-card">border-radius: 999px</code>.
              </p>
            </div>
            <div className="p-3 border border-ink-faint bg-paper rounded-card">
              <span className="font-mono font-bold text-ink block">Space Grotesk + Plus Jakarta Sans</span>
              <p className="font-secondary text-ink/70 text-meta mt-1">
                Headings: <code className="font-mono bg-surface px-1 border border-ink-faint rounded-card">Space Grotesk (-0.04em)</code>. Body: <code className="font-mono bg-surface px-1 border border-ink-faint rounded-card">Plus Jakarta Sans</code>. Labels &amp; NGN: <code className="font-mono bg-surface px-1 border border-ink-faint rounded-card">Space Grotesk Mono</code>.
              </p>
            </div>
          </div>
        </div>

        <div className="border border-ink/15 bg-paper p-5 rounded-card">
          <div className="flex items-center justify-between gap-2 mb-3 pb-2 border-b border-ink-faint">
            <span className="font-mono text-xs uppercase tracking-[0.15em] text-ink block font-bold">
              [03] The 6 NEVER Rules (4_ui_system.md — Variation 7)
            </span>
            <span className="font-mono text-caption uppercase tracking-wider bg-accent-orange/15 text-accent-orange border border-accent-orange/30 px-2 py-0.5 font-bold">
              Strict Enforcement
            </span>
          </div>
          <ol className="space-y-2 text-xs font-secondary text-ink list-decimal list-inside leading-relaxed">
            <li>
              <strong>NEVER</strong> use legacy cool slate backgrounds (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">#f8fafc</code>) or navy ink (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">#0f172a</code>) — always use Warm Editorial Paper (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">#F8F7F4</code>), Deep Carbon Ink (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">#111113</code>), and Vermilion Orange (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint text-accent-orange rounded-card">#FF5A25</code>) for accents and hover states.
            </li>
            <li>
              <strong>NEVER</strong> place raw Trust Green (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">#22c55e</code>) text directly on light backgrounds (fails WCAG). Always use <code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint text-trust-strong rounded-card">--color-trust-strong (#15803d)</code> and reserve green strictly for verified escrow/KYC signals.
            </li>
            <li>
              <strong>NEVER</strong> hard-code a radius (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-ui">rounded-[8px]</code>, <code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-ui">rounded-none</code>). Cards, panels and inputs use <code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-ui">rounded-card</code> / <code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-ui">rounded-ui</code>, driven by one responsive token (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-ui">--radius-base</code>: 8px desktop, 6px tablet, 4px mobile). Primary CTAs (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-ui">.btn-primary</code>) and status badges keep the <code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-ui">rounded-full</code> pill.
            </li>
            <li>
              <strong>NEVER</strong> use Warning amber for failures or Error red for disputes. 48H SLA &amp; Dispute Open = warning (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint text-state-warning-strong rounded-card">#ecc94b</code>), Verification Failed = error (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint text-state-error-strong rounded-card">#f56565</code>), Escrow Funded = success (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint text-trust-strong rounded-card">#088235</code>).
            </li>
            <li>
              <strong>NEVER</strong> set NGN currency amounts, order IDs (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">SP-ORD-*</code>), or <code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">.label</code> index tags (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">[01] VAULT</code>) in body font — always use <code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">Space Grotesk</code> monospace (<code className="font-mono bg-surface px-1 py-0.5 border border-ink-faint rounded-card">font-mono</code>).
            </li>
            <li>
              <strong>NEVER</strong> write or compute money values in floating-point major units — always store and calculate in integer kobo/cents before formatting for display.
            </li>
          </ol>
        </div>
      </div>
    ),
  },

  // --------------------------------------------------------------------------
  // MARKETING & TRUST (Phase 1)
  // --------------------------------------------------------------------------
  {
    id: "marketing-institutional-hero",
    title: "InstitutionalHero (Design Variation 7)",
    category: "Marketing & Trust",
    tierLabel: "Design Variation 7",
    description: "Editorial P2P Gadget Escrow hero: Space Grotesk display typography ('SECURE EXCHANGE. VERIFIED TECH.'), Plus Jakarta Sans subcopy, pill primary CTA, and 3-column architectural vault/KYC/SLA cards.",
    tags: ["Hero", "Variation 7", "Space Grotesk", "Plus Jakarta Sans", "3-Column Cards"],
    render: () => (
      <div className="w-full border border-ink-faint overflow-hidden">
        <InstitutionalHero />
      </div>
    ),
  },
  {
    id: "marketing-trust-pillars",
    title: "TrustPillarsGrid (Phase 1 §3)",
    category: "Marketing & Trust",
    tierLabel: "Phase 1: Marketing",
    description: "4 Core pillars of trust: Biometric KYC, Segregated Vaults, Tracked Logistics, and 48-Hour SLA.",
    tags: ["Trust Hub", "Pillars", "Fraud Prevention"],
    render: () => <TrustPillarsGrid />,
  },
  {
    id: "marketing-policy-accordion",
    title: "PolicyAccordion (Phase 1 §3)",
    category: "Marketing & Trust",
    tierLabel: "Phase 1: Marketing",
    description: "Expandable policy questions detailing the 48-hour hardware diagnostic SLA and inspection guarantees.",
    tags: ["Policy", "FAQ", "Accordion", "Legal SLA"],
    render: () => <PolicyAccordion />,
  },
  {
    id: "marketing-escrow-timeline",
    title: "EscrowTimelineExplainer (Phase 1 §3)",
    category: "Marketing & Trust",
    tierLabel: "Phase 1: Marketing",
    description: "Visual 4-step escrow timeline walkthrough for buyers and sellers.",
    tags: ["Escrow Flow", "Timeline", "Milestones"],
    render: () => <EscrowTimelineExplainer />,
  },
  {
    id: "marketing-pricing-tier-cards",
    title: "PricingTierCards (Phase 1 §2)",
    category: "Marketing & Trust",
    tierLabel: "Phase 1: Marketing",
    description: "Transparent fee tiers: 2.5% Premium (>₦500k), 3.5% Standard (₦100k-₦500k), and 5.0% Basic (<₦100k).",
    tags: ["Pricing", "Fee Tiers", "Escrow Calculator"],
    render: () => <PricingTierCards />,
  },
  {
    id: "marketing-fee-calculator",
    title: "EscrowFeeCalculator (Phase 1 §2)",
    category: "Marketing & Trust",
    tierLabel: "Phase 1: Marketing",
    description: "Interactive real-time client arithmetic fee calculator with exact kobo precision and buyer/seller toggles.",
    tags: ["Fee Calculator", "Client Math", "Kobo Precision"],
    render: () => <EscrowFeeCalculator />,
  },
  {
    id: "marketing-legal-sidebar-nav",
    title: "LegalSidebarNav (Phase 1 §3)",
    category: "Marketing & Trust",
    tierLabel: "Phase 1: Marketing",
    description: "Compliance document navigation sidebar linking all 9 statutory escrow agreements and SLA policies.",
    tags: ["Legal Docs", "Compliance", "Sidebar"],
    render: () => (
      <div className="max-w-xs">
        <LegalSidebarNav activeSlug="buyer-protection" />
      </div>
    ),
  },

  // --------------------------------------------------------------------------
  // TIER 1 ATOMIC COMPONENTS
  // --------------------------------------------------------------------------
  {
    id: "atom-button-variants",
    title: "Buttons & Pill CTA Semantics (Variation 7)",
    category: "Tier 1 Atoms",
    tierLabel: "Tier 1 Foundation",
    description: "Button variants conforming to 4_ui_system.md (Variation 7): 999px pill radius (rounded-full), #111113 deep carbon ink fill, #FF5A25 vermilion hover, 44px min-touch target.",
    tags: ["Button", "Pill CTA", "999px Radius", "Vermilion Hover"],
    render: () => (
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="default">Primary CTA (#111113)</Button>
        <Button variant="secondary">Secondary Button</Button>
        <Button variant="outline">Outline Button</Button>
        <Button variant="ghost">Ghost Button</Button>
        <Button variant="destructive">Destructive (Dispute)</Button>
        <Button className="bg-trust text-ink hover:bg-state-success-bright font-semibold">Trust Action (Release)</Button>
      </div>
    ),
  },
  {
    id: "atom-badge-variants",
    title: "Badges & Trust Signal Discipline (Variation 7)",
    category: "Tier 1 Atoms",
    tierLabel: "Tier 1 Foundation",
    description: "Space Grotesk monospace uppercase badges: Trust Green is strictly reserved for verified escrow/KYC signals. Status badges use 999px pill geometry or crisp architectural tags.",
    tags: ["Badges", "Trust Green", "Space Grotesk Mono"],
    render: () => (
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="trust" className="gap-1.5 font-mono text-xs">
          <ShieldCheck className="h-3.5 w-3.5 text-trust" />
          <span>Escrow Active (Verified)</span>
        </Badge>
        <Badge variant="secondary" className="font-mono text-xs">
          Mint Condition
        </Badge>
        <Badge variant="warning" className="font-mono text-xs">
          48H Inspection SLA
        </Badge>
        <Badge variant="destructive" className="font-mono text-xs">
          Verification Rejected
        </Badge>
      </div>
    ),
  },

  // --------------------------------------------------------------------------
  // TIER 2 MARKETPLACE COMPONENTS
  // --------------------------------------------------------------------------
  {
    id: "marketplace-listing-card",
    title: "GadgetListingCard (Architectural Hairline Card)",
    category: "Tier 2 Marketplace",
    tierLabel: "Tier 2 Public Feed",
    description: "4:3 media aspect ratio, Space Grotesk title, Space Grotesk Mono kobo price, location, condition chips, and verified trust badge slot inside a 1px solid var(--ink-faint) frame.",
    tags: ["Listing Card", "Gadget", "Price Kobo", "4:3 Aspect"],
    render: () => (
      <div className="w-full max-w-sm mx-auto">
        <GadgetListingCard listing={MOCK_LISTING} />
      </div>
    ),
  },
  {
    id: "marketplace-skeleton",
    title: "GadgetListingSkeleton & Grid Loader",
    category: "Tier 2 Marketplace",
    tierLabel: "Tier 2 Public Feed",
    description: "Warm stone (#F0EFEA) skeleton state matching the exact card aspect ratio and metadata structure without layout shifts.",
    tags: ["Skeleton", "Loading State", "Feed Placeholder"],
    render: () => (
      <div className="w-full max-w-sm mx-auto">
        <GadgetListingSkeleton />
      </div>
    ),
  },
  {
    id: "marketplace-search-bar",
    title: "SearchBar with Category Dropdown",
    category: "Tier 2 Marketplace",
    tierLabel: "Tier 2 Public Feed",
    description: "Global search input with auto-filtering and category selectors.",
    tags: ["Search", "Filters", "Input Control"],
    render: () => <SearchBar onQueryChange={() => {}} />,
  },

  // --------------------------------------------------------------------------
  // TIER 3 ESCROW COMPONENTS
  // --------------------------------------------------------------------------
  {
    id: "escrow-order-summary-card",
    title: "OrderSummaryCard (Phase 2 & 4)",
    category: "Tier 3 Escrow",
    tierLabel: "Phase 4: Escrow",
    description: "Collapsible order details showing gadget thumbnail, serial/condition, segregated vault balance, and fee breakdown.",
    tags: ["Order Summary", "Escrow Vault", "Fee Breakdown"],
    render: () => (
      <div className="w-full max-w-md mx-auto">
        <OrderSummaryCard order={MOCK_ORDER_DATA} />
      </div>
    ),
  },
  {
    id: "escrow-secure-checkout-btn",
    title: "SecureCheckoutButton (Phase 2 §2)",
    category: "Tier 3 Escrow",
    tierLabel: "Phase 2: Payment",
    description: "Locked escrow checkout pill CTA with Paystack/Flutterwave gateway status and SSL encryption guarantee.",
    tags: ["Checkout", "Payment CTA", "Vault Lock"],
    render: () => (
      <div className="w-full max-w-md mx-auto">
        <SecureCheckoutButton amount={875750} />
      </div>
    ),
  },
  {
    id: "escrow-stepper",
    title: "EscrowTrackerStepper (Horizontal Ledger)",
    category: "Tier 3 Escrow",
    tierLabel: "Tier 3 Escrow Ledger",
    description: "5-stage progression: Agreement Created, Funds Locked, Courier In-Transit, 48H Diagnostic Window, Funds Settled.",
    tags: ["Stepper", "Escrow Milestones", "Inspection SLA"],
    render: () => <EscrowTrackerStepper currentState="funds_held" />,
  },
  {
    id: "escrow-status-bar",
    title: "EscrowStatusBar (order status island)",
    category: "Tier 3 Escrow",
    tierLabel: "Tier 3 Escrow Ledger",
    description: "Sticky contextual banner showing Order ID in Space Grotesk Mono, 48-Hour Inspection Countdown timer, and quick action.",
    tags: ["Status Bar", "Countdown", "Inspection Window"],
    render: () => (
      <EscrowStatusBar
        orderShortId="SP-ORD-9421" // sandbox sample only
        state="INSPECTION_PERIOD"
        initialSecondsRemaining={108000}
        itemTitle="Apple iPhone 13 Pro 256GB"
      />
    ),
  },
  {
    id: "escrow-system-milestone",
    title: "SystemMilestoneBubble (Phase 4 §2)",
    category: "Tier 3 Escrow",
    tierLabel: "Phase 4: Escrow",
    description: "Permanent, immutable system-injected milestone event bubbles for the P2P chat ledger.",
    tags: ["Milestone", "P2P Ledger", "Immutable Event"],
    render: () => (
      <div className="w-full max-w-md mx-auto space-y-2">
        <SystemMilestoneBubble
          milestone={{
            id: "ms-1",
            type: "FUNDED",
            title: "Escrow Funded",
            description: "Buyer locked ₦850,000 in segregated escrow account. Safe to dispatch package.",
            timestamp: "10:14 AM",
          }}
        />
        <SystemMilestoneBubble
          milestone={{
            id: "ms-2",
            type: "DELIVERED",
            title: "Device Delivered",
            description: "Courier delivered device. 48-Hour Hardware Diagnostic SLA has commenced.",
            timestamp: "02:30 PM",
          }}
        />
      </div>
    ),
  },

  // --------------------------------------------------------------------------
  // SELLER & WALLET (Phase 3)
  // --------------------------------------------------------------------------
  {
    id: "seller-stats-overview",
    title: "SellerStatsOverview (Phase 3 §1)",
    category: "Seller & Wallet",
    tierLabel: "Phase 3: Seller",
    description: "Metric cards: Active Listings, Settled Sales Volume, and Locked Escrow Balance in Space Grotesk Mono.",
    tags: ["Seller Metrics", "Volume", "Escrow Balance"],
    render: () => <SellerStatsOverview stats={SAMPLE_SELLER_STATS} />,
  },
  {
    id: "seller-recent-orders-table",
    title: "RecentOrdersTable (Phase 3 §1)",
    category: "Seller & Wallet",
    tierLabel: "Phase 3: Seller",
    description: "Live merchant orders table with order IDs, buyers, amounts in kobo, and status indicators.",
    tags: ["Orders Table", "Merchant Console", "Order Status"],
    render: () => <RecentOrdersTable orders={SAMPLE_SELLER_ORDERS} />,
  },
  {
    id: "seller-quick-action-banner",
    title: "QuickActionBanner (Phase 3 §1)",
    category: "Seller & Wallet",
    tierLabel: "Phase 3: Seller",
    description: "Verified seller callout to list new gadgets under verified escrow protections.",
    tags: ["Sell CTA", "Quick Action", "Listing"],
    render: () => <QuickActionBanner />,
  },
  {
    id: "seller-balance-card",
    title: "BalanceCard (Phase 3 §2)",
    category: "Seller & Wallet",
    tierLabel: "Phase 3: Seller",
    description: "Seller earnings: money in escrow, payouts on their way, and money already paid out. Payouts are automatic.",
    tags: ["Wallet Balance", "Payouts", "NIP Settlement"],
    render: () => (
      <div className="w-full max-w-3xl mx-auto">
        <BalanceCard owedNaira={420000} lockedInEscrowNaira={1530000} paidOutNaira={2875000} />
      </div>
    ),
  },
  {
    id: "seller-bank-acc-list",
    title: "BankAccList (Phase 3 §2)",
    category: "Seller & Wallet",
    tierLabel: "Phase 3: Seller",
    description: "Saved NIP settlement bank accounts with primary badge and add-account trigger.",
    tags: ["Bank Accounts", "NIP Transfer", "Settlement"],
    render: () => (
      <div className="w-full max-w-md mx-auto">
        <BankAccList />
      </div>
    ),
  },
  {
    id: "seller-transaction-ledger",
    title: "TransactionHistoryLedger (Phase 3 §2)",
    category: "Seller & Wallet",
    tierLabel: "Phase 3: Seller",
    description: "Audit ledger of payouts, escrow credits, and gateway transaction references.",
    tags: ["Ledger", "Transaction History", "Audit Trail"],
    render: () => <TransactionHistoryLedger />,
  },

  // --------------------------------------------------------------------------
  // USER & SUPPORT (Phase 5)
  // --------------------------------------------------------------------------
  {
    id: "user-avatar-changer",
    title: "AvatarChangeCard (Phase 5 §1)",
    category: "User & Support",
    tierLabel: "Phase 5: User Settings",
    description: "Responsive profile photo changer: native camera/file upload, drag-and-drop, 6 curated merchant headshot presets, initials generator, and global auth sync.",
    tags: ["Avatar", "Profile Photo", "Presets", "Camera Upload", "Responsive"],
    render: () => (
      <div className="w-full max-w-2xl mx-auto">
        <AvatarChangeCard />
      </div>
    ),
  },
  {
    id: "user-profile-details",
    title: "ProfileDetailsForm (Phase 5 §1)",
    category: "User & Support",
    tierLabel: "Phase 5: User",
    description: "Merchant contact details, verified phone number, and location management.",
    tags: ["Profile", "Settings", "Account Details"],
    render: () => (
      <div className="w-full max-w-lg mx-auto">
        <ProfileDetailsForm />
      </div>
    ),
  },
  {
    id: "user-security-settings",
    title: "SecuritySettings (Phase 5 §1)",
    category: "User & Support",
    tierLabel: "Phase 5: User",
    description: "Two-factor authentication (2FA) toggle, password updates, and session termination.",
    tags: ["Security", "2FA", "Authentication"],
    render: () => (
      <div className="w-full max-w-lg mx-auto">
        <SecuritySettings />
      </div>
    ),
  },
  {
    id: "user-kyc-status-badge",
    title: "KYCStatusBadge (Phase 5 §1)",
    category: "User & Support",
    tierLabel: "Phase 5: User",
    description: "SmileID verification tier badge with compliance status and upgrade triggers.",
    tags: ["KYC Badge", "SmileID", "Compliance Status"],
    render: () => (
      <div className="flex flex-wrap items-center gap-4">
        <KYCStatusBadge status="verified" idLast4="8492" verifiedAt="Oct 2026" />
        <KYCStatusBadge status="pending" />
        <KYCStatusBadge status="unverified" />
        <KYCStatusBadge status="rejected" reason="Your selfie didn't match the photo on your ID record." />
      </div>
    ),
  },
  {
    id: "user-notification-feed",
    title: "NotificationFeed (Phase 5 §2)",
    category: "User & Support",
    tierLabel: "Phase 5: User",
    description: "Live escrow alerts feed: payment confirmations, courier transit milestones, and 48-hour inspection countdown alerts.",
    tags: ["Notifications", "Push Alerts", "Escrow Updates"],
    render: () => (
      <div className="w-full max-w-md mx-auto">
        <NotificationFeed notifications={SAMPLE_NOTIFICATIONS} />
      </div>
    ),
  },
  {
    id: "user-faq-quick-links",
    title: "FAQQuickLinks (Phase 5 §3)",
    category: "User & Support",
    tierLabel: "Phase 5: Support",
    description: "Touch-friendly instant suggestion pills for prompt dispute and escrow queries.",
    tags: ["FAQ", "Suggestions", "Support Assistance"],
    render: () => (
      <div className="w-full max-w-md mx-auto">
        <FAQQuickLinks />
      </div>
    ),
  },

  // --------------------------------------------------------------------------
  // ADMIN MEDIATION (Phase 6)
  // --------------------------------------------------------------------------
  {
    id: "admin-dispute-queue-table",
    title: "DisputeQueueDataTable (Phase 6 §2)",
    category: "Admin Mediation",
    tierLabel: "Phase 6: Admin",
    description: "Arbitration queue automatically sorted by SLA urgency and locked vault amount.",
    tags: ["Dispute Queue", "SLA Sorting", "Admin Triage"],
    render: () => <DisputeQueueDataTable cases={SAMPLE_DISPUTE_QUEUE} onSelectCase={() => {}} />,
  },
  {
    id: "admin-kyc-approval-queue",
    title: "KYCManualApprovalQueue (Phase 6 §2)",
    category: "Admin Mediation",
    tierLabel: "Phase 6: Admin",
    description: "Manual biometric KYC document verification queue with approve/reject actions.",
    tags: ["KYC Triage", "Manual Review", "Biometric Audit"],
    render: () => <KYCManualApprovalQueue items={SAMPLE_PENDING_KYC} />,
  },
  {
    id: "admin-evidence-viewer",
    title: "EvidenceViewer (Phase 6 §1)",
    category: "Admin Mediation",
    tierLabel: "Phase 6: Admin",
    description: "Split-pane diagnostic evidence viewer: unboxing video, 3uTools diagnostic logs, and serial receipt photos.",
    tags: ["Evidence", "Diagnostic Viewer", "Arbitration"],
    render: () => <EvidenceViewer evidence={SAMPLE_EVIDENCE} />,
  },
  {
    id: "admin-readonly-chat",
    title: "ReadonlyChatTranscript (Phase 6 §1)",
    category: "Admin Mediation",
    tierLabel: "Phase 6: Admin",
    description: "Immutable, audit-logged P2P chat transcript with timestamps and masked contact info warnings.",
    tags: ["Chat Transcript", "Immutable Ledger", "Audit Trail"],
    render: () => (
      <div className="w-full max-w-md mx-auto">
        <ReadonlyChatTranscript messages={SAMPLE_TRANSCRIPT} />
      </div>
    ),
  },
  {
    id: "admin-verdict-action-group",
    title: "VerdictActionGroup (Phase 6 §1)",
    category: "Admin Mediation",
    tierLabel: "Phase 6: Admin",
    description: "Binding arbitration rulings: Rule in favor of Buyer (Refund), Seller (Release), or a Partial Refund of a set amount.",
    tags: ["Ruling", "Arbitration Decision", "Payout Instruction"],
    render: () => (
      <div className="w-full max-w-md mx-auto">
        <VerdictActionGroup itemPrice={850000} deliveryFee={3000} fees={14750} caseId="dsp-101" onExecuteVerdict={() => {}} />
      </div>
    ),
  },

  // --------------------------------------------------------------------------
  // FORMS & ONBOARDING (Phase 1 & Phase 2)
  // --------------------------------------------------------------------------
  {
    id: "form-auth-form",
    title: "AuthForm (Phase 1 §4)",
    category: "Forms",
    tierLabel: "Phase 1: Auth",
    description: "Login and registration form with password visibility toggle, 2FA prompt, and validation states.",
    tags: ["Auth Form", "Login", "Register", "Inputs"],
    render: () => (
      <div className="w-full max-w-sm mx-auto">
        <AuthForm mode="login" />
      </div>
    ),
  },
  {
    id: "form-helper-text",
    title: "FormHelperText (Phase 1 §4)",
    category: "Forms",
    tierLabel: "Phase 1: Auth",
    description: "Contextual input validation helper text with icons for error, success, warning, and default states.",
    tags: ["Helper Text", "Validation", "Field Status"],
    render: () => (
      <div className="space-y-2 max-w-sm mx-auto">
        <FormHelperText variant="default">Must be at least 8 characters</FormHelperText>
        <FormHelperText variant="error">Password must contain at least one numeral</FormHelperText>
        <FormHelperText variant="success">Government ID format verified</FormHelperText>
        <FormHelperText variant="warning">Phone number requires international +234 format</FormHelperText>
      </div>
    ),
  },
  {
    id: "form-camera-capture",
    title: "CameraCaptureWidget (Phase 1 §5)",
    category: "Forms",
    tierLabel: "Phase 2: KYC",
    description: "SmileID biometric liveness detection and live selfie capture interface with alignment oval.",
    tags: ["Camera", "Biometrics", "Liveness Detection", "Selfie"],
    render: () => (
      <div className="w-full max-w-sm mx-auto">
        <CameraCaptureWidget onCaptureComplete={() => {}} />
      </div>
    ),
  },
  {
    id: "form-document-upload",
    title: "DocumentUploadArea (Phase 1 §5)",
    category: "Forms",
    tierLabel: "Phase 2: KYC",
    description: "NIN/Voters Card/Passport upload area with drag-and-drop file preview and upload progress indicator.",
    tags: ["KYC Upload", "Government ID", "File Drop"],
    render: () => (
      <div className="w-full max-w-md mx-auto">
        <DocumentUploadArea onComplete={() => {}} />
      </div>
    ),
  },
  {
    id: "form-evidence-upload",
    title: "EvidenceUploadForm (Phase 4 §3)",
    category: "Forms",
    tierLabel: "Phase 4: Dispute",
    description: "Dispute evidence submission form: select defect type, upload diagnostic video, and submit for arbitration.",
    tags: ["Dispute Form", "Evidence Upload", "Report Issue"],
    render: () => <EvidenceUploadSandboxDemo />,
  },

  // --------------------------------------------------------------------------
  // OVERLAYS & SHELL
  // --------------------------------------------------------------------------
  {
    id: "overlay-cookie-consent",
    title: "CookieConsentModal (NDPR Cookie Notice)",
    category: "Overlays",
    tierLabel: "Tier 1 Foundation",
    description: "Cookie notice with equal-weight Reject / Accept and a Preferences view (strictly necessary locked on, optional categories off by default). Consent storage is not wired yet.",
    tags: ["Cookies", "Consent", "NDPR", "Dialog"],
    render: () => <CookieConsentSandboxDemo />,
  },
  {
    id: "overlay-navbar",
    title: "Navbar (Variation 7 Editorial Header)",
    category: "Overlays",
    tierLabel: "Tier 1 Foundation",
    description: "80px (h-20) header with SCROWPOINT. wordmark, uppercase navigation links, notification dropdown, and pill Sign In / Sell Gadget CTAs.",
    tags: ["Navbar", "Header", "Variation 7", "SCROWPOINT."],
    render: () => (
      <div className="w-full">
        <Navbar unreadNotificationsCount={3} />
      </div>
    ),
  },
  {
    id: "overlay-mobile-bottom-nav",
    title: "MobileBottomNav (Fixed App Navigation)",
    category: "Overlays",
    tierLabel: "Tier 1 Foundation",
    description: "Reconciled bottom navigation for mobile screens (<768px): Market, Trust Hub, Escrow, Seller Hub (authenticated only), and Profile.",
    tags: ["Mobile Bottom Bar", "Webapp Nav", "Touch Friendly", "44px Targets"],
    render: () => (
      <div className="w-full max-w-md mx-auto relative h-20 overflow-hidden border border-ink-faint bg-paper p-2 rounded-card">
        <span className="label block text-center mb-1">
          Simulated Mobile Screen Nav Bar
        </span>
        <div className="relative">
          <MobileBottomNav className="relative bottom-auto" />
        </div>
      </div>
    ),
  },
  {
    id: "footer-strategy-1-marketing",
    title: "MarketingFatFooter (Strategy 1: The 'Fat' Footer)",
    category: "Marketing & Trust",
    tierLabel: "Level 1: Public Marketing",
    description: "Comprehensive safety-net directory for landing and pricing pages: secondary CTA banner ('Get Started for Free'), multi-column doormat navigation, newsletter signup, NDPR/ISO security badges, and trust certificates.",
    tags: ["Footer", "Marketing", "Directory", "Trust Badges", "Newsletter"],
    render: () => (
      <div className="w-full border border-ink-faint overflow-hidden">
        <MarketingFatFooter />
      </div>
    ),
  },
  {
    id: "footer-strategy-2-minimalist",
    title: "MinimalistAuthFooter (Strategy 2: The Minimalist Footer)",
    category: "Forms",
    tierLabel: "Level 2: Auth & Onboarding",
    description: "Clean, distraction-free single-row footer eliminating funnel leaks on login, register, KYC camera verify, and checkout screens. Features interactive locale selector and live help modal.",
    tags: ["Footer", "Minimalist", "Auth", "Onboarding", "Locale Selector"],
    render: () => (
      <div className="w-full border border-ink-faint overflow-hidden bg-paper p-4 rounded-card">
        <div className="py-6 px-4 bg-surface border border-ink-faint mb-4 text-center rounded-card">
          <span className="label">Simulated Form Wizard Screen Area</span>
        </div>
        <MinimalistAuthFooter />
      </div>
    ),
  },
  {
    id: "footer-strategy-3-utility-bar",
    title: "DashboardUtilityBar (Strategy 3: Compact Utility Bar)",
    category: "Overlays",
    tierLabel: "Level 3: Protected Workspace",
    description: "Preserves vertical screen real estate for dashboards, feeds, and dispute desks. Features live system operational pulse dot, build metadata (v2.4.1), interactive ⌘K keyboard shortcuts modal dialog, and release notes drawer.",
    tags: ["Footer", "Utility Bar", "System Status", "Shortcuts ⌘K", "Build Version"],
    render: () => (
      <div className="w-full border border-ink-faint overflow-hidden bg-paper rounded-card">
        <div className="py-12 px-6 text-center">
          <span className="label">
            Simulated Logged-In Workspace (e.g., Seller Hub / Wallet / Escrow Desk)
          </span>
        </div>
        <DashboardUtilityBar />
      </div>
    ),
  },
];

// ============================================================================
// MAIN SANDBOX COMPONENT
// ============================================================================

export default function SandboxPage() {
  const [activeCategory, setActiveCategory] = useState<ComponentCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const categories: { label: string; value: ComponentCategory; count: number }[] = [
    { label: "All Components", value: "all", count: COMPONENT_REGISTRY.length },
    {
      label: "Tokens & Rules",
      value: "Tokens & Rules",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "Tokens & Rules").length,
    },
    {
      label: "Tier 1 Atoms",
      value: "Tier 1 Atoms",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "Tier 1 Atoms").length,
    },
    {
      label: "Tier 2 Marketplace",
      value: "Tier 2 Marketplace",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "Tier 2 Marketplace").length,
    },
    {
      label: "Tier 3 Escrow",
      value: "Tier 3 Escrow",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "Tier 3 Escrow").length,
    },
    {
      label: "Marketing & Trust",
      value: "Marketing & Trust",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "Marketing & Trust").length,
    },
    {
      label: "Seller & Wallet",
      value: "Seller & Wallet",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "Seller & Wallet").length,
    },
    {
      label: "User & Support",
      value: "User & Support",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "User & Support").length,
    },
    {
      label: "Admin Mediation",
      value: "Admin Mediation",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "Admin Mediation").length,
    },
    {
      label: "Forms",
      value: "Forms",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "Forms").length,
    },
    {
      label: "Overlays",
      value: "Overlays",
      count: COMPONENT_REGISTRY.filter((c) => c.category === "Overlays").length,
    },
  ];

  const filteredComponents = useMemo(() => {
    return COMPONENT_REGISTRY.filter((item) => {
      const matchesCategory =
        activeCategory === "all" || item.category === activeCategory;
      const matchesQuery =
        !searchQuery ||
        item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.tags.some((t) => t.toLowerCase().includes(searchQuery.toLowerCase()));
      return matchesCategory && matchesQuery;
    });
  }, [activeCategory, searchQuery]);

  return (
    <AuthProvider>
      <ToastProvider>
        <div className="min-h-screen bg-paper text-ink font-secondary">
          {/* Header Banner */}
          <div className="border-b border-ink-faint bg-paper/95 backdrop-blur-md sticky top-0 z-30">
            <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between px-4 sm:px-8">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center bg-ink text-white">
                  <Boxes className="h-4 w-4" />
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="font-primary text-lg font-extrabold tracking-[-0.05em] text-ink">
                    SCROWPOINT<span className="text-accent-orange">.</span>
                  </span>
                  <span className="text-ink/25">/</span>
                  <h1 className="font-primary text-sm font-bold tracking-[-0.02em] text-ink flex items-center gap-2">
                    <span>Component Sandbox</span>
                    <span className="font-mono text-caption bg-trust/15 text-trust-strong border border-trust/30 px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                      Variation 7 • 4_ui_system.md
                    </span>
                  </h1>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="hidden sm:inline-flex label">
                  {COMPONENT_REGISTRY.length} Documented Components
                </span>
              </div>
            </div>
          </div>

          {/* Two-Column Layout Container */}
          <div className="mx-auto max-w-[1600px] px-4 sm:px-8 py-8">
            <div className="flex flex-col md:flex-row gap-8 items-start">
              {/* ==================================================================
                  LEFT COLUMN: FIXED CATEGORY NAVIGATION SIDEBAR
                  ================================================================== */}
              <aside className="w-full md:w-64 shrink-0 space-y-6 md:sticky md:top-24">
                {/* Search Bar */}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink/50" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter registry..."
                    className="h-9 w-full border border-ink/15 bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-ink/45 focus:bg-surface focus:outline-none focus:border-ink focus:ring-1 focus:ring-ink transition-colors duration-200 ease-out rounded-ui"
                  />
                </div>

                {/* Navigation Categories */}
                <div className="space-y-1">
                  <span className="label px-2 block mb-2">
                    Categories
                  </span>
                  {categories.map((cat) => {
                    const isActive = activeCategory === cat.value;

                    return (
                      <button
                        key={cat.value}
                        type="button"
                        onClick={() => setActiveCategory(cat.value)}
                        className={cn(
                          "flex w-full items-center justify-between px-3 py-2 text-xs font-medium transition-colors duration-200 ease-out text-left select-none cursor-pointer",
                          isActive
                            ? "bg-ink text-white font-semibold"
                            : "text-ink/70 hover:bg-surface-muted hover:text-ink"
                        )}
                      >
                        <span>{cat.label}</span>
                        <span
                          className={cn(
                            "font-mono text-caption px-1.5 py-0.5",
                            isActive
                              ? "bg-accent-orange text-white font-bold"
                              : "bg-surface-muted text-ink/65"
                          )}
                        >
                          {cat.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Design System Rules Reference Box */}
                <div className="border border-ink-faint bg-surface p-4 space-y-2.5 text-xs text-ink/70 rounded-card">
                  <div className="flex items-center gap-1.5 font-primary font-bold text-ink tracking-[-0.02em]">
                    <ShieldCheck className="h-4 w-4 text-trust" />
                    <span>Variation 7 Directives</span>
                  </div>
                  <ul className="space-y-1.5 text-meta leading-relaxed list-disc list-inside font-secondary">
                    <li>Canvas: Warm Paper (#F8F7F4)</li>
                    <li>Ink: Deep Carbon (#111113)</li>
                    <li>Accent: Vermilion (#FF5A25)</li>
                    <li>Cards: 1px solid var(--ink-faint)</li>
                    <li>Primary CTAs: 999px Pill</li>
                    <li>Headings: Space Grotesk (-0.04em)</li>
                    <li>Body: Plus Jakarta Sans</li>
                    <li>Labels &amp; NGN: Space Grotesk Mono</li>
                  </ul>
                </div>
              </aside>

              {/* ==================================================================
                  RIGHT COLUMN: MAIN COMPONENT DISPLAY VIEWPORT
                  ================================================================== */}
              <main className="flex-1 space-y-8 overflow-y-auto w-full">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-ink-faint">
                  <div>
                    <h2 className="font-primary text-2xl font-bold tracking-[-0.04em] text-ink">
                      {categories.find((c) => c.value === activeCategory)?.label}
                    </h2>
                    <p className="font-secondary text-xs text-ink/65 mt-0.5">
                      Displaying {filteredComponents.length} production-ready React components complying with Design Variation 7 (4_ui_system.md).
                    </p>
                  </div>

                  <span className="label">
                    Registry Items: {filteredComponents.length} / {COMPONENT_REGISTRY.length}
                  </span>
                </div>

                {/* Component Cards Display Grid */}
                {filteredComponents.length === 0 ? (
                  <EmptyState
                    title="No Components Found"
                    description={`We couldn't find any components matching "${searchQuery}".`}
                    actionLabel="Clear Filter"
                    onAction={() => {
                      setSearchQuery("");
                      setActiveCategory("all");
                    }}
                  />
                ) : (
                  <div className="space-y-8">
                    {filteredComponents.map((item) => (
                      <Card
                        key={item.id}
                        id={item.id}
                        className="w-full border border-ink-faint bg-surface overflow-hidden transition-all duration-200 ease-out hover:border-ink/30 rounded-card"
                      >
                        {/* Component Card Header */}
                        <CardHeader className="bg-paper p-5 border-b border-ink-faint flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <CardTitle className="font-primary text-base font-bold text-ink tracking-[-0.03em]">
                                {item.title}
                              </CardTitle>
                              <Badge
                                variant="secondary"
                                className="font-mono text-caption py-0 tracking-wider uppercase"
                              >
                                {item.tierLabel}
                              </Badge>
                            </div>
                            <CardDescription className="font-secondary text-xs text-ink/65 mt-1 max-w-2xl leading-relaxed">
                              {item.description}
                            </CardDescription>
                          </div>

                          {/* Tags */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.tags.map((tag) => (
                              <span
                                key={tag}
                                className="font-mono text-caption uppercase tracking-wider bg-surface border border-ink-faint px-2 py-0.5 text-ink/70 rounded-card"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </CardHeader>

                        {/* Component Live Render Canvas */}
                        <CardContent className="p-6 bg-surface flex flex-col items-center justify-center min-h-36">
                          <div className="w-full">{item.render()}</div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </main>
            </div>
          </div>
        </div>
      </ToastProvider>
    </AuthProvider>
  );
}
