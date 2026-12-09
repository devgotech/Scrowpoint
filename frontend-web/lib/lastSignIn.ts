/**
 * Remembers how this browser last signed in (email and password, Google or
 * Facebook) so the sign-in page can mark that option "Last used". Only the
 * method is stored, never the email address, and it stays after signing out:
 * that is when it's needed.
 */

export type SignInMethod = "email" | "google" | "facebook";

const KEY = "sp_last_sign_in";
const METHODS: SignInMethod[] = ["email", "google", "facebook"];

export function rememberSignInMethod(method: SignInMethod) {
  try {
    window.localStorage.setItem(KEY, method);
  } catch {
    // Private browsing or storage blocked: the badge just doesn't show.
  }
}

export function lastSignInMethod(): SignInMethod | null {
  try {
    const value = window.localStorage.getItem(KEY);
    return METHODS.includes(value as SignInMethod) ? (value as SignInMethod) : null;
  } catch {
    return null;
  }
}
