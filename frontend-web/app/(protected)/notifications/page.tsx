"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, ChevronRight, Clock, Lock, MessageSquare, ShieldAlert, ShieldCheck, Truck, Wallet } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { MediaPhoto } from "@/components/ui/MediaPhoto";
import { Button } from "@/components/ui/button";
import { PageHeading } from "@/components/ui/page-heading";
import { StatusChip } from "@/components/ui/status-chip";
import { ListSkeleton, LoadError } from "@/components/ui/states";
import { actionChip, needsYou, tradeAction, tradeName, tradePhoto } from "@/components/escrow/tradeAction";
import { useNow } from "@/components/escrow/useEscrowOrder";
import { announceActivityChanged, useAccountActivity, type EscrowTrade } from "@/components/providers/useAccountActivity";
import type { NextAction } from "@/components/escrow/nextAction";
import { activityApi, notificationLink, type ActivityNotificationDTO } from "@/lib/api";
import { mediaImageUrl } from "@/lib/mediaUrl";
import { cn } from "@/lib/utils";

/**
 * Route: /notifications (R13, context_docs/17_ui_redesign.md).
 *
 * Updates are grouped by the order they're about, so three messages about
 * one iPhone read as one story. Orders waiting on you come first, under
 * "Needs your action"; account updates (ID checks, payouts set-up) sit last.
 * A failed load says so instead of looking like an empty inbox.
 */

export interface NotificationsPageProps {
  onNavigateHome?: () => void;
  onNavigateOrder?: (orderNumber: string) => void;
}

type Note = {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  isRead: boolean;
  trigger: string;
  link?: string;
  /** The order it's about, when its link is an escrow room. */
  orderId?: string;
};

type TradeGroup = { orderId: string; trade?: EscrowTrade; action?: NextAction; notes: Note[] };

/** How many updates an order shows before "Show all". */
const FOLD_AT = 3;

function toNote(n: ActivityNotificationDTO): Note {
  const link = notificationLink(n);
  const orderId = link?.match(/^\/escrow\/([0-9a-f-]{36})/i)?.[1];
  return {
    id: n.id,
    title: n.title,
    message: n.message,
    createdAt: n.createdAt,
    isRead: n.isRead,
    trigger: n.triggerEvent ?? "",
    link,
    orderId,
  };
}

function NoteIcon({ trigger }: { trigger: string }) {
  const Icon =
    trigger === "order_message"
      ? MessageSquare
      : trigger.includes("dispute")
        ? ShieldAlert
        : trigger.startsWith("payout")
          ? Wallet
          : trigger === "order_released" || trigger === "order_refunded"
            ? ShieldCheck
            : trigger === "order_shipped"
              ? Truck
              : trigger === "order_delivered" || trigger === "order_inspection_ending"
                ? Clock
                : trigger === "order_funded"
                  ? Lock
                  : Bell;
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink">
      <Icon className={cn("size-4", trigger.includes("dispute") && "text-state-error-strong")} aria-hidden="true" />
    </span>
  );
}

/** "now", "5m ago", "3h ago", then "4 Dec". */
function timeAgo(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(at).toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

export default function NotificationsPage({ onNavigateOrder }: NotificationsPageProps) {
  const router = useRouter();
  const activity = useAccountActivity();
  const now = useNow(60_000);
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  // Bumped by "Try again" to refetch.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let mounted = true;
    activityApi.notifications().then((res) => {
      if (!mounted) return;
      if (!res.ok) {
        setLoadFailed(true);
        setNotes((current) => current ?? []);
        return;
      }
      setLoadFailed(false);
      setNotes((res.data ?? []).map(toNote));
    });
    return () => {
      mounted = false;
    };
  }, [attempt]);

  const retry = () => setAttempt((n) => n + 1);

  const all = notes ?? [];
  const unread = all.filter((n) => !n.isRead).length;

  const markAllRead = () => {
    const before = notes;
    setActionError(null);
    setNotes((prev) => prev?.map((n) => ({ ...n, isRead: true })) ?? prev);
    void activityApi.markAllNotificationsRead().then((res) => {
      if (!res.ok) {
        // The server didn't save it, so put the unread marks back.
        setNotes(before);
        setActionError("We couldn't mark your notifications as read. Please try again.");
        return;
      }
      announceActivityChanged();
    });
  };

  const open = (note: Note) => {
    if (!note.isRead) {
      setNotes((prev) => prev?.map((n) => (n.id === note.id ? { ...n, isRead: true } : n)) ?? prev);
      // The bell's count drops once the server has it.
      void activityApi.markNotificationRead(note.id).then(announceActivityChanged);
    }
    if (note.orderId && onNavigateOrder) {
      onNavigateOrder(note.orderId);
      return;
    }
    if (note.link) router.push(note.link);
  };

  // Group by order, newest update first (the API sends newest first).
  const shown = unreadOnly ? all.filter((n) => !n.isRead) : all;
  const byOrder = new Map<string, Note[]>();
  const account: Note[] = [];
  for (const note of shown) {
    if (!note.orderId) {
      account.push(note);
      continue;
    }
    const list = byOrder.get(note.orderId) ?? [];
    list.push(note);
    byOrder.set(note.orderId, list);
  }
  const groups: TradeGroup[] = [...byOrder].map(([orderId, list]) => {
    const trade = activity.trades.find((t) => t.id === orderId);
    return { orderId, trade, action: trade ? tradeAction(trade) : undefined, notes: list };
  });
  const yourTurn = groups.filter((g) => g.action && needsYou(g.action));
  const rest = groups.filter((g) => !(g.action && needsYou(g.action)));

  // Wait for the orders too, so names and "Needs your action" don't pop in.
  const loading = notes === null || !activity.loaded;

  return (
    <div className="flex min-h-screen flex-col bg-paper pb-20 font-secondary text-ink antialiased md:pb-0">
      <Navbar />
      <main className="w-full flex-1 py-8 sm:py-12">
        <div className="mx-auto max-w-3xl space-y-6 px-4 sm:px-8">
          <PageHeading
            title="Notifications"
            description="Updates on your orders, payouts and account, grouped by order."
            actions={
              !loading && all.length > 0 ? (
                <Button variant="secondary" onClick={markAllRead} disabled={unread === 0} leadingIcon={<CheckCheck />}>
                  Mark all read
                </Button>
              ) : undefined
            }
          />

          {actionError && (
            <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
              {actionError}
            </p>
          )}

          {loading ? (
            <ListSkeleton rows={4} />
          ) : loadFailed && all.length === 0 ? (
            <LoadError
              title="We couldn't load your notifications"
              description="Nothing has changed on your orders. Check your connection and try again."
              onRetry={retry}
            />
          ) : all.length === 0 ? (
            <EmptyState
              figure={<StateFigure kind="no-notifications" />}
              title="No notifications yet"
              description="Updates on your orders, payouts and ID check will show here."
              actionLabel="Browse the marketplace"
              actionHref="/marketplace"
            />
          ) : (
            <>
              {loadFailed && (
                <LoadError compact title="We couldn't refresh your notifications" description="These may be out of date." onRetry={retry} />
              )}

              <div className="flex items-center gap-2" role="group" aria-label="Show notifications">
                {[
                  { id: false, label: "All" },
                  { id: true, label: unread > 0 ? `Unread (${unread})` : "Unread" },
                ].map((f) => (
                  <button
                    key={f.label}
                    type="button"
                    aria-pressed={unreadOnly === f.id}
                    onClick={() => setUnreadOnly(f.id)}
                    className={cn(
                      "min-h-11 rounded-full border px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2",
                      unreadOnly === f.id ? "border-ink bg-ink font-semibold text-surface" : "border-ink/20 bg-surface hover:border-ink",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {shown.length === 0 ? (
                <p className="text-sm text-ink-medium">You&apos;re all caught up. Nothing unread.</p>
              ) : (
                <>
                  {yourTurn.length > 0 && (
                    <Section id="needs-action" title="Needs your action" count={yourTurn.length}>
                      {yourTurn.map((g) => (
                        <OrderGroup key={g.orderId} group={g} now={now} onOpen={open} />
                      ))}
                    </Section>
                  )}
                  {rest.length > 0 && (
                    <Section id="orders" title={yourTurn.length > 0 ? "Other orders" : "Your orders"} count={rest.length}>
                      {rest.map((g) => (
                        <OrderGroup key={g.orderId} group={g} now={now} onOpen={open} />
                      ))}
                    </Section>
                  )}
                  {account.length > 0 && (
                    <Section id="account" title="Payouts and your account">
                      <NoteList notes={account} now={now} onOpen={open} />
                    </Section>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function Section({ id, title, count, children }: { id: string; title: string; count?: number; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="flex items-center gap-2 text-base font-semibold">
        {title}
        {count !== undefined && <span className="text-ink-medium tabular-nums">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

/** One order: what it is and what happens next, then its updates. */
function OrderGroup({ group, now, onOpen }: { group: TradeGroup; now: number; onOpen: (n: Note) => void }) {
  const { trade, action, orderId } = group;
  const photo = trade ? tradePhoto(trade) : undefined;
  const chip = action ? actionChip(action) : null;
  const name = trade ? tradeName(trade) : `Order ${orderId.slice(0, 8).toUpperCase()}`;

  return (
    <div className="overflow-hidden rounded-card border border-ink/15 bg-surface">
      <Link
        href={`/escrow/${encodeURIComponent(orderId)}`}
        className="flex items-center gap-3 border-b border-ink/10 bg-paper/60 p-4 transition-colors hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink sm:gap-4"
      >
        <div className="size-12 shrink-0 overflow-hidden rounded-ui border border-ink/10 bg-surface-muted">
          {photo && (
            <MediaPhoto src={mediaImageUrl(photo, 120)} widths={[96, 192]} sizes="48px" alt="" className="size-full object-cover" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="line-clamp-2 text-base font-semibold">{name}</p>
          {action && <p className="text-sm text-ink-medium">{action.title}</p>}
          {chip && (
            <StatusChip tone={chip.tone} icon={chip.icon} size="sm">
              {chip.label}
            </StatusChip>
          )}
        </div>
        <span className="hidden text-sm font-medium sm:inline">Open order</span>
        <ChevronRight className="size-5 shrink-0 text-ink-medium" aria-hidden="true" />
      </Link>
      <NoteList notes={group.notes} now={now} onOpen={onOpen} bare />
    </div>
  );
}

function NoteList({ notes, now, onOpen, bare = false }: { notes: Note[]; now: number; onOpen: (n: Note) => void; bare?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? notes : notes.slice(0, FOLD_AT);
  const hidden = notes.length - visible.length;

  return (
    <div className={cn(!bare && "overflow-hidden rounded-card border border-ink/15 bg-surface")}>
      <ul className="divide-y divide-ink/10">
        {visible.map((n) => (
          <li key={n.id}>
            <NoteRow note={n} now={now} onOpen={onOpen} />
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex min-h-11 w-full items-center justify-center border-t border-ink/10 px-4 text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink"
        >
          Show {hidden} earlier {hidden === 1 ? "update" : "updates"}
        </button>
      )}
    </div>
  );
}

function NoteRow({ note, now, onOpen }: { note: Note; now: number; onOpen: (n: Note) => void }) {
  const body = (
    <>
      <NoteIcon trigger={note.trigger} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <p className={cn("text-sm sm:text-base", note.isRead ? "font-medium" : "font-semibold")}>
            {!note.isRead && (
              <>
                <span className="mr-2 inline-block size-2 rounded-full bg-accent-orange align-middle" aria-hidden="true" />
                <span className="sr-only">Unread: </span>
              </>
            )}
            {note.title}
          </p>
          <time dateTime={note.createdAt} className="shrink-0 text-xs text-ink-medium tabular-nums">
            {timeAgo(note.createdAt, now)}
          </time>
        </div>
        <p className="mt-0.5 text-sm text-ink-medium">{note.message}</p>
      </div>
    </>
  );
  const rowClass = cn(
    "flex w-full items-start gap-3 p-4 text-left",
    !note.isRead && "bg-accent-orange/[0.04]",
  );

  // Updates with nowhere to go are plain text, not dead buttons.
  if (!note.link) {
    return <div className={rowClass}>{body}</div>;
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(note)}
      className={cn(rowClass, "transition-colors hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink")}
    >
      {body}
    </button>
  );
}
