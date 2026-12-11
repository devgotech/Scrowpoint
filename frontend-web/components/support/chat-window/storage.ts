import type { SupportMessageDTO } from "@/lib/api";

export const SUPPORT_EMAIL = "support@scrowpoint.com";
const SESSION_KEY_PREFIX = "sp_support_session_id:";
/** This device's earlier chats for an owner, newest first. */
const HISTORY_KEY_PREFIX = "sp_support_sessions:";
const MAX_KEPT_CHATS = 20;
/** Used before conversations were kept per account; no longer read. */
const LEGACY_SESSION_KEY = "sp_support_session_id";
const VALID_SESSION = /^[A-Za-z0-9_-]{24,128}$/;
/** How often an open chat checks for staff replies (only while the tab is visible). */
export const POLL_MS = 4000;

export interface ChatMessage {
  id: string;
  sender: "agent" | "user";
  senderName?: string;
  text: string;
  time: string;
  failed?: boolean;
}

/**
 * The conversation key for this account (or "guest") on this device. It is
 * private: together with the account, it is what lets someone read the chat,
 * so it must be random. fresh replaces it, starting a new conversation.
 */
export function supportSessionId(owner: string, fresh = false): string {
  if (typeof window === "undefined") return "";
  const key = SESSION_KEY_PREFIX + owner;
  try {
    window.localStorage.removeItem(LEGACY_SESSION_KEY);
    const existing = window.localStorage.getItem(key);
    if (!fresh && existing && VALID_SESSION.test(existing)) return existing;
    const generated = `sp-sup-${window.crypto.randomUUID()}`;
    window.localStorage.setItem(key, generated);
    return generated;
  } catch {
    return `sp-sup-${window.crypto.randomUUID()}`;
  }
}

export function keptSessions(owner: string): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(HISTORY_KEY_PREFIX + owner) || "[]");
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && VALID_SESSION.test(id)) : [];
  } catch {
    return [];
  }
}

/** Remembers a chat on this device so it shows in "Your chats". */
export function keepSession(owner: string, sessionId: string) {
  if (!VALID_SESSION.test(sessionId)) return;
  try {
    const next = [sessionId, ...keptSessions(owner).filter((id) => id !== sessionId)].slice(0, MAX_KEPT_CHATS);
    window.localStorage.setItem(HISTORY_KEY_PREFIX + owner, JSON.stringify(next));
  } catch {
    /* storage unavailable: the account's chats still list from the server */
  }
}

/** Makes an earlier chat the current one on this device. */
export function rememberCurrentSession(owner: string, sessionId: string) {
  try {
    window.localStorage.setItem(SESSION_KEY_PREFIX + owner, sessionId);
  } catch {
    /* ignore */
  }
}

export function chatStatusLabel(status: string) {
  if (status === "closed") return "Ended";
  if (status === "answered") return "Replied";
  return "Open";
}

export function shortDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit", hour12: true })
    : d.toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

export function toChatMessage(m: SupportMessageDTO): ChatMessage {
  return {
    id: m.id,
    sender: m.sender === "user" ? "user" : "agent",
    senderName: m.sender === "agent" ? m.senderName : undefined,
    text: m.text,
    time: m.time || "",
  };
}

export const WELCOME: ChatMessage = {
  id: "welcome",
  sender: "agent",
  senderName: "Scrowpoint Support",
  text: "Hi! Tell us what you need help with. Our support team reads every message and replies here.",
  time: "",
};
