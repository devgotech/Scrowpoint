"use client";

import React, { useEffect, useState } from "react";
import { authApi } from "@/lib/api";

/**
 * Real Facebook Login button (Facebook JavaScript SDK).
 *
 * Fetches the app ID from `GET /api/auth/oauth/facebook/config`, loads the SDK,
 * and on click opens Facebook's login popup asking for `email`. The resulting
 * user access token goes to `POST /api/auth/oauth/facebook`, where the backend
 * verifies it with the Graph API.
 *
 * If Facebook sign-in isn't configured on the backend, `fallback` is rendered.
 */

interface FacebookAuthResponse {
  accessToken: string;
  userID: string;
}

interface FacebookSDK {
  init: (params: { appId: string; version: string; cookie?: boolean; xfbml?: boolean }) => void;
  login: (
    callback: (response: { status: string; authResponse?: FacebookAuthResponse | null }) => void,
    options?: { scope?: string; auth_type?: "rerequest" }
  ) => void;
}

declare global {
  interface Window {
    FB?: FacebookSDK;
    fbAsyncInit?: () => void;
  }
}

const FB_SDK_SRC = "https://connect.facebook.net/en_US/sdk.js";
let sdkLoader: Promise<FacebookSDK> | null = null;
let initializedAppId: string | null = null;

function loadFacebookSDK(appId: string, version: string): Promise<FacebookSDK> {
  const init = (fb: FacebookSDK) => {
    if (initializedAppId !== appId) {
      fb.init({ appId, version, cookie: false, xfbml: false });
      initializedAppId = appId;
    }
    return fb;
  };
  if (window.FB) return Promise.resolve(init(window.FB));
  if (sdkLoader) return sdkLoader.then(init);

  sdkLoader = new Promise<FacebookSDK>((resolve, reject) => {
    window.fbAsyncInit = () => {
      if (window.FB) resolve(window.FB);
      else reject(new Error("Facebook SDK did not initialise"));
    };
    const script = document.createElement("script");
    script.src = FB_SDK_SRC;
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => reject(new Error("Could not load the Facebook SDK"));
    document.head.appendChild(script);
  }).catch((err) => {
    sdkLoader = null; // allow a retry on the next mount
    throw err;
  });
  return sdkLoader.then(init);
}

type Status = "loading" | "ready" | "unavailable";

export interface FacebookSignInButtonProps {
  disabled?: boolean;
  onAccessToken: (accessToken: string) => void;
  onError?: (message: string) => void;
  /** Button contents (logo and label). */
  children: React.ReactNode;
  className?: string;
  /** Rendered when Facebook sign-in isn't configured or can't load. */
  fallback?: React.ReactNode;
  /** Told whether Facebook sign-in can be shown once that's known. */
  onAvailabilityChange?: (available: boolean) => void;
}

export function FacebookSignInButton({
  disabled,
  onAccessToken,
  onError,
  children,
  className,
  fallback = null,
  onAvailabilityChange,
}: FacebookSignInButtonProps) {
  const [status, setStatus] = useState<Status>("loading");
  useEffect(() => {
    if (status !== "loading") onAvailabilityChange?.(status === "ready");
  }, [status, onAvailabilityChange]);
  const [sdk, setSdk] = useState<FacebookSDK | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const config = await authApi.facebookConfig();
      if (cancelled) return;
      if (!config.ok || !config.data?.appId) {
        setStatus("unavailable");
        return;
      }
      try {
        const fb = await loadFacebookSDK(config.data.appId, config.data.graphVersion);
        if (cancelled) return;
        setSdk(fb);
        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("unavailable");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (status === "unavailable") return <>{fallback}</>;

  return (
    <button
      type="button"
      className={className}
      disabled={disabled || status !== "ready"}
      aria-busy={status === "loading"}
      onClick={() => {
        // Must run synchronously in the click so the popup isn't blocked.
        sdk?.login(
          (response) => {
            const token = response.authResponse?.accessToken;
            if (response.status === "connected" && token) onAccessToken(token);
            else onError?.("Facebook sign-in was cancelled.");
          },
          { scope: "public_profile,email", auth_type: "rerequest" }
        );
      }}
    >
      {children}
    </button>
  );
}
