"use client";

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Script from "next/script";
import { useRouter } from "next/navigation";
import { kycApi, type KYCStatusDTO } from "@/lib/api";
import { afterVerifyPath, safeNextPath } from "@/lib/safeNext";
import { isStaffRole } from "@/components/auth/authFlow";
import { useAuth } from "@/components/providers/AuthContext";
import { IdDetailsForm, type IdDetails } from "@/components/kyc/IdDetailsForm";
import { ManualIdUploadForm } from "@/components/kyc/ManualIdUploadForm";
import { VerifyLoading } from "@/components/kyc/VerifyLoading";
import { VerifyStart } from "@/components/kyc/VerifyStart";
import { VerifyWaiting } from "@/components/kyc/VerifyWaiting";
import { VerifyFailed } from "@/components/kyc/VerifyFailed";
import { VerifyVerified, type VerifiedNext } from "@/components/kyc/VerifyVerified";
import { VERIFY_COPY } from "@/components/kyc/verifyContent";

/**
 * /verify-identity (R4): the ID check, in the sign-in frame
 * (app/(onboarding)/layout.tsx). This file holds the state; the screens are
 * in components/kyc/ and every word is in components/kyc/verifyContent.ts.
 *
 * The screen follows GET /api/kyc/status, polled every 5 s until there's a
 * result: status is pending | approved | rejected | manual_review_required,
 * stage is not_started | awaiting_result | in_review | approved | rejected.
 */

// Smile ID Web SDK v12 (current; uses the v3 API and v3 tokens).
const SMILE_ID_SCRIPT_URL = "https://cdn.usesmileid.com/inline/v12/js/script.min.js";

// Nigerian ID types we can offer, in preference order. The form shows only
// those Smile ID has enabled for Biometric KYC on our account (the backend
// reads them from Smile ID per session), so enabling NIN_V2 / BVN in Smile ID
// makes them appear with no code change. BVN_MFA isn't supported in its web
// flow. Format rules: IdDetailsForm.
const SMILE_ID_NG_ID_PREFERENCE = ["NIN_V2", "BVN", "NIN_SLIP", "V_NIN"];

// In Smile ID's sandbox any number in the right format works; the result is
// decided by the test identity, not the number.
const SANDBOX_TEST_NUMBERS: Record<string, string> = {
  NIN_V2: "00000000000",
  NIN_SLIP: "00000000000",
  BVN: "00000000000",
  V_NIN: "0000000000000000",
};

const POLL_MS = 5000;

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

type Screen = "loading" | "start" | "waiting" | "failed" | "verified";

/**
 * normal: show what the backend says.
 * retrying: "Try again" after a rejection; keep the start screen while the
 *   backend still reports the old rejection.
 *   Ends as soon as the backend reports anything newer.
 * submitted: only while a just-sent check is being recorded (the request to
 *   the API and the status read after it); show "checking" meanwhile. Back to
 *   normal straight after, so the backend's answer is what shows from then on.
 */
type Mode = "normal" | "retrying" | "submitted";

function screenFor(status: KYCStatusDTO | null, mode: Mode): Screen {
  if (!status) return "loading";
  const st = (status.status || "").toLowerCase();
  const stage = status.stage ?? "";
  if (st === "approved") return "verified";
  const before = st === "rejected" || stage === "not_started";
  if (before && mode === "submitted") return "waiting";
  if (before && mode === "retrying") return "start";
  // New accounts are "pending" before they've sent anything.
  if (stage === "not_started") return "start";
  if (st === "rejected") return "failed";
  if (st === "pending" || st === "manual_review_required") return "waiting";
  return "start";
}

// Read once from the address bar on the client; the server render sees none.
const subscribeToNothing = () => () => {};
function useSearchParam(name: string): string | null {
  return useSyncExternalStore(
    subscribeToNothing,
    () => new URLSearchParams(window.location.search).get(name),
    () => null,
  );
}

export default function VerifyIdentityPage() {
  const router = useRouter();
  const { user, refreshUser } = useAuth();
  // Opened through the "Use your phone" QR code: no phone panel, no redirect.
  const isPhoneHandoff = useSearchParam("device") === "phone";
  const rawNext = useSearchParam("next");

  const [status, setStatus] = useState<KYCStatusDTO | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [mode, setMode] = useState<Mode>("normal");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sdkReady, setSdkReady] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingSession, setPendingSession] = useState<SmileSession | null>(null);
  // Set when Smile ID couldn't start or stopped, so the person can upload
  // their ID for a check by our team instead; showManual opens that form.
  const [smileUnavailable, setSmileUnavailable] = useState(false);
  const [showManual, setShowManual] = useState(false);
  // Smile ID is up but none of the ID types we accept is switched on for our
  // account, so retrying can't work: say so and send people to the upload.
  const [autoCheckOff, setAutoCheckOff] = useState(false);
  // Smile ID sandbox only: the test identity chosen.
  const [sandboxOutcome, setSandboxOutcome] = useState("clear");

  const screen = screenFor(status, mode);
  const sandboxOutcomes = status?.sandboxOutcomes ?? [];

  const nameParts = (user?.name || "").trim().split(/\s+/).filter(Boolean);
  const defaultLastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : "";
  const defaultGivenNames = nameParts.length > 1 ? nameParts.slice(0, -1).join(" ") : nameParts[0] || "";

  // Null until the account has loaded; the verified screen waits for it.
  const role = user?.role ?? null;
  const nextPath = safeNextPath(rawNext, { isStaff: user ? isStaffRole(user.role) : false });
  const nextKind: VerifiedNext = nextPath ? "next" : role === "seller" ? "seller" : "other";

  // Last status seen, so the account (and the menu badge) refreshes when it changes.
  const lastStatusRef = useRef<string | null>(null);
  const refreshUserRef = useRef(refreshUser);
  useEffect(() => {
    refreshUserRef.current = refreshUser;
  }, [refreshUser]);
  // Replies that arrive after the page has gone are dropped.
  const aliveRef = useRef(true);

  const refreshStatus = useCallback(async () => {
    const res = await kycApi.getStatus();
    if (!aliveRef.current) return;
    if (!res.ok || !res.data) {
      setLoadFailed(true);
      return;
    }
    const data = res.data;
    const st = (data.status || "").toLowerCase();
    if (lastStatusRef.current !== null && lastStatusRef.current !== st) void refreshUserRef.current();
    lastStatusRef.current = st;
    setLoadFailed(false);
    setStatus(data);
    // Anything newer than the old rejection or the empty start ends a retry or a just-sent check.
    if (st === "approved" || (st !== "rejected" && data.stage !== "not_started")) setMode("normal");
  }, []);

  // First reply, then every 5 s until there's a result (approved, or a
  // rejection the person hasn't chosen to retry). Stops on unmount.
  const keepPolling = screen !== "verified" && screen !== "failed";
  useEffect(() => {
    aliveRef.current = true;
    const first = window.setTimeout(() => void refreshStatus(), 0);
    return () => {
      aliveRef.current = false;
      window.clearTimeout(first);
    };
  }, [refreshStatus]);
  useEffect(() => {
    if (!keepPolling) return;
    const timer = window.setInterval(() => void refreshStatus(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [keepPolling, refreshStatus]);

  // After the person's own action (Try again, Back, opening a form), focus
  // the new heading so keyboard and screen reader users start at the top.
  // Changes that come from polling are announced by the live region instead.
  const step = showManual ? "manual" : pendingSession ? "details" : "intro";
  const viewKey = `${screen}:${step}`;
  const focusNextView = useRef(false);
  useEffect(() => {
    if (!focusNextView.current) return;
    focusNextView.current = false;
    document.querySelector<HTMLElement>("[data-auth-heading]")?.focus();
  }, [viewKey]);
  const byUser = () => {
    focusNextView.current = true;
  };

  // A check was just sent: show "checking" while it's recorded, read the
  // status once it is, then show whatever the backend says (normal mode).
  const settleAfterSubmit = async (record?: () => Promise<unknown>) => {
    setMode("submitted");
    try {
      await record?.();
    } catch {
      // The status read below decides what shows.
    }
    if (!aliveRef.current) return;
    await refreshStatus();
    if (aliveRef.current) setMode("normal");
  };

  const startRetry = () => {
    byUser();
    setErrorMessage(null);
    setPendingSession(null);
    setShowManual(false);
    setMode("retrying");
  };

  // Step 1: get a Smile ID session, then show our ID-details form.
  const handleStartVerification = async () => {
    setErrorMessage(null);
    if (!window.SmileIdentity) {
      setErrorMessage(VERIFY_COPY.errors.notLoaded);
      setSmileUnavailable(true);
      return;
    }
    setIsSubmitting(true);
    try {
      const response = await kycApi.startSmileIDSession(sandboxOutcomes.length > 0 ? sandboxOutcome : undefined);
      if (!response.ok || !response.data) {
        // 409: already verified; the status reply moves the page on.
        if (response.status === 409) {
          void refreshStatus();
          return;
        }
        setSmileUnavailable(true);
        setErrorMessage(VERIFY_COPY.errors.cantStart);
        return;
      }
      if (enabledIdTypes(response.data).length === 0) {
        // None of the ID types we accept is switched on in Smile ID. Trying
        // again won't change that, so open the upload form straight away.
        byUser();
        setSmileUnavailable(true);
        setAutoCheckOff(true);
        setShowManual(true);
        return;
      }
      byUser();
      setPendingSession(response.data);
    } catch {
      setSmileUnavailable(true);
      setErrorMessage(VERIFY_COPY.errors.cantStart);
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
          setErrorMessage(null);
          void settleAfterSubmit(() => kycApi.markSmileIDSubmitted(session.sessionId, result.value?.job_id));
        } else if (result.status === "failure") {
          const declined = result.error?.error_code === "CONSENT_DENIED";
          if (!declined) setSmileUnavailable(true);
          setErrorMessage(declined ? VERIFY_COPY.errors.declined : VERIFY_COPY.errors.stopped);
        }
      },
    });
  };

  const handleContinue = () => {
    if (isPhoneHandoff) return;
    if (!role) return;
    router.push(afterVerifyPath(role, nextPath));
  };

  const stepNode = showManual ? (
    <ManualIdUploadForm
      onCancel={() => {
        byUser();
        setShowManual(false);
      }}
      onSubmitted={() => {
        setShowManual(false);
        setErrorMessage(null);
        void settleAfterSubmit();
      }}
    />
  ) : pendingSession ? (
    <IdDetailsForm
      idTypes={enabledIdTypes(pendingSession)}
      askNames={!pendingSession.userDetailsBound}
      defaultGivenNames={defaultGivenNames}
      defaultLastName={defaultLastName}
      sandboxHint={pendingSession.environment === "sandbox" ? (idType) => SANDBOX_TEST_NUMBERS[idType] : undefined}
      submitting={isSubmitting}
      onCancel={() => {
        byUser();
        setPendingSession(null);
      }}
      onSubmit={(details) => launchSmileId(pendingSession, details)}
    />
  ) : null;

  const inReview = (status?.stage ?? "") === "in_review" || (status?.status ?? "").toLowerCase() === "manual_review_required";

  return (
    <>
      <Script
        src={SMILE_ID_SCRIPT_URL}
        strategy="afterInteractive"
        onReady={() => setSdkReady(true)}
        onError={() => {
          setErrorMessage(VERIFY_COPY.errors.notLoaded);
          setSmileUnavailable(true);
        }}
      />

      {/* The one polite live region: says what changed when the screen does. */}
      <p role="status" aria-live="polite" className="sr-only">
        {screen === "loading" ? "" : VERIFY_COPY.announce[screen]}
      </p>

      {screen === "loading" && <VerifyLoading unreachable={loadFailed} onRetry={() => void refreshStatus()} />}

      {screen === "start" && (
        <VerifyStart
          isPhoneHandoff={isPhoneHandoff}
          sdkReady={sdkReady}
          submitting={isSubmitting}
          error={errorMessage}
          canUpload={smileUnavailable}
          notice={autoCheckOff ? VERIFY_COPY.errors.autoCheckOff : null}
          step={stepNode}
          testOutcomes={sandboxOutcomes}
          testOutcome={sandboxOutcome}
          onTestOutcome={setSandboxOutcome}
          onStart={() => void handleStartVerification()}
          onUpload={() => {
            byUser();
            setErrorMessage(null);
            setShowManual(true);
          }}
        />
      )}

      {screen === "waiting" && <VerifyWaiting inReview={inReview} />}

      {screen === "failed" && <VerifyFailed onRetry={startRetry} />}

      {screen === "verified" && (
        <VerifyVerified
          isPhoneHandoff={isPhoneHandoff}
          ready={role !== null}
          next={nextKind}
          onContinue={handleContinue}
        />
      )}
    </>
  );
}
