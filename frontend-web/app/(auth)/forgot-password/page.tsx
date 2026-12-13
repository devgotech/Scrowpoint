"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/components/providers/AuthContext";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { AuthCard, AuthHeading, FormAlert, FormNotice, authTextLink, useFocusHeadingOnChange } from "@/components/auth/AuthCard";
import { carriedEmail, carryEmail, looksLikeEmail, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/components/auth/authFlow";
import { friendlyApiError } from "@/lib/apiErrors";

/**
 * Forgot password, in three screens inside the auth frame:
 * 1. email → `POST /api/auth/request-password-reset` { email }
 * 2. "Check your email" (resend, or use a different email)
 * 3. opened from the emailed link (`?token=`): new password and confirm →
 *    `POST /api/auth/reset-password` { token, newPassword }, then "Sign in".
 * In development the API returns the token when email sending is off; screen
 * 2 then offers to open the link directly.
 */

type Step = "email" | "sent" | "reset" | "done";

const RESEND_COOLDOWN_SECONDS = 60;

function ForgotPassword() {
  const linkToken = useSearchParams().get("token") ?? "";
  const { requestPasswordReset, resetPasswordWithToken } = useAuth();

  const [step, setStep] = useState<Step>(linkToken ? "reset" : "email");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState(linkToken);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [resent, setResent] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; newPassword?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [linkExpired, setLinkExpired] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  useFocusHeadingOnChange(linkExpired ? "expired" : step);

  // Keep the token out of the address bar (history, screenshots, referrers).
  useEffect(() => {
    if (!linkToken) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("token");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [linkToken]);

  // The email typed on the sign-in screen, so nobody types it twice.
  useEffect(() => {
    const timer = window.setTimeout(() => setEmail((current) => current || carriedEmail()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const sendLink = async (address: string) => {
    setFormError(null);
    setBusy(true);
    try {
      const preview = await requestPasswordReset(address);
      setDevToken(preview);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      return true;
    } catch (error) {
      setFormError(friendlyApiError(error instanceof Error ? error.message : undefined));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleRequest = async (event: FormEvent) => {
    event.preventDefault();
    const clean = email.trim().toLowerCase();
    const emailError = !clean ? "Enter your email address." : !looksLikeEmail(clean) ? "Enter an email address like name@example.com." : undefined;
    setFieldErrors({ email: emailError });
    if (emailError) {
      emailRef.current?.focus();
      return;
    }
    setEmail(clean);
    carryEmail(clean);
    if (await sendLink(clean)) {
      setResent(false);
      setStep("sent");
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || busy) return;
    if (await sendLink(email)) setResent(true);
  };

  const handleReset = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setLinkExpired(false);
    const errors = {
      newPassword:
        newPassword.length < MIN_PASSWORD_LENGTH
          ? "Use at least 8 characters."
          : newPassword.length > MAX_PASSWORD_LENGTH
            ? "Use 72 characters or fewer."
            : undefined,
      confirm: confirmPassword !== newPassword ? "The passwords don't match. Type the same password in both fields." : undefined,
    };
    setFieldErrors(errors);
    if (errors.newPassword || errors.confirm) {
      (errors.newPassword ? newRef : confirmRef).current?.focus();
      return;
    }

    setBusy(true);
    try {
      await resetPasswordWithToken(token.trim(), newPassword);
      setStep("done");
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/reset token/i.test(message)) setLinkExpired(true);
      else setFormError(friendlyApiError(message));
    } finally {
      setBusy(false);
    }
  };

  const startOver = () => {
    setFormError(null);
    setLinkExpired(false);
    setFieldErrors({});
    setStep("email");
  };

  const backToSignIn = (
    <Link href="/login" onClick={() => carryEmail(email)} className={authTextLink}>
      Back to sign in
    </Link>
  );

  if (step === "sent") {
    return (
      <AuthCard>
        <AuthHeading
          title="Check your email"
          description={
            <>
              If there&apos;s a Scrowpoint account for <span className="font-medium text-ink">{email}</span>, we&apos;ve sent it a
              link to set a new password. The link works for 1 hour.
            </>
          }
        />
        {resent && <FormNotice>We sent another link to {email}.</FormNotice>}
        {devToken && (
          <div className="flex flex-col gap-3 rounded-ui border border-ink-faint bg-paper p-3">
            <p className="font-secondary text-sm text-ink">Development: email sending is off on this server, so here is the link.</p>
            <Button
              variant="secondary"
              onClick={() => {
                setToken(devToken);
                setStep("reset");
              }}
            >
              Open the reset link
            </Button>
          </div>
        )}
        {formError && <FormAlert>{formError}</FormAlert>}
        <div className="flex flex-col items-start">
          <p className="font-secondary text-sm text-ink-medium">Nothing there? Check your spam folder, or:</p>
          <button type="button" onClick={handleResend} disabled={cooldown > 0 || busy} className={authTextLink}>
            {cooldown > 0 ? `Send the link again in ${cooldown}s` : "Send the link again"}
          </button>
          <button type="button" onClick={startOver} className={authTextLink}>
            Use a different email
          </button>
          {backToSignIn}
        </div>
      </AuthCard>
    );
  }

  // A dead link can't set a password, so don't leave the form on screen.
  if (step === "reset" && linkExpired) {
    return (
      <AuthCard>
        <AuthHeading
          title="This reset link can't be used"
          description="Reset links work once, for 1 hour. Ask for a new one and use the newest email."
        />
        <Button type="button" size="lg" block onClick={startOver}>
          Send a new link
        </Button>
        <div className="flex flex-col items-start">{backToSignIn}</div>
      </AuthCard>
    );
  }

  if (step === "reset") {
    return (
      <AuthCard>
        <AuthHeading
          title="Set a new password"
          description="For your safety, payouts pause for 72 hours after a password reset."
        />
        {formError && <FormAlert>{formError}</FormAlert>}
        <form onSubmit={handleReset} noValidate className="flex flex-col gap-5">
          <Field label="New password" hint="8+ characters" error={fieldErrors.newPassword}>
            <PasswordInput
              ref={newRef}
              autoComplete="new-password"
              value={newPassword}
              visible={showPassword}
              onVisibleChange={setShowPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setFieldErrors((f) => ({ ...f, newPassword: undefined }));
              }}
            />
          </Field>
          <Field label="Confirm new password" error={fieldErrors.confirm}>
            <PasswordInput
              ref={confirmRef}
              autoComplete="new-password"
              value={confirmPassword}
              visible={showPassword}
              hideToggle
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setFieldErrors((f) => ({ ...f, confirm: undefined }));
              }}
            />
          </Field>
          <Button type="submit" size="lg" block loading={busy}>
            {busy ? "Saving…" : "Set new password"}
          </Button>
        </form>
        <div className="flex flex-col items-start">{backToSignIn}</div>
      </AuthCard>
    );
  }

  if (step === "done") {
    return (
      <AuthCard>
        <AuthHeading
          title="Password updated"
          description="We signed you out on all your devices. Sign in with your new password."
        />
        <ButtonLink href="/login" onClick={() => carryEmail(email)} size="lg" block>
          Sign in
        </ButtonLink>
      </AuthCard>
    );
  }

  return (
    <AuthCard>
      <AuthHeading
        title="Reset your password"
        description="Enter the email you use for Scrowpoint and we'll send you a link to set a new password."
      />
      {formError && <FormAlert>{formError}</FormAlert>}
      <form onSubmit={handleRequest} noValidate className="flex flex-col gap-5">
        <Field label="Email" error={fieldErrors.email}>
          <Input
            ref={emailRef}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setFieldErrors({});
            }}
            placeholder="you@example.com"
          />
        </Field>
        <Button type="submit" size="lg" block loading={busy}>
          {busy ? "Sending…" : "Send reset link"}
        </Button>
      </form>
      <div className="flex flex-col items-start">{backToSignIn}</div>
    </AuthCard>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ForgotPassword />
    </Suspense>
  );
}
