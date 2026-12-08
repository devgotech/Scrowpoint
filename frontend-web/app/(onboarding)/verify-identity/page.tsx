"use client";

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Script from "next/script";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Clock,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { MinimalistAuthFooter } from "@/components/footers";
import { kycApi, type SandboxOutcomeDTO } from "@/lib/api";
import { ContinueOnPhonePanel } from "@/components/kyc/ContinueOnPhonePanel";
import { IdDetailsForm, type IdDetails } from "@/components/kyc/IdDetailsForm";
import { ManualIdUploadForm } from "@/components/kyc/ManualIdUploadForm";
import { useAuth } from "@/components/providers/AuthContext";

// True when this page was opened through the "Use your phone" QR handoff.
const subscribeToNothing = () => () => {};
function useIsPhoneHandoff() {
  return useSyncExternalStore(
    subscribeToNothing,
    () => new URLSearchParams(window.location.search).get("device") === "phone",
    () => false
  );
}

/**
 * Screen 6: Identity Verification (KYC) (Phase 2 §2)
 * Route: app/(onboarding)/verify-identity/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Warm Stone (#F0EFEA)
 * - Deep Carbon Ink (#111113), Vermilion Orange (#FF5A25), Forest Trust Green (#15803d)
 * - 0px sharp architectural cards (border-ink-faint) paired with 999px pill primary CTAs
 */

export type KycFlowState =
  | "active_form"
  | "pending_review"
  | "rejected_retry"
  | "approved";

// Smile ID Web SDK v12 (current; uses the v3 API and v3 tokens).
const SMILE_ID_SCRIPT_URL = "https://cdn.usesmileid.com/inline/v12/js/script.min.js";

// Nigerian ID types we can offer, in preference order. The form shows only
// those Smile ID has enabled for Biometric KYC on our account (the backend
// reads them from Smile ID per session), so enabling NIN_V2 / BVN in Smile ID
// makes them appear with no code change. These are the types Smile ID lists
// for Biometric KYC in Nigeria; BVN_MFA isn't supported in its web flow.
// Format rules: IdDetailsForm.
const SMILE_ID_NG_ID_PREFERENCE = ["NIN_V2", "BVN", "NIN_SLIP", "V_NIN"];

// In Smile ID's sandbox any number in the right format works; the result is
// decided by the test identity, not the number.
const SANDBOX_TEST_NUMBERS: Record<string, string> = {
  NIN_V2: "00000000000",
  NIN_SLIP: "00000000000",
  BVN: "00000000000",
  V_NIN: "0000000000000000",
};

type SmileSession = NonNullable<Awaited<ReturnType<typeof kycApi.startSmileIDSession>>["data"]>;

function enabledIdTypes(session: SmileSession): string[] {
  const enabled = new Set(session.idTypes ?? []);
  return SMILE_ID_NG_ID_PREFERENCE.filter((t) => enabled.has(t));
}

interface SmileIdentityResult {
  status: "success" | "failure" | "cancelled";
  // success: the submission response; job_id is Smile ID's own job id.
  value?: { job_id?: string; user_id?: string; status?: string; message?: string };
  error?: { error_code?: string; message?: string; retryable?: boolean };
}

declare global {
  interface Window {
    SmileIdentity?: (options: {
      token: string;
      product: "biometric_kyc";
      environment: "sandbox" | "production";
      callback_url: string;
      partner_details: {
        partner_id: string;
        name: string;
        logo_url: string;
        policy_url: string;
        theme_color: string;
      };
      partner_params: Record<string, string>;
      id_selection?: Record<string, string[]>;
      id_info?: Record<string, Record<string, Record<string, string>>>;
      user_details?: { given_names: string; last_name: string; email?: string; phone_number?: string };
      onResult: (result: SmileIdentityResult) => void;
    }) => void;
  }
}

export interface VerifyIdentityPageProps {
  onCompleteKyc?: () => void;
  onNavigateHome?: () => void;
}

export default function VerifyIdentityPage({
  onCompleteKyc,
  onNavigateHome,
}: VerifyIdentityPageProps) {
  const router = useRouter();
  const [kycState, setKycState] = useState<KycFlowState>("active_form");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sdkReady, setSdkReady] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string | null>(null);
  const [pendingSession, setPendingSession] = useState<SmileSession | null>(null);
  // Set when Smile ID couldn't start, so the person can upload their ID for a
  // manual check instead; showManual opens that form.
  const [smileUnavailable, setSmileUnavailable] = useState(false);
  const [showManual, setShowManual] = useState(false);
  // "in_review" (a person is checking) or "awaiting_result" (Smile ID is).
  const [stage, setStage] = useState<string | null>(null);
  // Smile ID sandbox only: the test identities, and the one chosen.
  const [sandboxOutcomes, setSandboxOutcomes] = useState<SandboxOutcomeDTO[]>([]);
  const [sandboxOutcome, setSandboxOutcome] = useState("clear");
  const { user, refreshUser } = useAuth();
  // Last KYC status seen, so the account (and the menu badge) refreshes when it changes.
  const lastStatusRef = useRef<string | null>(null);
  const nameParts = (user?.name || "").trim().split(/\s+/).filter(Boolean);
  const defaultLastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : "";
  const defaultGivenNames = nameParts.length > 1 ? nameParts.slice(0, -1).join(" ") : nameParts[0] || "";
  const isPhoneHandoff = useIsPhoneHandoff();

  // Set when the user chooses to retry, so status polling doesn't flip the
  // screen back to "rejected" / "in review" before they start again.
  const retryingRef = useRef(false);
  const startRetry = () => {
    retryingRef.current = true;
    setErrorMessage(null);
    setKycState("active_form");
  };

  const refreshStatus = useCallback(async () => {
    const res = await kycApi.getStatus();
    if (!res.ok || !res.data) return;
    const st = (res.data.status || "").toLowerCase();
    setRejectionReason(res.data.rejectionReason || null);
    setSandboxOutcomes(res.data.sandboxOutcomes ?? []);
    setStage(res.data.stage ?? null);
    if (lastStatusRef.current !== null && lastStatusRef.current !== st) void refreshUser();
    lastStatusRef.current = st;
    if (st === "approved" || st === "verified") {
      setKycState("approved");
    } else if (res.data.stage === "not_started") {
      // New accounts are "pending" before they've submitted anything.
      setKycState("active_form");
    } else if (retryingRef.current) {
      // Keep the start screen until a new verification is submitted.
    } else if (st === "rejected") {
      setKycState("rejected_retry");
    } else if (
      st === "pending" ||
      st === "pending_review" ||
      st === "manual_review_required"
    ) {
      setKycState("pending_review");
    }
  }, [refreshUser]);

  useEffect(() => {
    const first = window.setTimeout(() => void refreshStatus(), 0);
    const timer = window.setInterval(() => void refreshStatus(), 5000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [refreshStatus]);

  // Step 1: get a Smile ID session, then show our ID-details form.
  const handleStartVerification = async () => {
    setErrorMessage(null);
    if (!window.SmileIdentity) {
      setErrorMessage("Smile ID could not be loaded. Check your connection and try again.");
      setSmileUnavailable(true);
      return;
    }
    setIsSubmitting(true);
    try {
      const response = await kycApi.startSmileIDSession(
        sandboxOutcomes.length > 0 ? sandboxOutcome : undefined
      );
      if (!response.ok || !response.data) {
        // 409: already verified. Anything else means Smile ID can't be used now.
        if (response.status !== 409) setSmileUnavailable(true);
        throw new Error(response.error || "Unable to start Smile ID verification.");
      }
      if (enabledIdTypes(response.data).length === 0) {
        setSmileUnavailable(true);
        throw new Error(
          "ID verification isn't available right now: none of the ID types we accept (NIN, BVN, NIN slip, virtual NIN) is enabled on our Smile ID account. Please try again later."
        );
      }
      setPendingSession(response.data);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Unable to start Smile ID verification."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Step 2: open Smile ID with the details pre-filled, so it goes straight
  // to consent and the selfie.
  const launchSmileId = (session: SmileSession, details: IdDetails) => {
    if (!window.SmileIdentity) return;
    setIsSubmitting(true);
    const idFields: Record<string, string> = { id_number: details.idNumber };
    if (details.dob) idFields.dob = details.dob;
    window.SmileIdentity({
      token: session.token,
      product: "biometric_kyc",
      environment: session.environment,
      callback_url: session.callbackUrl,
      partner_details: {
        partner_id: session.partnerId,
        name: session.partnerName,
        logo_url: session.logoUrl,
        policy_url: session.policyUrl,
        theme_color: session.themeColor,
      },
      // Echoed on Smile ID's webhook; the backend matches results by these.
      partner_params: {
        job_id: session.sessionId,
        internal_reference: session.sessionId,
      },
      id_info: { NG: { [details.idType]: idFields } },
      ...(!session.userDetailsBound && details.givenNames && details.lastName
        ? {
            user_details: {
              given_names: details.givenNames,
              last_name: details.lastName,
              ...(user?.email ? { email: user.email } : {}),
              ...(user?.phone && /^\+[1-9]\d{6,14}$/.test(user.phone.replace(/\s/g, ""))
                ? { phone_number: user.phone.replace(/\s/g, "") }
                : {}),
            },
          }
        : {}),
      onResult: (result) => {
        setIsSubmitting(false);
        setPendingSession(null);
        if (result.status === "success") {
          // Only confirms Smile ID accepted the job; the verdict comes from
          // the webhook, which this page picks up by polling.
          retryingRef.current = false;
          setKycState("pending_review");
          setErrorMessage(null);
          void kycApi.markSmileIDSubmitted(session.sessionId, result.value?.job_id);
        } else if (result.status === "failure") {
          if (result.error?.error_code !== "CONSENT_DENIED") setSmileUnavailable(true);
          setErrorMessage(
            result.error?.error_code === "CONSENT_DENIED"
              ? "You declined consent, so verification can't continue."
              : result.error?.message || "Smile ID could not submit the verification."
          );
        }
      },
    });
  };

  const handleCompleteKyc = () => {
    if (onCompleteKyc) {
      onCompleteKyc();
      return;
    }
    router.push("/seller/post-gadget");
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Script
        src={SMILE_ID_SCRIPT_URL}
        strategy="afterInteractive"
        onReady={() => setSdkReady(true)}
        onError={() => {
          setErrorMessage("Smile ID could not be loaded. Check your connection and retry.");
          setSmileUnavailable(true);
        }}
      />
      <Navbar />

      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
          {/* Breadcrumb */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 mb-8 border-b border-ink-faint">
            <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em]">
              <Link
                href="/"
                onClick={onNavigateHome}
                className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Home</span>
              </Link>
              <span aria-hidden="true" className="text-ink/25">
                /
              </span>
              <span className="font-bold text-ink">
                SmileID Biometric KYC
              </span>
            </div>

          </div>

          {/* =================================================================
              STATE 1: ACTIVE FORM (Document Upload + Camera Selfie)
              ================================================================= */}
          {kycState === "active_form" && (
            <div className="max-w-4xl mx-auto space-y-8">
              {/* Unboxed Editorial Header */}
              <div className="text-center space-y-3">
                <div className="flex items-center justify-center gap-2 text-xs font-mono uppercase tracking-[0.15em] text-trust-strong font-bold">
                  <ShieldCheck className="h-4 w-4 text-trust" />
                  <span>SmileID Biometric Protocol</span>
                </div>
                <h1 className="font-primary text-3xl sm:text-5xl font-bold tracking-[-0.04em] text-ink uppercase">
                  VERIFY IDENTITY TO LIST GADGETS
                  <span className="text-accent-orange">.</span>
                </h1>
                <p className="font-secondary text-sm sm:text-base text-ink/70 max-w-xl mx-auto leading-relaxed">
                  To protect buyers from stolen devices and fraudulent bank
                  reversals, all merchants complete mandatory NIMC/BVN and 3D
                  liveness verification.
                </p>
              </div>

              <div
                className={
                  isPhoneHandoff
                    ? "mx-auto max-w-xl"
                    : "mx-auto max-w-3xl grid gap-4 sm:grid-cols-2 items-stretch"
                }
              >
              <div className="border border-ink-faint bg-surface p-6 sm:p-8 text-center space-y-5 rounded-card h-full flex flex-col">
                {showManual ? (
                  <ManualIdUploadForm
                    onCancel={() => setShowManual(false)}
                    onSubmitted={() => {
                      retryingRef.current = false;
                      setShowManual(false);
                      setErrorMessage(null);
                      setStage("in_review");
                      setKycState("pending_review");
                      void refreshStatus();
                    }}
                  />
                ) : pendingSession ? (
                  <IdDetailsForm
                    idTypes={enabledIdTypes(pendingSession)}
                    askNames={!pendingSession.userDetailsBound}
                    defaultGivenNames={defaultGivenNames}
                    defaultLastName={defaultLastName}
                    sandboxHint={
                      pendingSession.environment === "sandbox"
                        ? (idType) => SANDBOX_TEST_NUMBERS[idType]
                        : undefined
                    }
                    submitting={isSubmitting}
                    onCancel={() => setPendingSession(null)}
                    onSubmit={(details) => launchSmileId(pendingSession, details)}
                  />
                ) : (
                <>
                {!isPhoneHandoff && (
                  <h2 className="font-primary text-base font-bold text-ink">
                    Continue on this device
                  </h2>
                )}
                <p className="font-secondary text-sm text-ink/70 leading-relaxed">
                  Smile ID guides you through choosing your ID, a short selfie
                  with a liveness check, and entering your ID number. Scrowpoint
                  receives the result directly from Smile ID.
                </p>
                {sandboxOutcomes.length > 0 && (
                  <label className="block space-y-1 text-left rounded-card border border-dashed border-state-warning/60 bg-state-warning/10 p-3">
                    <span className="block font-mono text-caption font-bold uppercase tracking-wider text-state-warning-strong">
                      Smile ID sandbox: test identity
                    </span>
                    <select
                      className="w-full h-10 px-2 border border-ink/15 bg-surface rounded-ui text-sm text-ink"
                      value={sandboxOutcome}
                      onChange={(e) => setSandboxOutcome(e.target.value)}
                    >
                      {sandboxOutcomes.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label} ({o.name})
                        </option>
                      ))}
                    </select>
                    <span className="block text-xs text-ink/60">
                      The sandbox always returns this identity&apos;s result:{" "}
                      {sandboxOutcomes.find((o) => o.key === sandboxOutcome)?.result}. Any ID
                      number in the right format works. Not shown in production.
                    </span>
                  </label>
                )}
                {errorMessage && (
                  <p role="alert" className="text-sm text-red-700">
                    {errorMessage}
                  </p>
                )}
                <button
                  type="button"
                  disabled={isSubmitting || !sdkReady}
                  onClick={handleStartVerification}
                  className="btn-primary mt-auto self-center h-11 px-7 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-50 text-xs font-mono uppercase tracking-wider font-bold text-white transition-colors inline-flex items-center gap-2"
                >
                  {isSubmitting ? (
                    <span>Opening secure verification...</span>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4 text-trust" />
                      <span>{sdkReady ? "Start Smile ID Verification" : "Loading Smile ID..."}</span>
                    </>
                  )}
                </button>
                {smileUnavailable && (
                  <div className="border-t border-ink-faint pt-4 space-y-2">
                    <p className="text-sm text-ink/70">
                      Smile ID isn&apos;t working for you right now? Upload a photo of your ID and a
                      selfie, and our team will check them.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMessage(null);
                        setShowManual(true);
                      }}
                      className="h-10 px-5 rounded-full border border-ink/20 text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors"
                    >
                      Upload my ID instead
                    </button>
                  </div>
                )}
                </>
                )}
              </div>
              {!isPhoneHandoff && <ContinueOnPhonePanel />}
              </div>
            </div>
          )}

          {/* =================================================================
              STATE 2: PENDING REVIEW
              ================================================================= */}
          {kycState === "pending_review" && (
            <div className="max-w-xl mx-auto border border-ink-faint bg-surface p-8 text-center space-y-6 rounded-card">
              <div className="mx-auto flex h-14 w-14 items-center justify-center bg-state-warning/20 border border-state-warning/50 text-state-warning-strong">
                <Clock className="h-7 w-7 text-state-warning-strong animate-spin" />
              </div>

              <div className="space-y-2">
                <span className="inline-flex items-center rounded-full bg-state-warning/20 px-3 py-0.5 font-mono text-caption font-bold uppercase tracking-widest text-state-warning-strong">
                  Verification Pending
                </span>
                {stage === "in_review" ? (
                  <>
                    <h2 className="font-primary text-2xl font-bold tracking-[-0.03em] text-ink uppercase">
                      Identity In Review With Our Team
                      <span className="text-accent-orange">.</span>
                    </h2>
                    <p className="font-secondary text-xs sm:text-sm text-ink/70 leading-relaxed">
                      A member of our team is checking your ID, usually within
                      24 to 48 hours. We&apos;ll email you the result, and this page
                      updates by itself.
                    </p>
                  </>
                ) : (
                  <>
                    <h2 className="font-primary text-2xl font-bold tracking-[-0.03em] text-ink uppercase">
                      Identity In Review with SmileID
                      <span className="text-accent-orange">.</span>
                    </h2>
                    <p className="font-secondary text-xs sm:text-sm text-ink/70 leading-relaxed">
                      Your selfie and ID number are with Smile ID. Results usually
                      arrive within a few minutes, and this page updates by itself.
                    </p>
                  </>
                )}
              </div>

              {/* Locked State Notice */}
              <div className="border border-ink-faint bg-surface-muted p-4 text-left flex items-start gap-3 rounded-card">
                <Lock className="h-5 w-5 text-ink shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <span className="font-primary text-xs font-bold text-ink block">
                    Marketplace Listing Locked
                  </span>
                  <span className="font-secondary text-xs text-ink/70 leading-relaxed block">
                    You cannot publish gadget listings or withdraw escrow
                    balances until your identity is verified.
                  </span>
                </div>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={startRetry}
                  className="flex-1 h-11 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors rounded-ui"
                >
                  Edit Submission
                </button>

                <button
                  type="button"
                  onClick={() => void refreshStatus()}
                  className="btn-primary flex-1 h-11 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors"
                >
                  Check Status Refresh
                </button>
              </div>
            </div>
          )}

          {/* =================================================================
              STATE 3: REJECTED / RETRY (Uses --destructive #f56565 / #c53030)
              ================================================================= */}
          {kycState === "rejected_retry" && (
            <div className="max-w-xl mx-auto border-2 border-state-error bg-surface p-8 space-y-6 rounded-card">
              <div className="flex items-center gap-3 pb-4 border-b border-ink-faint">
                <div className="flex h-12 w-12 items-center justify-center bg-state-error/15 text-state-error-strong">
                  <ShieldAlert className="h-6 w-6" />
                </div>
                <div>
                  <span className="font-mono text-xs font-bold uppercase tracking-wider text-state-error-strong">
                    Verification Failed
                  </span>
                  <h2 className="font-primary text-xl font-bold tracking-[-0.03em] text-ink">
                    Biometric Check Rejected
                  </h2>
                </div>
              </div>

              {/* Reason reported by Smile ID */}
              <div className="border border-state-error/40 bg-state-error/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-state-error-strong">
                  <AlertCircle className="h-4 w-4" />
                  <span>Reason from Smile ID</span>
                </div>
                <p className="text-sm font-secondary text-ink/85 leading-relaxed">
                  {rejectionReason || "Smile ID could not verify your identity."}
                </p>
              </div>

              <p className="font-secondary text-xs sm:text-sm text-ink/70 leading-relaxed">
                Try again in even, bright light facing a window or lamp, hold
                still, and keep your whole face inside the oval. A phone camera
                usually works best.
              </p>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={startRetry}
                  className="w-full h-12 rounded-full bg-state-error-strong hover:bg-state-error-dark text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Retry Biometric Verification</span>
                </button>
              </div>
            </div>
          )}

          {/* =================================================================
              STATE 4: APPROVED / VERIFIED
              ================================================================= */}
          {kycState === "approved" && (
            <div className="max-w-xl mx-auto border border-ink/15 bg-surface p-8 text-center space-y-6 rounded-card">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-trust-strong/10 border border-trust-strong/30 text-trust-strong">
                <ShieldCheck className="h-7 w-7 text-trust-strong" />
              </div>

              <div className="space-y-2">
                <span className="inline-flex items-center rounded-full bg-trust-strong/10 px-3 py-0.5 font-mono text-caption font-bold uppercase tracking-widest text-trust-strong">
                  Government ID Verified
                </span>
                <h2 className="font-primary text-2xl font-bold tracking-[-0.03em] text-ink uppercase">
                  Verified Merchant Status Active
                  <span className="text-accent-orange">.</span>
                </h2>
                <p className="font-secondary text-xs sm:text-sm text-ink/70 leading-relaxed">
                  Smile ID verified your ID number with the issuing authority
                  and matched it to your selfie. You can now post gadget
                  listings with the Verified Merchant Badge.
                </p>
              </div>

              <div className="border border-ink-faint bg-surface-muted p-4 text-left font-mono text-xs space-y-2 rounded-card">
                <div className="flex justify-between">
                  <span className="text-ink/65">
                    Verification Method:
                  </span>
                  <span className="font-bold text-ink">
                    Smile ID Biometric KYC
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink/65">
                    Trust Badge Granted:
                  </span>
                  <span className="font-bold text-trust-strong">
                    Government ID Verified
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink/65">Buyers get 48 hours to check:</span>
                  <span className="font-bold text-ink">
                    Active on All Sales
                  </span>
                </div>
              </div>

              {isPhoneHandoff ? (
                <p className="font-secondary text-sm text-ink/80">
                  <Smartphone className="inline h-4 w-4 mr-1" />
                  All done on your phone. You can go back to your computer.
                </p>
              ) : (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleCompleteKyc}
                  className="btn-primary w-full h-12 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2"
                >
                  <span>Go to Merchant Desk &amp; Post Gadget</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Strategy 2: Minimalist Auth & Onboarding Footer */}
      <MinimalistAuthFooter />
    </div>
  );
}
