"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, CheckCircle2, Eye, EyeOff, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { normalizeRole, useAuth, type UserRole } from "@/components/providers/AuthContext";
import { MfaRequiredError } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";
import { GoogleSignInButton } from "@/components/auth/GoogleSignInButton";
import { FacebookSignInButton } from "@/components/auth/FacebookSignInButton";
import { lastSignInMethod, rememberSignInMethod, type SignInMethod } from "@/lib/lastSignIn";
import { MfaCodeStep } from "@/components/auth/MfaCodeStep";
import { pendingFriendCode, pendingInviteCode, saveFriendCode } from "@/components/referrals/ReferralCapture";
import { markAuthSession } from "@/lib/api";
import { friendlyApiError } from "@/lib/apiErrors";
import { isWaitlistMode } from "@/lib/launch-mode";

/**
 * Sign in and sign up.
 *
 * Sign in: email and password (`POST /api/auth/login`), Google or Facebook,
 * and the authenticator code for two-factor accounts.
 * Sign up: details (`POST /api/auth/register`), then the 6-digit email code,
 * then the ID check. Before launch, sign-up needs a founding invite; the code
 * from the invite link is sent along and the API checks it.
 */

export interface AuthFormProps {
  mode: "login" | "register";
  onSubmitSuccess?: (email: string) => void;
  onForgotPasswordClick?: (email?: string) => void;
  className?: string;
}

type RegistrationStage = "credentials" | "verify_email_otp" | "onboarding_ready";

const inputClass =
  "w-full h-11 px-3 border border-ink/15 bg-surface text-sm font-secondary text-ink outline-none focus:border-ink focus:ring-1 focus:ring-ink rounded-ui placeholder:text-ink/35";

/** Marks the way this browser signed in last time. */
function LastUsedBadge({ id }: { id: string }) {
  return (
    <div className="mb-1.5 flex justify-end">
      <span
        id={id}
        className="rounded-full border border-trust-strong/40 bg-surface px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-trust-strong"
      >
        Last used
      </span>
    </div>
  );
}

function FacebookLogoSvg() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#1877F2"
        d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073Z"
      />
    </svg>
  );
}

function ErrorNote({ message, inviteRequired }: { message: string; inviteRequired: boolean }) {
  return (
    <div role="alert" className="border border-state-error/40 bg-state-error/10 p-3 flex items-start gap-2.5 text-xs text-state-error-strong rounded-ui">
      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
      <span>
        {message}
        {inviteRequired && (
          <>
            {" "}
            <Link href="/waitlist" className="font-semibold underline underline-offset-2">
              Join the waitlist
            </Link>
          </>
        )}
      </span>
    </div>
  );
}

export function AuthForm({ mode, onSubmitSuccess, onForgotPasswordClick, className }: AuthFormProps) {
  const router = useRouter();
  const isRegister = mode === "register";
  const [regStage, setRegStage] = useState<RegistrationStage>("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<UserRole>("buyer");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isOauthSubmitting, setIsOauthSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [inviteRequired, setInviteRequired] = useState(false);
  // Set when sign-in needs the authenticator code (two-factor accounts).
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [inviteCode, setInviteCode] = useState<string | undefined>(undefined);
  const [friendCode, setFriendCode] = useState("");
  const [friendCodeOpen, setFriendCodeOpen] = useState(false);
  const [socialAvailable, setSocialAvailable] = useState({ google: false, facebook: false });
  // How this browser last signed in, for the "Last used" badge (sign-in only).
  const [lastUsed, setLastUsed] = useState<SignInMethod | null>(null);
  // The method waiting on the two-step code, remembered once that succeeds.
  const pendingMethod = useRef<SignInMethod>("email");

  // Email code step.
  const [otpDigits, setOtpDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [otpStatusBanner, setOtpStatusBanner] = useState<string | null>(null);
  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const waitlistMode = isWaitlistMode();
  const { googleLogin, facebookLogin, verifyEmailToken, resendVerificationEmail, setUser, user } = useAuth();

  // Read after mount so server and client render the same.
  useEffect(() => {
    if (isRegister) return;
    const timer = window.setTimeout(() => setLastUsed(lastSignInMethod()), 0);
    return () => window.clearTimeout(timer);
  }, [isRegister]);

  // Read the link after mount so server and client render the same.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const fromLink = new URLSearchParams(window.location.search).get("email");
      if (fromLink) setEmail((current) => current || fromLink.slice(0, 254));
      setInviteCode(pendingInviteCode());
      const ref = new URLSearchParams(window.location.search).get("ref")?.trim() || pendingFriendCode();
      if (ref) setFriendCode(ref.toUpperCase());
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0)), 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const showError = (message: string) => {
    const needsInvite = /invite-only/i.test(message);
    setInviteRequired(needsInvite);
    setErrorMessage(message);
  };
  const clearError = () => {
    setErrorMessage(null);
    setInviteRequired(false);
  };

  const showCodeSentBanner = (previewCode: string | undefined | null, to: string) => {
    if (previewCode && /^\d{6}$/.test(previewCode)) {
      setOtpDigits(previewCode.split(""));
      setOtpStatusBanner(`Development preview code: ${previewCode}. Set up email sending to send it for real.`);
    } else {
      setOtpStatusBanner(`We sent a 6-digit code to ${to}.`);
    }
  };

  /** Signed in, but the email was never confirmed: send a code and ask for it. */
  const continueAtEmailCodeStep = async (authenticatedEmail: string) => {
    try {
      const previewCode = await resendVerificationEmail();
      setResendCooldown(60);
      showCodeSentBanner(previewCode, authenticatedEmail);
    } catch {
      setOtpStatusBanner(`Confirm your email to finish signing in. Tap "Resend code" to get a code at ${authenticatedEmail}.`);
    }
    setRegStage("verify_email_otp");
  };

  const continueAfterLogin = (authenticatedEmail: string, authenticatedRole: UserRole) => {
    if (onSubmitSuccess) {
      onSubmitSuccess(authenticatedEmail);
      return;
    }
    const defaultPath =
      authenticatedRole === "admin"
        ? "/admin"
        : authenticatedRole === "mediator" || authenticatedRole === "senior_mediator"
          ? "/admin/disputes"
          : authenticatedRole === "support"
          ? "/admin/support"
          : authenticatedRole === "seller"
            ? "/seller/dashboard"
            : "/marketplace";
    const requestedPath = new URLSearchParams(window.location.search).get("redirect");
    const safeRequestedPath = requestedPath?.startsWith("/") && !requestedPath.startsWith("//") ? requestedPath : null;
    const isAdminPath = Boolean(
      safeRequestedPath && /^\/(dashboard|admin|disputes)(\/|$)/.test(safeRequestedPath)
    );
    const roleMatchesPath =
      authenticatedRole === "admin" ||
      authenticatedRole === "mediator" ||
      authenticatedRole === "senior_mediator" ||
      authenticatedRole === "support" ||
      !isAdminPath;
    router.push(roleMatchesPath && safeRequestedPath ? safeRequestedPath : defaultPath);
  };

  // Password checks shown while signing up.
  const passwordChecks = [
    { ok: password.length >= 8, label: "8+ characters" },
    { ok: /[A-Z]/.test(password) && /[a-z]/.test(password), label: "Upper and lower case" },
    { ok: /\d/.test(password), label: "A number" },
    { ok: /[^A-Za-z0-9]/.test(password), label: "A symbol" },
  ];

  const handleOtpChange = (index: number, value: string) => {
    const digit = value.replace(/\D/g, "").slice(-1);
    const next = [...otpDigits];
    next[index] = digit;
    setOtpDigits(next);
    if (digit && index < 5) otpInputRefs.current[index + 1]?.focus();
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !otpDigits[index] && index > 0) otpInputRefs.current[index - 1]?.focus();
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;
    const next = ["", "", "", "", "", ""];
    for (let i = 0; i < pasted.length; i++) next[i] = pasted[i];
    setOtpDigits(next);
    otpInputRefs.current[Math.min(pasted.length, 5)]?.focus();
  };

  /** Google or Facebook returned a token; the API verifies it and opens a session. */
  const handleVerifiedSocialSignIn = async (
    providerName: "Google" | "Facebook",
    signIn: (token: string, termsAccepted: boolean, inviteCode?: string) => Promise<{ email: string; name: string; role: UserRole }>,
    token: string
  ) => {
    clearError();
    setIsOauthSubmitting(true);
    const method: SignInMethod = providerName === "Google" ? "google" : "facebook";
    pendingMethod.current = method;
    try {
      // Signing up with a provider accepts the terms shown under the buttons.
      if (isRegister) saveFriendCode(friendCode);
      const authenticatedUser = await signIn(token, isRegister, isRegister ? inviteCode : undefined);
      rememberSignInMethod(method);
      setEmail(authenticatedUser.email);
      setFullName(authenticatedUser.name);
      if (isRegister) setRegStage("onboarding_ready");
      else continueAfterLogin(authenticatedUser.email, authenticatedUser.role);
    } catch (err) {
      if (err instanceof MfaRequiredError) {
        setMfaToken(err.mfaToken);
        return;
      }
      const message = err instanceof Error ? err.message : "";
      showError(
        message.includes("terms of service")
          ? `There's no Scrowpoint account for this ${providerName} account yet. Create an account first.`
          : message
          ? friendlyApiError(message)
          : `${providerName} sign-in didn't work. Please try again.`
      );
    } finally {
      setIsOauthSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRegister) saveFriendCode(friendCode);
    clearError();

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      showError("Enter your email and password.");
      return;
    }
    if (isRegister && !fullName.trim()) {
      showError("Enter your full name as it appears on your ID.");
      return;
    }
    if (password.length < 8) {
      showError("Your password needs at least 8 characters.");
      return;
    }

    setIsLoading(true);
    const cleanName = fullName.trim();
    const requestBody = isRegister
      ? {
          email: cleanEmail,
          password,
          name: cleanName,
          fullName: cleanName,
          phone: phone.trim() || undefined,
          role,
          termsAccepted: true,
          inviteCode,
        }
      : { email: cleanEmail, password };

    let response: Response;
    try {
      response = await fetch(isRegister ? "/api/auth/register" : "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(requestBody),
      });
    } catch {
      showError(friendlyApiError(undefined, 0));
      setIsLoading(false);
      return;
    }

    let payload: {
      data?: {
        user?: Record<string, unknown>;
        token?: string;
        verificationCodePreview?: string;
        mfaRequired?: boolean;
        mfaToken?: string;
      };
      error?: string;
      message?: string;
    };
    try {
      payload = await response.json();
    } catch {
      showError(friendlyApiError(undefined, response.status >= 500 ? response.status : undefined));
      setIsLoading(false);
      return;
    }
    if (!response.ok) {
      showError(friendlyApiError(payload.error || payload.message, response.status));
      setIsLoading(false);
      return;
    }

    // Two-factor sign-in: no session yet, ask for the authenticator code.
    if (payload.data?.mfaRequired && payload.data.mfaToken) {
      pendingMethod.current = "email";
      setMfaToken(payload.data.mfaToken);
      setIsLoading(false);
      return;
    }

    const backendUser = payload.data?.user;
    if (!backendUser || typeof backendUser.id !== "string") {
      showError("Something went wrong on our side. Please try again.");
      setIsLoading(false);
      return;
    }

    rememberSignInMethod("email");
    const backendRole: UserRole = normalizeRole(backendUser.role);
    const authenticatedEmail = typeof backendUser.email === "string" ? backendUser.email : cleanEmail;
    if (payload.data?.token) {
      // The API set the httpOnly session cookie; keep only the signed-in flag.
      markAuthSession();
    }
    setUser({
      id: backendUser.id,
      email: authenticatedEmail,
      name: typeof backendUser.name === "string" ? backendUser.name : cleanName,
      role: backendRole,
      phone: typeof backendUser.phone === "string" ? backendUser.phone : undefined,
      location: typeof backendUser.location === "string" ? backendUser.location : undefined,
      kycStatus:
        backendUser.kycStatus === "approved" ||
        backendUser.kycStatus === "rejected" ||
        backendUser.kycStatus === "manual_review_required"
          ? backendUser.kycStatus
          : "pending",
      emailVerifiedAt: typeof backendUser.emailVerifiedAt === "string" ? backendUser.emailVerifiedAt : null,
    });
    setIsLoading(false);

    if (!isRegister && typeof backendUser.emailVerifiedAt !== "string") {
      await continueAtEmailCodeStep(authenticatedEmail);
      return;
    }
    if (isRegister) {
      setResendCooldown(60);
      showCodeSentBanner(payload.data?.verificationCodePreview, cleanEmail);
      setRegStage("verify_email_otp");
    } else {
      continueAfterLogin(authenticatedEmail, backendRole);
    }
  };

  const handleVerifyEmailOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    const code = otpDigits.join("");
    if (code.length < 6) {
      showError("Enter all 6 digits of the code we emailed you.");
      return;
    }
    setIsLoading(true);
    try {
      await verifyEmailToken(code);
      if (!isRegister && user) {
        continueAfterLogin(user.email, user.role);
        return;
      }
      setRegStage("onboarding_ready");
    } catch (error) {
      showError(error instanceof Error ? friendlyApiError(error.message) : "That code didn't work.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendEmailOtp = async () => {
    if (resendCooldown > 0) return;
    clearError();
    try {
      const previewCode = await resendVerificationEmail();
      setResendCooldown(60);
      showCodeSentBanner(previewCode, email.trim());
    } catch (error) {
      showError(error instanceof Error ? friendlyApiError(error.message) : "We couldn't send a new code.");
    }
  };

  if (mfaToken) {
    return (
      <MfaCodeStep
        mfaToken={mfaToken}
        className={className}
        onCancel={() => setMfaToken(null)}
        onSignedIn={(signedIn) => {
          setMfaToken(null);
          rememberSignInMethod(pendingMethod.current);
          if (!signedIn.emailVerifiedAt) {
            void continueAtEmailCodeStep(signedIn.email);
            return;
          }
          continueAfterLogin(signedIn.email, signedIn.role);
        }}
      />
    );
  }

  const stepIndex = regStage === "credentials" ? 0 : regStage === "verify_email_otp" ? 1 : 2;
  const anySocial = socialAvailable.google || socialAvailable.facebook;
  const busy = isLoading || isOauthSubmitting;

  return (
    <div className={cn("border border-ink-faint bg-surface p-6 sm:p-8 w-full max-w-md mx-auto rounded-card", className)}>
      {isRegister && (
        <ol aria-label="Sign-up steps" className="mb-7 grid grid-cols-3 gap-2">
          {["Your details", "Confirm email", "ID check"].map((label, i) => (
            <li key={label} className="space-y-1.5" aria-current={i === stepIndex ? "step" : undefined}>
              <div className={cn("h-1 rounded-full transition-colors", i <= stepIndex ? "bg-ink" : "bg-ink/10")} />
              <span className={cn("block font-mono text-caption", i === stepIndex ? "text-ink" : "text-ink/45")}>{label}</span>
            </li>
          ))}
        </ol>
      )}

      {/* Email code */}
      {regStage === "verify_email_otp" && (
        <div className="space-y-5">
          <div className="space-y-1.5">
            <h1 className="font-primary text-2xl font-bold tracking-[-0.04em] text-ink">Check your email</h1>
            <p className="text-sm text-ink/65">
              Enter the 6-digit code we sent to <span className="font-semibold text-ink">{email}</span>.
            </p>
          </div>

          {otpStatusBanner && (
            <div className="border border-trust-strong/30 bg-trust/10 p-3 flex items-center gap-2 text-xs text-trust-strong rounded-ui">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{otpStatusBanner}</span>
            </div>
          )}
          {errorMessage && <ErrorNote message={errorMessage} inviteRequired={inviteRequired} />}

          <form onSubmit={handleVerifyEmailOtpSubmit} className="space-y-5">
            <div className="grid grid-cols-6 gap-2">
              {otpDigits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={(el) => {
                    otpInputRefs.current[idx] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={idx === 0 ? "one-time-code" : "off"}
                  maxLength={1}
                  value={digit}
                  onChange={(e) => handleOtpChange(idx, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                  onPaste={idx === 0 ? handleOtpPaste : undefined}
                  aria-label={`Digit ${idx + 1}`}
                  className="h-12 w-full text-center font-mono text-lg font-bold text-ink border border-ink/20 bg-paper/60 focus:bg-surface focus:border-ink focus:ring-1 focus:ring-ink outline-none transition-colors rounded-ui"
                />
              ))}
            </div>

            <div className="flex items-center justify-between text-xs text-ink/60">
              <button type="button" onClick={() => setRegStage("credentials")} className="hover:text-ink underline underline-offset-4">
                Change email
              </button>
              <button
                type="button"
                disabled={resendCooldown > 0}
                onClick={handleResendEmailOtp}
                className={cn("inline-flex items-center gap-1", resendCooldown > 0 ? "opacity-50 cursor-not-allowed" : "text-ink hover:text-accent-orange")}
              >
                <RefreshCw className="h-3 w-3" />
                <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend code"}</span>
              </button>
            </div>

            <Button type="submit" size="lg" disabled={isLoading} className="w-full h-12 rounded-full text-sm font-semibold gap-2">
              {isLoading ? "Checking…" : (
                <>
                  Confirm email <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </form>
        </div>
      )}

      {/* Account ready: on to the ID check */}
      {isRegister && regStage === "onboarding_ready" && (
        <div className="space-y-6">
          <div className="space-y-1.5">
            <h1 className="font-primary text-2xl font-bold tracking-[-0.04em] text-ink">
              Welcome{fullName ? `, ${fullName.split(" ")[0]}` : ""}
            </h1>
            <p className="text-sm text-ink/65">
              Your account is ready. Verify your ID (about a minute, with your NIN or BVN) before you buy or sell.
            </p>
          </div>
          <div className="space-y-2.5">
            <Button
              type="button"
              size="lg"
              onClick={() => (onSubmitSuccess ? onSubmitSuccess(email) : router.push("/verify-identity"))}
              className="w-full h-12 rounded-full text-sm font-semibold gap-2"
            >
              Verify my ID <ArrowRight className="h-4 w-4" />
            </Button>
            <button
              type="button"
              onClick={() => router.push(role === "seller" ? "/seller/dashboard" : "/marketplace")}
              className="w-full h-11 text-sm text-ink/65 hover:text-ink"
            >
              Later
            </button>
          </div>
        </div>
      )}

      {/* Details */}
      {regStage === "credentials" && (
        <div className="space-y-6">
          <div className="space-y-1.5">
            <h1 className="font-primary text-2xl font-bold tracking-[-0.04em] text-ink">
              {isRegister ? "Create your account" : "Sign in"}
            </h1>
            <p className="text-sm text-ink/65">
              {isRegister
                ? "Buy and sell used phones and laptops. Payment is held until the buyer is happy."
                : "Welcome back to Scrowpoint."}
            </p>
          </div>

          {isRegister && waitlistMode && (
            <div className="border border-ink-faint bg-paper p-3 text-xs text-ink/75 leading-relaxed rounded-ui">
              {inviteCode ? (
                <>
                  <span className="font-semibold text-ink">Your founding invite is ready.</span> Create your account to claim
                  your place.
                </>
              ) : (
                <>
                  <span className="font-semibold text-ink">Scrowpoint is invite-only for now.</span> Use the link in your
                  invite email, or sign up with the email your invite was sent to. Not invited yet?{" "}
                  <Link href="/waitlist" className="font-semibold text-ink underline underline-offset-2">
                    Join the waitlist
                  </Link>
                  .
                </>
              )}
            </div>
          )}

          {errorMessage && <ErrorNote message={errorMessage} inviteRequired={inviteRequired} />}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {isRegister && (
              <>
                <fieldset>
                  <legend className="label mb-1.5">I want to</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ["buyer", "Buy"],
                        ["seller", "Sell"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={role === value}
                        onClick={() => setRole(value)}
                        className={cn(
                          "h-10 border text-sm font-semibold transition-colors rounded-ui",
                          role === value ? "border-ink bg-ink text-white" : "border-ink/15 bg-surface text-ink/70 hover:border-ink/40"
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </fieldset>

                <div>
                  <label htmlFor="auth-fullname" className="label block mb-1.5">
                    Full name
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="As it appears on your ID"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="auth-phone" className="label block mb-1.5">
                    Phone <span className="normal-case tracking-normal text-ink/45">(optional)</span>
                  </label>
                  <input
                    id="auth-phone"
                    type="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+234 803 000 0000"
                    className={inputClass}
                  />
                </div>

                {friendCode && !friendCodeOpen ? (
                  <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-medium">
                    Friend&apos;s invite code
                    <span className="font-mono font-medium text-ink" translate="no">{friendCode}</span>
                    <button type="button" onClick={() => setFriendCodeOpen(true)} className="min-h-11 font-medium text-ink underline underline-offset-4">
                      Change
                    </button>
                  </p>
                ) : friendCodeOpen ? (
                  <div>
                    <label htmlFor="auth-friend-code" className="label block mb-1.5">
                      Friend&apos;s invite code <span className="normal-case tracking-normal text-ink/45">(optional)</span>
                    </label>
                    <input
                      id="auth-friend-code"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      value={friendCode}
                      onChange={(e) => setFriendCode(e.target.value.toUpperCase().replace(/\s+/g, ""))}
                      onBlur={() => saveFriendCode(friendCode)}
                      placeholder="SP-XXXX-XXXXXX"
                      maxLength={40}
                      className={cn(inputClass, "font-mono")}
                    />
                    <p className="mt-1.5 text-sm text-ink-medium">You&apos;ll get 50% off the escrow fee on your first purchase.</p>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setFriendCodeOpen(true)}
                    className="min-h-11 text-sm font-medium text-ink underline underline-offset-4"
                  >
                    Have a friend&apos;s invite code?
                  </button>
                )}
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="label block mb-1.5">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className={inputClass}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="auth-password" className="label">
                  Password
                </label>
                {!isRegister && (
                  <button
                    type="button"
                    onClick={() => (onForgotPasswordClick ? onForgotPasswordClick(email) : router.push("/forgot-password"))}
                    className="text-xs text-ink/60 hover:text-accent-orange underline underline-offset-4"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={cn(inputClass, "pr-10")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/50 hover:text-ink"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {isRegister && password.length > 0 && (
                <ul className="mt-2 grid grid-cols-2 gap-1 text-xs">
                  {passwordChecks.map((check) => (
                    <li key={check.label} className={cn("flex items-center gap-1.5", check.ok ? "text-trust-strong" : "text-ink/45")}>
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                      {check.label}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              {lastUsed === "email" && <LastUsedBadge id="last-used-email" />}
              <Button
                type="submit"
                size="lg"
                disabled={busy}
                aria-describedby={lastUsed === "email" ? "last-used-email" : undefined}
                className="w-full h-12 rounded-full text-sm font-semibold gap-2"
              >
                {isLoading ? (isRegister ? "Creating account…" : "Signing in…") : (
                  <>
                    {isRegister ? "Create account" : "Sign in"} <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </div>
          </form>

          {/* Google and Facebook, shown only where they're set up. */}
          <div className="space-y-3">
            <div className={cn("flex items-center gap-3 text-xs text-ink/45", !anySocial && "hidden")}>
              <div className="h-px flex-1 bg-ink-faint" />
              or
              <div className="h-px flex-1 bg-ink-faint" />
            </div>
            <div className="space-y-2.5">
              <div>
                {lastUsed === "google" && socialAvailable.google && <LastUsedBadge id="last-used-google" />}
                <GoogleSignInButton
                  mode={mode}
                  disabled={busy}
                  onCredential={(credential) => void handleVerifiedSocialSignIn("Google", googleLogin, credential)}
                  onError={showError}
                  onAvailabilityChange={(google) => setSocialAvailable((s) => (s.google === google ? s : { ...s, google }))}
                />
              </div>
              <div>
                {lastUsed === "facebook" && socialAvailable.facebook && <LastUsedBadge id="last-used-facebook" />}
                <FacebookSignInButton
                  disabled={busy}
                  onAccessToken={(accessToken) => void handleVerifiedSocialSignIn("Facebook", facebookLogin, accessToken)}
                  onError={showError}
                  onAvailabilityChange={(facebook) => setSocialAvailable((s) => (s.facebook === facebook ? s : { ...s, facebook }))}
                  className="h-11 w-full px-4 border border-ink/15 bg-surface hover:border-ink text-ink transition-colors flex items-center justify-center gap-2.5 text-sm font-semibold rounded-ui disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FacebookLogoSvg />
                  <span>Continue with Facebook</span>
                </FacebookSignInButton>
              </div>
            </div>
          </div>

          {isRegister && (
            <p className="text-xs text-ink/55 leading-relaxed">
              By creating an account, you agree to our{" "}
              <Link href="/legal/terms" target="_blank" className="text-ink underline underline-offset-2 hover:text-accent-orange">
                Terms of Service
              </Link>{" "}
              and{" "}
              <Link href="/legal/privacy" target="_blank" className="text-ink underline underline-offset-2 hover:text-accent-orange">
                Privacy Policy
              </Link>
              .
            </p>
          )}

          <p className="pt-5 border-t border-ink-faint text-center text-sm text-ink/65">
            {isRegister ? (
              <>
                Already have an account?{" "}
                <Link href="/login" className="font-semibold text-ink hover:text-accent-orange">
                  Sign in
                </Link>
              </>
            ) : waitlistMode ? (
              <>
                New here?{" "}
                <Link href="/waitlist" className="font-semibold text-ink hover:text-accent-orange">
                  Join the waitlist
                </Link>
                <span className="block mt-1 text-xs text-ink/50">
                  Got an invite?{" "}
                  <Link href="/register" className="underline underline-offset-2 hover:text-ink">
                    Create your account
                  </Link>
                </span>
              </>
            ) : (
              <>
                New here?{" "}
                <Link href="/register" className="font-semibold text-ink hover:text-accent-orange">
                  Create an account
                </Link>
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

export default AuthForm;
