import { normalizeRole, type UserProfile, type UserRole } from "@/components/providers/AuthContext";
import { markAuthSession } from "@/lib/api";
import { friendlyApiError, tooManyAttemptsMessage } from "@/lib/apiErrors";

/**
 * Sign in (`POST /api/auth/login`) or sign up (`POST /api/auth/register`)
 * with email and password, turned into one of three outcomes.
 */

export type CredentialsField = "email" | "password" | "fullName";

export type CredentialsResult =
  | { kind: "signed_in"; user: UserProfile; verificationCodePreview?: string }
  | { kind: "mfa"; mfaToken: string }
  /** `field` set: show it under that field; otherwise at the top of the form. */
  | { kind: "error"; message: string; field?: CredentialsField; inviteRequired?: boolean };

export type CredentialsInput =
  | { mode: "login"; email: string; password: string }
  | {
      mode: "register";
      email: string;
      password: string;
      fullName: string;
      role: UserRole;
      inviteCode?: string;
    };

interface Payload {
  data?: {
    user?: Record<string, unknown>;
    token?: string;
    verificationCodePreview?: string;
    mfaRequired?: boolean;
    mfaToken?: string;
  };
  error?: string;
  message?: string;
}

/** Puts a server message under the field it's about, in plain words. */
function serverError(raw: string | undefined, status: number): CredentialsResult {
  const text = (raw ?? "").trim();
  if (/already exists/i.test(text)) {
    return {
      kind: "error",
      field: "email",
      message: "There's already an account with this email. Sign in instead, or use another email.",
    };
  }
  if (/password must be at least/i.test(text)) {
    return { kind: "error", field: "password", message: "Use at least 8 characters." };
  }
  if (/password is too common/i.test(text)) {
    return { kind: "error", field: "password", message: "That password is too common. Pick another." };
  }
  if (/invalid email or password/i.test(text)) {
    return {
      kind: "error",
      message: "That email and password don't match. Check both and try again, or reset your password.",
    };
  }
  const message = friendlyApiError(text, status);
  return { kind: "error", message, inviteRequired: /invite-only/i.test(message) };
}

function toProfile(raw: Record<string, unknown>, fallbackEmail: string, fallbackName: string): UserProfile {
  const kyc = raw.kycStatus;
  return {
    id: raw.id as string,
    email: typeof raw.email === "string" ? raw.email : fallbackEmail,
    name: typeof raw.name === "string" ? raw.name : fallbackName,
    role: normalizeRole(raw.role),
    phone: typeof raw.phone === "string" ? raw.phone : undefined,
    location: typeof raw.location === "string" ? raw.location : undefined,
    kycStatus: kyc === "approved" || kyc === "rejected" || kyc === "manual_review_required" ? kyc : "pending",
    emailVerifiedAt: typeof raw.emailVerifiedAt === "string" ? raw.emailVerifiedAt : null,
  };
}

export async function submitCredentials(input: CredentialsInput): Promise<CredentialsResult> {
  const email = input.email.trim().toLowerCase();
  const body =
    input.mode === "register"
      ? {
          email,
          password: input.password,
          name: input.fullName.trim(),
          fullName: input.fullName.trim(),
          role: input.role,
          termsAccepted: true,
          inviteCode: input.inviteCode,
        }
      : { email, password: input.password };

  let response: Response;
  try {
    response = await fetch(input.mode === "register" ? "/api/auth/register" : "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { kind: "error", message: friendlyApiError(undefined, 0) };
  }

  let payload: Payload;
  try {
    payload = await response.json();
  } catch {
    return { kind: "error", message: friendlyApiError(undefined, response.status >= 500 ? response.status : undefined) };
  }
  if (response.status === 429) {
    const limited = tooManyAttemptsMessage(response.headers.get("Retry-After"));
    if (limited) return { kind: "error", message: limited };
  }
  if (!response.ok) return serverError(payload.error || payload.message, response.status);

  // Two-factor sign-in: no session yet, the authenticator code comes next.
  if (payload.data?.mfaRequired && payload.data.mfaToken) {
    return { kind: "mfa", mfaToken: payload.data.mfaToken };
  }

  const rawUser = payload.data?.user;
  if (!rawUser || typeof rawUser.id !== "string") {
    return { kind: "error", message: "Something went wrong on our side. Please try again." };
  }
  // The API set the httpOnly session cookie; keep only the signed-in flag.
  if (payload.data?.token) markAuthSession();

  return {
    kind: "signed_in",
    user: toProfile(rawUser, email, input.mode === "register" ? input.fullName.trim() : ""),
    verificationCodePreview: payload.data?.verificationCodePreview,
  };
}
