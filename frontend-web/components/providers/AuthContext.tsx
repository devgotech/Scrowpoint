"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { authApi, clearAuthSession, CLIENT_HEADERS, hasAuthSession, markAuthSession } from "@/lib/api";

/**
 * Types and Enums matching Scrowpoint Go Backend & Domain Models
 */
export type UserRole = "buyer" | "seller" | "mediator" | "senior_mediator" | "support" | "admin";

/** Maps a role from the API to a known role; anything unexpected is a buyer. */
export function normalizeRole(role: unknown): UserRole {
  return role === "seller" || role === "mediator" || role === "senior_mediator" || role === "support" || role === "admin"
    ? role
    : "buyer";
}
export type OAuthProviderType = "google" | "facebook";

export type KYCStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "manual_review_required";

function isKYCStatus(value: string | undefined): value is KYCStatus {
  return (
    value === "pending" ||
    value === "approved" ||
    value === "rejected" ||
    value === "manual_review_required"
  );
}

export interface UserProfile {
  id: string;
  role: UserRole;
  email: string;
  name: string;
  phone?: string;
  location?: string;
  avatarUrl?: string;
  kycStatus: KYCStatus;
  ratingAvg?: number;
  ratingCount?: number;
  isSuspended?: boolean;
  emailVerifiedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export const DEFAULT_DEMO_USER: UserProfile = {
  id: "usr-trader-01",
  name: "Chidi Okafor",
  email: "chidi.okafor@scrowpoint.com",
  role: "seller",
  phone: "+234 803 456 7890",
  location: "Ikeja, Lagos",
  kycStatus: "approved",
  avatarUrl: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop&q=80",
};

export interface AuthContextValue {
  /** The authenticated user entity or null if guest */
  user: UserProfile | null;
  /** Primary identifier shorthand */
  userId: string | null;
  /** Role of the active user. */
  role: UserRole | null;
  /** Active KYC verification status */
  kycTier: KYCStatus | null;
  /** True while the session is being initialized */
  isLoading: boolean;
  /** Convenience boolean for authentication state */
  isAuthenticated: boolean;
  /** Convenience boolean for admin capabilities */
  isAdmin: boolean;
  /** Admin, mediator, senior mediator or support: staff never buy, sell or get perks. */
  isStaff: boolean;
  /** Mediators and senior mediators: dispute-mediation access */
  isMediator: boolean;
  /** Senior mediators: the whole queue, case assignment, approving big rulings */
  isSeniorMediator: boolean;
  /** Support agents can only use the support inbox. */
  isSupport: boolean;
  /** True if the user has been fully approved for high-trust escrow actions */
  isKYCVerified: boolean;
  /** Manually refresh the authenticated user's profile */
  refreshUser: () => Promise<void>;
  /** Client-side state updater / setter */
  setUser: (user: UserProfile | null) => void;
  /** Login helper */
  login: (
    email?: string,
    name?: string,
    role?: UserRole,
    profile?: Partial<Omit<UserProfile, "id" | "email" | "name" | "role">>
  ) => void;
  oauthLogin: (
    provider: OAuthProviderType,
    profile: {
      email: string;
      name: string;
      providerUid: string;
      role?: UserRole;
      avatarUrl?: string;
      termsAccepted?: boolean;
    }
  ) => Promise<UserProfile>;
  /** Signs in with a Google Identity Services ID token (verified by the backend). */
  googleLogin: (credential: string, termsAccepted?: boolean, inviteCode?: string) => Promise<UserProfile>;
  /** Signs in with a Facebook Login access token (verified by the backend). */
  facebookLogin: (accessToken: string, termsAccepted?: boolean, inviteCode?: string) => Promise<UserProfile>;
  /** Finishes a sign-in that needs the authenticator (or recovery) code. */
  completeMfaLogin: (mfaToken: string, code: string) => Promise<UserProfile>;
  verifyEmailToken: (token: string) => Promise<void>;
  resendVerificationEmail: () => Promise<string | null>;
  requestPasswordReset: (email: string) => Promise<string | null>;
  resetPasswordWithToken: (token: string, newPassword: string) => Promise<void>;
  /** Clear auth state */
  logout: () => Promise<void>;
}

/** Stores the session token from a sign-in response and returns the signed-in profile. */
/** Thrown when sign-in needs the authenticator code; carries the challenge token. */
export class MfaRequiredError extends Error {
  constructor(public readonly mfaToken: string) {
    super("Enter the code from your authenticator app to finish signing in.");
    this.name = "MfaRequiredError";
  }
}

function completeSignIn(
  result: Awaited<ReturnType<typeof authApi.googleLogin>>,
  fallbackName: string
): UserProfile {
  if (result.ok && result.data?.mfaRequired && result.data.mfaToken) {
    throw new MfaRequiredError(result.data.mfaToken);
  }
  if (!result.ok || !result.data?.user) {
    throw new Error(result.error || "Unable to complete sign-in.");
  }

  const { user: responseUser, token } = result.data;
  const authenticatedUser: UserProfile = {
    id: responseUser.id,
    email: responseUser.email,
    name: responseUser.name ?? responseUser.full_name ?? fallbackName,
    role: normalizeRole(responseUser.role),
    phone: responseUser.phone,
    // Only the avatar saved on the server, so every device shows the same one.
    avatarUrl: responseUser.avatarUrl || undefined,
    kycStatus: isKYCStatus(responseUser.kycStatus)
      ? responseUser.kycStatus
      : isKYCStatus(responseUser.kyc_tier)
        ? responseUser.kyc_tier
        : "pending",
    emailVerifiedAt:
      responseUser.emailVerifiedAt ??
      (responseUser.email_verified ? new Date().toISOString() : null),
  };

  // The backend has set the httpOnly session cookie; only a flag is kept here.
  if (token) markAuthSession();
  return authenticatedUser;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const AUTH_STORAGE_KEY = "sp_auth_user";

function subscribeToAuthStorage(onChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", onChange);
  window.addEventListener("scrowpoint-auth-change", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("scrowpoint-auth-change", onChange);
  };
}

function getAuthStorageSnapshot() {
  return typeof window === "undefined"
    ? null
    : window.localStorage.getItem(AUTH_STORAGE_KEY);
}

function getAuthStorageServerSnapshot() {
  return null;
}

export interface AuthProviderProps {
  children: React.ReactNode;
  /** Optional initial user passed down from Server Component layout */
  initialUser?: UserProfile | null;
}

export function AuthProvider({ children, initialUser = null }: AuthProviderProps) {
  const savedUserJson = useSyncExternalStore(
    subscribeToAuthStorage,
    getAuthStorageSnapshot,
    getAuthStorageServerSnapshot
  );
  const [userOverride, setUserOverride] = useState<UserProfile | null | undefined>(
    undefined
  );
  const savedUser = useMemo(() => {
    if (!savedUserJson) return null;
    try {
      const parsed: unknown = JSON.parse(savedUserJson);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "id" in parsed &&
        "email" in parsed &&
        "name" in parsed &&
        "role" in parsed &&
        "kycStatus" in parsed
      ) {
        return parsed as UserProfile;
      }
      console.error("The saved authentication session has an invalid shape.");
    } catch (error) {
      console.error("Unable to restore the saved authentication session.", error);
    }
    return null;
  }, [savedUserJson]);
  const user = initialUser ?? (userOverride !== undefined ? userOverride : savedUser);

  const [isLoading, setIsLoading] = useState<boolean>(false);

  const setUser = useCallback((nextUser: UserProfile | null) => {
    setUserOverride(nextUser);
    if (typeof window === "undefined") return;
    if (nextUser) {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextUser));
      const secure = window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = `sp_session=1; Path=/; Max-Age=604800; SameSite=Lax${secure}`;
    } else {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
      document.cookie = "sp_session=; Path=/; Max-Age=0; SameSite=Lax";
    }
    window.dispatchEvent(new Event("scrowpoint-auth-change"));
  }, []);

  // Re-reads the signed-in user from the backend (with the session cookie), so
  // things that change server-side, like KYC status, show up without a new
  // sign-in.
  const fetchCurrentUser = useCallback(async () => {
    if (!hasAuthSession()) return;
    try {
      setIsLoading(true);
      const res = await authApi.getMe();
      if (res.status === 401) {
        // The server no longer has this session (signed out elsewhere,
        // expired, or replaced): stop showing the saved account.
        clearAuthSession();
        setUser(null);
        return;
      }
      if (!res.ok || !res.data?.id) return;
      const fresh = res.data;
      let saved: Partial<UserProfile> = {};
      try {
        saved = JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) || "{}");
      } catch {
        saved = {};
      }
      if (saved.id && saved.id !== fresh.id) saved = {};
      setUser({
        ...(saved as UserProfile),
        id: fresh.id,
        email: fresh.email,
        name: fresh.name ?? fresh.full_name ?? saved.name ?? fresh.email,
        role: normalizeRole(fresh.role),
        phone: fresh.phone ?? saved.phone,
        kycStatus: isKYCStatus(fresh.kycStatus)
          ? fresh.kycStatus
          : isKYCStatus(fresh.kyc_tier)
            ? fresh.kyc_tier
            : saved.kycStatus ?? "pending",
        // The server is the only source of truth: it leaves the field out when
        // the email isn't verified, so never fall back to an old local value.
        emailVerifiedAt: fresh.emailVerifiedAt ?? null,
        // Saved on the server too, so the same picture shows on every device.
        avatarUrl: fresh.avatarUrl || undefined,
      });
    } catch (error) {
      console.error("Unable to refresh the authenticated user.", error);
    } finally {
      setIsLoading(false);
    }
  }, [setUser]);

  // Refresh on load and whenever the tab regains focus.
  useEffect(() => {
    const first = window.setTimeout(() => void fetchCurrentUser(), 0);
    const onFocus = () => void fetchCurrentUser();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener("focus", onFocus);
    };
  }, [fetchCurrentUser]);

  const login = useCallback(
    (
      email = "chidi.okafor@scrowpoint.com",
      name = "Chidi Okafor",
      role: UserRole = "seller",
      profile: Partial<Omit<UserProfile, "id" | "email" | "name" | "role">> = {}
    ) => {
      const newUser: UserProfile = {
        ...DEFAULT_DEMO_USER,
        ...profile,
        id: `usr-${Date.now().toString(36)}`,
        email,
        name,
        role,
      };
      setUser(newUser);
    },
    [setUser]
  );

  const oauthLogin = useCallback(
    async (
      provider: OAuthProviderType,
      profile: {
        email: string;
        name: string;
        providerUid: string;
        role?: UserRole;
        avatarUrl?: string;
        termsAccepted?: boolean;
      }
    ) => {
      const result = await authApi.oauth(provider, profile);
      const authenticatedUser = completeSignIn(result, profile.name);
      setUser(authenticatedUser);
      return authenticatedUser;
    },
    [setUser]
  );

  const googleLogin = useCallback(
    async (credential: string, termsAccepted = false, inviteCode?: string) => {
      const result = await authApi.googleLogin({ credential, termsAccepted, inviteCode });
      const authenticatedUser = completeSignIn(result, "");
      setUser(authenticatedUser);
      return authenticatedUser;
    },
    [setUser]
  );

  const facebookLogin = useCallback(
    async (accessToken: string, termsAccepted = false, inviteCode?: string) => {
      const result = await authApi.facebookLogin({ accessToken, termsAccepted, inviteCode });
      const authenticatedUser = completeSignIn(result, "");
      setUser(authenticatedUser);
      return authenticatedUser;
    },
    [setUser]
  );

  const completeMfaLogin = useCallback(
    async (mfaToken: string, code: string) => {
      const result = await authApi.completeMfaLogin(mfaToken, code);
      const authenticatedUser = completeSignIn(result, "");
      setUser(authenticatedUser);
      return authenticatedUser;
    },
    [setUser]
  );

  const verifyEmailToken = useCallback(async (token: string) => {
    const result = await authApi.verifyEmail({ token });
    if (!result.ok) throw new Error(result.error || "Email verification failed.");
    if (user) {
      setUser({ ...user, emailVerifiedAt: new Date().toISOString() });
    }
  }, [setUser, user]);

  const resendVerificationEmail = useCallback(async () => {
    const result = await authApi.resendVerification();
    if (!result.ok) throw new Error(result.error || "Unable to resend verification.");
    return result.data?.verificationCodePreview ?? null;
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    const result = await authApi.requestPasswordReset({ email });
    if (!result.ok) throw new Error(result.error || "Unable to request a password reset.");
    return result.data?.resetTokenPreview ?? null;
  }, []);

  const resetPasswordWithToken = useCallback(
    async (token: string, newPassword: string) => {
      const result = await authApi.resetPassword({ token, newPassword });
      if (!result.ok) throw new Error(result.error || "Unable to reset the password.");
      // The server has signed this account out everywhere; drop any local
      // signed-in state so the page doesn't show a session that no longer exists.
      setUser(null);
      clearAuthSession();
    },
    [setUser]
  );

  const logout = useCallback(async () => {
    // The backend revokes the session in the httpOnly cookie and clears it.
    try {
      if (hasAuthSession()) {
        await fetch("/api/auth/logout", {
          method: "POST",
          credentials: "same-origin",
          headers: { ...CLIENT_HEADERS },
        });
      }
    } catch {
      // Ignore network errors; local sign-out still happens.
    } finally {
      setUser(null);
      clearAuthSession();
      // Always go to the sign-in page, on every screen size, with a full
      // navigation so no account data stays on screen or in memory.
      if (typeof window !== "undefined" && window.location.pathname !== "/login") {
        window.location.replace("/login");
      }
    }
  }, [setUser]);

  const value = useMemo<AuthContextValue>(() => {
    const userId = user?.id ?? null;
    const role = user?.role ?? null;
    const kycTier = user?.kycStatus ?? null;
    const isAuthenticated = Boolean(user && user.id);
    const isAdmin = role === "admin";
    const isMediator = role === "mediator" || role === "senior_mediator";
    const isSeniorMediator = role === "senior_mediator";
    const isSupport = role === "support";
    const isStaff = isAdmin || isMediator || isSupport;
    const isKYCVerified = kycTier === "approved";

    return {
      user,
      userId,
      role,
      kycTier,
      isLoading,
      isAuthenticated,
      isAdmin,
      isStaff,
      isMediator,
      isSeniorMediator,
      isSupport,
      isKYCVerified,
      refreshUser: fetchCurrentUser,
      setUser,
      login,
      oauthLogin,
      googleLogin,
      facebookLogin,
      completeMfaLogin,
      verifyEmailToken,
      resendVerificationEmail,
      requestPasswordReset,
      resetPasswordWithToken,
      logout,
    };
  }, [
    user,
    isLoading,
    fetchCurrentUser,
    login,
    oauthLogin,
    googleLogin,
    facebookLogin,
    completeMfaLogin,
    verifyEmailToken,
    resendVerificationEmail,
    requestPasswordReset,
    resetPasswordWithToken,
    setUser,
    logout,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an <AuthProvider>");
  }
  return context;
}

export default AuthContext;
