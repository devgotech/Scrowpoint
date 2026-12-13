"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, Circle } from "lucide-react";
import { normalizeRole, useAuth } from "@/components/providers/AuthContext";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { AuthCard, AuthHeading, FormAlert } from "@/components/auth/AuthCard";
import { landingPathFor, MAX_PASSWORD_LENGTH, MIN_STAFF_PASSWORD_LENGTH } from "@/components/auth/authFlow";
import { authApi, markAuthSession } from "@/lib/api";
import { friendlyApiError } from "@/lib/apiErrors";

/**
 * Route: /mediator-invite?token=… accepts any staff invitation (admin,
 * mediator, senior mediator or support). The token decides the role; the path
 * keeps its old name so links already sent keep working.
 *
 * The link carries only the token. On open the page looks the invite up
 * (GET /api/auth/staff-invites/{token}) to show the masked email and the role,
 * and to show the dead-invite screen at once for a used, expired or unknown
 * invite. The lookup is for display only; accepting still checks everything.
 * If the lookup can't be reached, the form shows and submit decides.
 */

const ROLE_NAMES: Record<string, string> = {
  admin: "an admin",
  mediator: "a mediator",
  senior_mediator: "a senior mediator",
  support: "a support agent",
};

type DeadLink = "missing" | "expired" | "used";

export default function StaffInvitePage() {
  return (
    <Suspense fallback={null}>
      <StaffInvite />
    </Suspense>
  );
}

function DeadInvite({ reason }: { reason: DeadLink }) {
  const title =
    reason === "expired" ? "This invite has expired" : reason === "used" ? "This invite can't be used" : "This invite link isn't complete";
  const body =
    reason === "missing"
      ? "Open the link from your invite email again. If it still doesn't work, ask the admin who invited you to send a new invite."
      : "Invites work once, for 24 hours. Ask the admin who invited you to send a new invite. If you've already set up your account, sign in instead.";
  return (
    <AuthCard>
      <AuthHeading title={title} description={body} />
      <ButtonLink href="/login" variant="secondary" size="lg" block>
        Go to sign in
      </ButtonLink>
    </AuthCard>
  );
}

function StaffInvite() {
  const router = useRouter();
  const params = useSearchParams();
  const { setUser } = useAuth();
  const token = params.get("token") || "";
  const [invitedEmail, setInvitedEmail] = useState("");
  const [roleName, setRoleName] = useState<string | undefined>(undefined);
  const [checking, setChecking] = useState(Boolean(token));

  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ name?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [dead, setDead] = useState<DeadLink | null>(token ? null : "missing");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    authApi.lookupStaffInvite(token).then((result) => {
      if (cancelled) return;
      const info = result.data;
      if (result.ok && info) {
        if (info.status === "expired") setDead("expired");
        else if (info.status === "used") setDead("used");
        else {
          setInvitedEmail(info.email);
          setRoleName(ROLE_NAMES[info.role]);
        }
      } else if (result.status === 404) {
        setDead("used");
      }
      // Any other failure (offline, rate limited): show the form; submit decides.
      setChecking(false);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const longEnough = password.length >= MIN_STAFF_PASSWORD_LENGTH;

  const showErrors = (next: { name?: string; password?: string }) => {
    setErrors(next);
    if (next.name) nameRef.current?.focus();
    else if (next.password) passwordRef.current?.focus();
  };

  const acceptInvitation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const found = {
      name: name.trim() ? undefined : "Enter your full name.",
      password: !longEnough
        ? "Use at least 12 characters."
        : password.length > MAX_PASSWORD_LENGTH
          ? "Use 72 characters or fewer."
          : undefined,
    };
    if (found.name || found.password) return showErrors(found);
    setErrors({});

    setIsSubmitting(true);
    const result = await authApi.acceptMediatorInvitation({ token, name: name.trim(), password });
    setIsSubmitting(false);

    const user = result.data?.user;
    const authToken = result.data?.token || result.data?.access_token;
    if (!result.ok || !user || !authToken) {
      const message = result.error ?? "";
      if (/expired/i.test(message)) setDead("expired");
      else if (/invalid|already been used/i.test(message)) setDead("used");
      else if (/name is required/i.test(message)) showErrors({ name: "Enter your full name." });
      else if (/at least 12/i.test(message)) showErrors({ password: "Use at least 12 characters." });
      else setFormError(message ? friendlyApiError(message, result.status) : "We couldn't set up your account. Please try again.");
      return;
    }

    // The backend set the httpOnly session cookie; keep only the signed-in flag.
    markAuthSession();
    const role = normalizeRole(user.role);
    setUser({
      id: user.id,
      email: user.email,
      name: user.name || name.trim(),
      role,
      phone: user.phone,
      kycStatus: "pending",
      emailVerifiedAt: user.emailVerifiedAt || new Date().toISOString(),
    });
    router.replace(landingPathFor(role));
  };

  if (dead) return <DeadInvite reason={dead} />;
  if (checking) {
    return (
      <AuthCard>
        <AuthHeading title="Checking your invite" />
        <p role="status" className="font-secondary text-base text-ink-medium">
          One moment…
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard>
      <AuthHeading
        title="Set up your staff account"
        description={roleName ? `You're joining the Scrowpoint team as ${roleName}.` : "You've been invited to join the Scrowpoint team."}
      />
      {invitedEmail && (
        <p className="-mt-3 font-secondary text-base text-ink-medium">
          Activating <span className="font-medium text-ink">{invitedEmail}</span>
        </p>
      )}
      {formError && <FormAlert>{formError}</FormAlert>}

      <form onSubmit={acceptInvitation} noValidate className="flex flex-col gap-5">
        <Field label="Full name" error={errors.name}>
          <Input
            ref={nameRef}
            autoComplete="name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((e) => ({ ...e, name: undefined }));
            }}
          />
        </Field>
        <Field
          label="Password"
          error={errors.password}
          hint={
            <span className={longEnough ? "inline-flex items-center gap-1.5 text-trust-strong" : "inline-flex items-center gap-1.5"}>
              {longEnough ? <Check className="size-4" aria-hidden="true" /> : <Circle className="size-4" aria-hidden="true" />}
              12+ characters
              <span className="sr-only">{longEnough ? ", done" : ""}</span>
            </span>
          }
        >
          <PasswordInput
            ref={passwordRef}
            autoComplete="new-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setErrors((e) => ({ ...e, password: undefined }));
            }}
          />
        </Field>
        <p aria-live="polite" className="sr-only">
          {longEnough ? "Password is long enough." : ""}
        </p>
        <Button type="submit" size="lg" block loading={isSubmitting}>
          {isSubmitting ? "Setting up your account…" : "Set up my account"}
        </Button>
      </form>
    </AuthCard>
  );
}
