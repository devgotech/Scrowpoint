"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { useAuth, type UserProfile, type UserRole } from "@/components/providers/AuthContext";
import { MfaRequiredError } from "@/components/providers/AuthContext";
import { lastSignInMethod, rememberSignInMethod, type SignInMethod } from "@/lib/lastSignIn";
import { pendingFriendCode, pendingInviteCode, saveFriendCode } from "@/components/referrals/ReferralCapture";
import { friendlyApiError } from "@/lib/apiErrors";
import { isWaitlistMode } from "@/lib/launch-mode";
import { MfaCodeStep } from "@/components/auth/MfaCodeStep";
import { EmailCodeStep, type CodeSent } from "@/components/auth/EmailCodeStep";
import { CredentialsStep, type CredentialsValues, type FormErrorState } from "@/components/auth/CredentialsStep";
import { AuthCard, AuthHeading, useFocusHeadingOnChange } from "@/components/auth/AuthCard";
import { carriedEmail, pathAfterSignIn } from "@/components/auth/authFlow";

/**
 * Sign in and sign up.
 *
 * Sign in: email and password (`POST /api/auth/login`), Google or Facebook,
 * and the authenticator code for two-factor accounts. An account whose email
 * was never confirmed gets the email code first.
 * Sign up: Buy / Sell / Both, name, email and password
 * (`POST /api/auth/register`), then the 6-digit email code. Buyers then go
 * straight on; sellers are asked to verify their ID before posting a gadget.
 * Before launch, sign-up needs a founding invite; the code from the invite
 * link is sent along and the API checks it.
 */

export interface AuthFormProps {
  mode: "login" | "register";
  className?: string;
}

type Stage = "credentials" | "email_code" | "seller_ready";

interface SignedIn {
  email: string;
  name: string;
  role: UserRole;
}

type SocialSignIn = (token: string, termsAccepted: boolean, inviteCode?: string) => Promise<SignedIn>;

export function AuthForm({ mode, className }: AuthFormProps) {
  const router = useRouter();
  const isRegister = mode === "register";
  const waitlistMode = isWaitlistMode();
  const { googleLogin, facebookLogin, resendVerificationEmail, setUser } = useAuth();

  const [stage, setStage] = useState<Stage>("credentials");
  const [values, setValues] = useState<CredentialsValues>({
    email: "",
    password: "",
    fullName: "",
    choice: "buy",
    friendCode: "",
  });
  const [formError, setFormError] = useState<FormErrorState | null>(null);
  const [oauthBusy, setOauthBusy] = useState(false);
  // Set when sign-in needs the authenticator code (two-factor accounts).
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [inviteCode, setInviteCode] = useState<string | undefined>(undefined);
  // How this browser last signed in, for the "Last used" badge (sign-in only).
  const [lastUsed, setLastUsed] = useState<SignInMethod | null>(null);
  const [signedIn, setSignedIn] = useState<SignedIn | null>(null);
  const [codeSent, setCodeSent] = useState<CodeSent>({ sent: false });
  // The method waiting on the two-step code, remembered once that succeeds.
  const pendingMethod = useRef<SignInMethod>("email");
  useFocusHeadingOnChange(mfaToken ? "mfa" : stage);

  // Read the link and this browser's storage after mount, so server and client render the same.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const email = (params.get("email") || carriedEmail()).slice(0, 254);
      const ref = params.get("ref")?.trim() || pendingFriendCode();
      setValues((v) => ({
        ...v,
        email: v.email || email,
        friendCode: v.friendCode || (ref ? ref.toUpperCase() : ""),
      }));
      setInviteCode(pendingInviteCode());
      if (!isRegister) setLastUsed(lastSignInMethod());
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isRegister]);

  const goOn = (role: UserRole) => router.push(pathAfterSignIn(role));

  /** Sign-up done and the email confirmed: buyers go on, sellers see the ID step. */
  const finishSignUp = (account: SignedIn) => {
    if (account.role === "seller") setStage("seller_ready");
    else goOn(account.role);
  };

  /** Signed in, but the email was never confirmed: send a code and ask for it. */
  const askForEmailCode = async () => {
    try {
      const preview = await resendVerificationEmail();
      setCodeSent({ preview, sent: true });
    } catch {
      setCodeSent({ sent: false });
    }
    setStage("email_code");
  };

  const afterPassword = (user: UserProfile, preview?: string) => {
    const account = { email: user.email, name: user.name, role: user.role };
    setSignedIn(account);
    if (isRegister) {
      setCodeSent({ preview, sent: true });
      setStage("email_code");
    } else if (!user.emailVerifiedAt) {
      void askForEmailCode();
    } else {
      goOn(user.role);
    }
  };

  /** Google or Facebook returned a token; the API verifies it and opens a session. */
  const signInWithProvider = async (provider: "Google" | "Facebook", signIn: SocialSignIn, token: string) => {
    setFormError(null);
    setOauthBusy(true);
    const method: SignInMethod = provider === "Google" ? "google" : "facebook";
    pendingMethod.current = method;
    try {
      // Signing up with a provider accepts the terms shown under the buttons.
      if (isRegister) saveFriendCode(values.friendCode);
      const account = await signIn(token, isRegister, isRegister ? inviteCode : undefined);
      rememberSignInMethod(method);
      setSignedIn(account);
      setValues((v) => ({ ...v, email: account.email, fullName: account.name }));
      if (isRegister) finishSignUp(account);
      else goOn(account.role);
    } catch (err) {
      if (err instanceof MfaRequiredError) {
        setMfaToken(err.mfaToken);
        return;
      }
      const message = err instanceof Error ? err.message : "";
      const text = message.includes("terms of service")
        ? `There's no Scrowpoint account for this ${provider} account yet. Create an account first.`
        : message
          ? friendlyApiError(message)
          : `${provider} sign-in didn't work. Please try again.`;
      setFormError({ message: text, inviteRequired: /invite-only/i.test(text) });
    } finally {
      setOauthBusy(false);
    }
  };

  if (mfaToken) {
    return (
      <MfaCodeStep
        mfaToken={mfaToken}
        className={className}
        onCancel={() => setMfaToken(null)}
        onSignedIn={(user) => {
          setMfaToken(null);
          rememberSignInMethod(pendingMethod.current);
          setSignedIn({ email: user.email, name: user.name, role: user.role });
          if (!user.emailVerifiedAt) void askForEmailCode();
          else goOn(user.role);
        }}
      />
    );
  }

  if (stage === "email_code" && signedIn) {
    return (
      <div className={className}>
        <EmailCodeStep
          email={signedIn.email}
          initial={codeSent}
          backLabel={isRegister ? "Use a different email" : "Back to sign in"}
          onBack={() => setStage("credentials")}
          onVerified={() => (isRegister ? finishSignUp(signedIn) : goOn(signedIn.role))}
        />
      </div>
    );
  }

  if (stage === "seller_ready" && signedIn) {
    const firstName = signedIn.name.trim().split(/\s+/)[0];
    return (
      <AuthCard className={className}>
        <AuthHeading
          title={firstName ? `Welcome, ${firstName}` : "Welcome to Scrowpoint"}
          description="Your account is ready. Before you post a gadget, verify your ID. It takes about two minutes with a photo of your ID and a selfie."
        />
        <div className="flex flex-col gap-3">
          <ButtonLink href="/verify-identity" size="lg" block trailingIcon={<ArrowRight />}>
            Verify my ID
          </ButtonLink>
          <Button variant="secondary" size="lg" block onClick={() => goOn("seller")}>
            Later
          </Button>
        </div>
      </AuthCard>
    );
  }

  return (
    <div className={className}>
      <CredentialsStep
        mode={mode}
        values={values}
        onChange={(patch) => setValues((v) => ({ ...v, ...patch }))}
        waitlistMode={waitlistMode}
        inviteCode={inviteCode}
        lastUsed={lastUsed}
        formError={formError}
        onFormError={setFormError}
        busy={oauthBusy}
        onSubmitted={(result) => {
          if (result.kind === "mfa") {
            pendingMethod.current = "email";
            setMfaToken(result.mfaToken);
            return;
          }
          rememberSignInMethod("email");
          setUser(result.user);
          afterPassword(result.user, result.verificationCodePreview);
        }}
        onGoogle={(credential) => void signInWithProvider("Google", googleLogin, credential)}
        onFacebook={(accessToken) => void signInWithProvider("Facebook", facebookLogin, accessToken)}
      />
    </div>
  );
}

export default AuthForm;
