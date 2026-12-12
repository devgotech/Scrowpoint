"use client";

import React, { useEffect, useRef, useState } from "react";
import { authApi } from "@/lib/api";
import { useResolvedTheme } from "@/components/theme/useResolvedTheme";

/**
 * Real "Sign in with Google" button (Google Identity Services).
 *
 * Fetches the web client ID from `GET /api/auth/oauth/google/config`, loads
 * Google's script, and renders Google's own button. When the user picks an
 * account, Google hands back an ID token (`credential`) which the caller posts
 * to `POST /api/auth/oauth/google`, where the backend verifies it.
 *
 * If Google sign-in isn't configured on the backend, `fallback` is rendered.
 */

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    ux_mode?: "popup" | "redirect";
    cancel_on_tap_outside?: boolean;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      type?: "standard" | "icon";
      theme?: "outline" | "filled_blue" | "filled_black";
      size?: "large" | "medium" | "small";
      text?: "signin_with" | "signup_with" | "continue_with" | "signin";
      shape?: "rectangular" | "pill" | "circle" | "square";
      logo_alignment?: "left" | "center";
      width?: number;
    }
  ) => void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

const GSI_SRC = "https://accounts.google.com/gsi/client";
let gsiLoader: Promise<GoogleAccountsId> | null = null;

function loadGoogleIdentity(): Promise<GoogleAccountsId> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (gsiLoader) return gsiLoader;

  gsiLoader = new Promise<GoogleAccountsId>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GSI_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const id = window.google?.accounts?.id;
      if (id) resolve(id);
      else reject(new Error("Google Identity Services did not initialise"));
    };
    script.onerror = () => reject(new Error("Could not load Google Identity Services"));
    document.head.appendChild(script);
  }).catch((err) => {
    gsiLoader = null; // allow a retry on the next mount
    throw err;
  });
  return gsiLoader;
}

type Status = "loading" | "ready" | "unavailable";

export interface GoogleSignInButtonProps {
  /** link: Settings, linking Google to the signed-in account. */
  mode: "login" | "register" | "link";
  disabled?: boolean;
  onCredential: (credential: string) => void;
  onError?: (message: string) => void;
  /** Rendered when Google sign-in isn't configured or can't load. */
  fallback?: React.ReactNode;
  className?: string;
  /** Told whether Google sign-in can be shown once that's known. */
  onAvailabilityChange?: (available: boolean) => void;
}

export function GoogleSignInButton({
  mode,
  disabled,
  onCredential,
  onError,
  fallback = null,
  className,
  onAvailabilityChange,
}: GoogleSignInButtonProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>("loading");
  // Google draws the button itself, so its style can't follow the CSS: redraw
  // it in Google's dark style whenever the page turns dark (and back).
  const dark = useResolvedTheme() === "dark";
  useEffect(() => {
    if (status !== "loading") onAvailabilityChange?.(status === "ready");
  }, [status, onAvailabilityChange]);

  // Google keeps the callback from initialize(), so route through refs to
  // always call the latest handlers (e.g. after the terms box is ticked).
  const onCredentialRef = useRef(onCredential);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onCredentialRef.current = onCredential;
    onErrorRef.current = onError;
  });

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const config = await authApi.googleConfig();
      if (cancelled) return;
      if (!config.ok || !config.data?.clientId) {
        setStatus("unavailable");
        return;
      }

      let gsi: GoogleAccountsId;
      try {
        gsi = await loadGoogleIdentity();
      } catch {
        if (!cancelled) setStatus("unavailable");
        return;
      }
      if (cancelled || !containerRef.current) return;

      gsi.initialize({
        client_id: config.data.clientId,
        ux_mode: "popup",
        cancel_on_tap_outside: true,
        callback: (response) => {
          if (response.credential) onCredentialRef.current(response.credential);
          else onErrorRef.current?.("Google did not return a sign-in credential.");
        },
      });

      const width = Math.min(Math.max(containerRef.current.offsetWidth, 200), 400);
      containerRef.current.innerHTML = "";
      gsi.renderButton(containerRef.current, {
        type: "standard",
        theme: dark ? "filled_black" : "outline",
        size: "large",
        text: mode === "login" ? "signin_with" : mode === "link" ? "continue_with" : "signup_with",
        shape: "rectangular",
        logo_alignment: "center",
        width,
      });
      setStatus("ready");
    })();

    return () => {
      cancelled = true;
    };
  }, [mode, dark]);

  if (status === "unavailable") return <>{fallback}</>;

  return (
    <div
      className={className}
      aria-busy={status === "loading"}
      style={disabled ? { pointerEvents: "none", opacity: 0.5 } : undefined}
    >
      <div ref={containerRef} className="flex h-11 w-full items-center justify-center" />
    </div>
  );
}
