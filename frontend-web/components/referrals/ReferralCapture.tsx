"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/providers/AuthContext";
import { referralApi } from "@/lib/api";

/** Fired after a claim succeeds, so anything showing the founding status reloads it. */
export const REFERRAL_CLAIMED_EVENT = "scrowpoint-referral-claimed";

const STORE_KEY = "sp-referral-codes";
const CHECKED_KEY = "sp-referral-checked";
// Codes older than this are dropped: the backend only accepts a referral in an
// account's first 7 days anyway.
const KEEP_FOR_MS = 14 * 24 * 60 * 60 * 1000;
const CODE = /^[A-Za-z0-9-]{4,40}$/;

type Stored = { invite?: string; ref?: string; savedAt: number };

function readStored(): Stored | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    if (!parsed.savedAt || Date.now() - parsed.savedAt > KEEP_FOR_MS) {
      localStorage.removeItem(STORE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * The founding invite code this visitor arrived with (from the current link
 * or kept from an earlier page), for sign-up while sign-ups are invite-only.
 */
export function pendingInviteCode(): string | undefined {
  try {
    const fromLink = new URLSearchParams(window.location.search).get("invite")?.trim();
    if (fromLink && CODE.test(fromLink)) return fromLink;
    return readStored()?.invite;
  } catch {
    return undefined;
  }
}

/** The friend's code kept for this visitor, from a ?ref= link or typed in at sign-up. */
export function pendingFriendCode(): string | undefined {
  return readStored()?.ref;
}

/**
 * Keeps a friend's code typed in at sign-up, so it's claimed as soon as the
 * account exists (the same way as a ?ref= link). Returns false if the code
 * isn't the right shape. An empty code clears a typed one.
 */
export function saveFriendCode(code: string): boolean {
  const ref = code.trim();
  if (ref && !CODE.test(ref)) return false;
  try {
    const prev = readStored();
    const next: Stored = { invite: prev?.invite, ref: ref || undefined, savedAt: Date.now() };
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: nothing to keep */
  }
  return true;
}

/**
 * Keeps ?invite= (founding invite) and ?ref= (a friend's link) from whatever
 * page someone lands on, then, once they're signed in, sends them to the
 * backend so the account is linked to its founding place and referrer. Also
 * runs once per visit without codes, so an invited waitlist email that signed
 * up with Google is still linked. Renders nothing.
 */
export function ReferralCapture() {
  const { user, isAuthenticated } = useAuth();
  const userId = user?.id;

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const invite = params.get("invite")?.trim();
      const ref = params.get("ref")?.trim();
      // The waitlist page uses ?ref= for its own sign-ups; keep it there too,
      // so a friend who joins the waitlist and later signs up still counts.
      if ((invite && CODE.test(invite)) || (ref && CODE.test(ref))) {
        const prev = readStored();
        const next: Stored = {
          invite: invite && CODE.test(invite) ? invite : prev?.invite,
          ref: ref && CODE.test(ref) ? ref : prev?.ref,
          savedAt: Date.now(),
        };
        localStorage.setItem(STORE_KEY, JSON.stringify(next));
      }
    } catch {
      // Storage can be unavailable (private mode); the email match still works.
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !userId) return;
    const stored = readStored();
    let checked = false;
    try {
      checked = sessionStorage.getItem(CHECKED_KEY) === userId;
    } catch {
      /* ignore */
    }
    if (checked && !stored) return;

    let cancelled = false;
    void referralApi.claim({ invite: stored?.invite, ref: stored?.ref }).then((res) => {
      if (res.ok) window.dispatchEvent(new Event(REFERRAL_CLAIMED_EVENT));
      if (cancelled) return;
      try {
        sessionStorage.setItem(CHECKED_KEY, userId);
        // A rejected code won't start working on a retry, so drop it either way,
        // unless the request never reached the server.
        if (res.ok || (res.status && res.status < 500)) localStorage.removeItem(STORE_KEY);
      } catch {
        /* ignore */
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, userId]);

  return null;
}
