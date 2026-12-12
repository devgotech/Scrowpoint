"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { roleForChoice, RoleChoice, type SignUpChoice } from "@/components/auth/RoleChoice";
import { FriendCodeField } from "@/components/auth/FriendCodeField";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { LastUsedBadge, SocialSignIn } from "@/components/auth/SocialSignIn";
import { AuthCard, AuthHeading, FormAlert } from "@/components/auth/AuthCard";
import { submitCredentials, type CredentialsField, type CredentialsResult } from "@/components/auth/credentialsRequest";
import { carryEmail, looksLikeEmail, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/components/auth/authFlow";
import { saveFriendCode } from "@/components/referrals/ReferralCapture";
import type { SignInMethod } from "@/lib/lastSignIn";

export interface CredentialsValues {
  email: string;
  password: string;
  fullName: string;
  choice: SignUpChoice;
  friendCode: string;
}

type FieldErrors = Partial<Record<CredentialsField, string>>;

/** A top-of-form error, with the waitlist link when sign-up is invite-only. */
export interface FormErrorState {
  message: string;
  inviteRequired?: boolean;
}

function validate(mode: "login" | "register", v: CredentialsValues): FieldErrors {
  const errors: FieldErrors = {};
  if (mode === "register" && !v.fullName.trim()) errors.fullName = "Enter your full name.";
  if (!v.email.trim()) errors.email = "Enter your email address.";
  else if (!looksLikeEmail(v.email)) errors.email = "Enter an email address like name@example.com.";
  if (!v.password) errors.password = mode === "register" ? "Choose a password with 8 or more characters." : "Enter your password.";
  else if (mode === "register" && v.password.length < MIN_PASSWORD_LENGTH) errors.password = "Use at least 8 characters.";
  else if (v.password.length > MAX_PASSWORD_LENGTH) errors.password = "Use 72 characters or fewer.";
  return errors;
}

/**
 * The first screen of sign in and sign up: the fields, Google and Facebook,
 * and the links between the two. Errors about one field show under it;
 * the rest show at the top.
 */
export function CredentialsStep({
  mode,
  values,
  onChange,
  waitlistMode,
  inviteCode,
  lastUsed,
  formError,
  onFormError,
  busy,
  onSubmitted,
  onGoogle,
  onFacebook,
}: {
  mode: "login" | "register";
  values: CredentialsValues;
  onChange: (patch: Partial<CredentialsValues>) => void;
  waitlistMode: boolean;
  inviteCode?: string;
  lastUsed: SignInMethod | null;
  formError: FormErrorState | null;
  onFormError: (error: FormErrorState | null) => void;
  /** A Google or Facebook sign-in is running. */
  busy: boolean;
  onSubmitted: (result: Exclude<CredentialsResult, { kind: "error" }>) => void;
  onGoogle: (credential: string) => void;
  onFacebook: (accessToken: string) => void;
}) {
  const isRegister = mode === "register";
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const fullNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const edit = (field: CredentialsField, value: string) => {
    onChange({ [field]: value });
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const showFieldErrors = (next: FieldErrors) => {
    setErrors(next);
    if (next.fullName) fullNameRef.current?.focus();
    else if (next.email) emailRef.current?.focus();
    else if (next.password) passwordRef.current?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    onFormError(null);
    if (isRegister) saveFriendCode(values.friendCode);
    const found = validate(mode, values);
    if (Object.values(found).some(Boolean)) {
      showFieldErrors(found);
      return;
    }
    setErrors({});
    setSubmitting(true);
    const result = await submitCredentials(
      isRegister
        ? {
            mode,
            email: values.email,
            password: values.password,
            fullName: values.fullName,
            role: roleForChoice(values.choice),
            inviteCode,
          }
        : { mode, email: values.email, password: values.password },
    );
    setSubmitting(false);
    if (result.kind !== "error") {
      onSubmitted(result);
      return;
    }
    if (result.field) showFieldErrors({ [result.field]: result.message });
    else onFormError({ message: result.message, inviteRequired: result.inviteRequired });
  };

  const sellerAccount = isRegister && values.choice !== "buy";

  return (
    <AuthCard>
      <AuthHeading
        title={isRegister ? "Create your account" : "Sign in"}
        description={
          isRegister ? "Buy and sell used phones and laptops. The payment is held until the buyer is happy." : "Welcome back to Scrowpoint."
        }
      />

      {isRegister && waitlistMode && (
        <p className="rounded-ui border border-ink-faint bg-paper p-3 font-secondary text-sm text-ink">
          {inviteCode ? (
            <>
              <span className="font-semibold">Your founding invite is ready.</span> Create your account to claim your place.
            </>
          ) : (
            <>
              <span className="font-semibold">Scrowpoint is invite-only for now.</span> Use the link in your invite email, or sign
              up with the email your invite was sent to. Not invited yet?{" "}
              <Link href="/waitlist" className="font-semibold underline underline-offset-2">
                Join the waitlist
              </Link>
              .
            </>
          )}
        </p>
      )}

      {formError && (
        <FormAlert>
          {formError.message}
          {formError.inviteRequired && (
            <>
              {" "}
              <Link href="/waitlist" className="font-semibold underline underline-offset-2">
                Join the waitlist
              </Link>
            </>
          )}
        </FormAlert>
      )}

      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        {isRegister && <RoleChoice value={values.choice} onChange={(choice) => onChange({ choice })} />}

        {isRegister && (
          <Field
            label="Full name"
            hint={sellerAccount ? "As it appears on your ID, so your ID check matches." : undefined}
            error={errors.fullName}
          >
            <Input ref={fullNameRef} autoComplete="name" value={values.fullName} onChange={(e) => edit("fullName", e.target.value)} />
          </Field>
        )}

        <Field label="Email" error={errors.email}>
          <Input
            ref={emailRef}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={values.email}
            onChange={(e) => edit("email", e.target.value)}
            placeholder="you@example.com"
          />
        </Field>

        {/*
          From the password field to the end of the form. The "Forgot password?"
          link comes last in the DOM, so Tab goes Email, Password, Show password,
          Sign in, Forgot password; it is placed back on the label row visually.
          44px tall: 16px reach into the gap above, text on the label line, and
          its bottom ends where the input starts, so nothing overlaps.
        */}
        <div className="relative flex flex-col gap-5">
          <Field label="Password" hint={isRegister ? "8+ characters" : undefined} error={errors.password}>
            <PasswordInput
              ref={passwordRef}
              autoComplete={isRegister ? "new-password" : "current-password"}
              value={values.password}
              onChange={(e) => edit("password", e.target.value)}
            />
          </Field>

          {isRegister && <FriendCodeField value={values.friendCode} onChange={(friendCode) => onChange({ friendCode })} />}

          <div>
            {lastUsed === "email" && <LastUsedBadge id="last-used-email" />}
            <Button
              type="submit"
              size="lg"
              block
              loading={submitting}
              disabled={busy}
              aria-describedby={lastUsed === "email" ? "last-used-email" : undefined}
              trailingIcon={<ArrowRight />}
            >
              {submitting ? (isRegister ? "Creating account…" : "Signing in…") : isRegister ? "Create account" : "Sign in"}
            </Button>
          </div>

          {!isRegister && (
            <Link
              href="/forgot-password"
              onClick={() => carryEmail(values.email)}
              className="absolute -top-4 right-0 inline-flex min-h-11 items-end rounded-ui pb-2 font-secondary text-sm font-medium text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            >
              Forgot password?
            </Link>
          )}
        </div>
      </form>

      <SocialSignIn
        mode={mode}
        disabled={busy || submitting}
        lastUsed={lastUsed}
        onGoogle={onGoogle}
        onFacebook={onFacebook}
        onError={(message) => onFormError({ message })}
      />

      {isRegister && (
        <p className="font-secondary text-sm text-ink-medium">
          By creating an account, you agree to our{" "}
          <Link href="/legal/terms" target="_blank" className="text-ink underline underline-offset-2">
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link href="/legal/privacy" target="_blank" className="text-ink underline underline-offset-2">
            Privacy Policy
          </Link>
          .
        </p>
      )}

      <div className="border-t border-ink-faint pt-5 text-center font-secondary text-sm text-ink-medium">
        {isRegister ? (
          <p>
            Already have an account?{" "}
            <Link href="/login" onClick={() => carryEmail(values.email)} className="font-semibold text-ink underline underline-offset-4">
              Sign in
            </Link>
          </p>
        ) : waitlistMode ? (
          <>
            <p>
              New here?{" "}
              <Link href="/waitlist" className="font-semibold text-ink underline underline-offset-4">
                Join the waitlist
              </Link>
            </p>
            <p className="mt-2">
              Got an invite?{" "}
              <Link href="/register" className="font-semibold text-ink underline underline-offset-4">
                Create your account
              </Link>
            </p>
          </>
        ) : (
          <p>
            New here?{" "}
            <Link href="/register" className="font-semibold text-ink underline underline-offset-4">
              Create an account
            </Link>
          </p>
        )}
      </div>
    </AuthCard>
  );
}
