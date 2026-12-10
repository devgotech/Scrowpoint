"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import {
  NotificationFeed,
  type NotificationItem,
} from "@/components/notifications/NotificationFeed";
import { activityApi, notificationLink, type ActivityNotificationDTO } from "@/lib/api";
import { announceActivityChanged } from "@/components/providers/useAccountActivity";

/** The feed's icon for a notification's trigger event. */
function feedType(trigger = ""): NotificationItem["type"] {
  if (trigger === "order_message") return "MESSAGE";
  if (trigger.startsWith("payout") || trigger === "order_released" || trigger === "order_refunded") return "PAYOUT";
  if (trigger.includes("dispute")) return "DISPUTE";
  if (trigger === "order_shipped") return "SHIPPED";
  if (trigger === "order_delivered" || trigger === "order_inspection_ending") return "INSPECTION_ALERT";
  if (trigger === "order_funded") return "ESCROW_LOCKED";
  return "GENERAL";
}

/** "5m ago" style label. */
function timeAgo(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function toFeedItem(n: ActivityNotificationDTO): NotificationItem {
  return {
    id: n.id,
    type: feedType(n.triggerEvent),
    title: n.title,
    message: n.message,
    timestamp: timeAgo(n.createdAt),
    isRead: n.isRead,
    linkHref: notificationLink(n),
  };
}

/**
 * Screen: Global Notifications Center (Phase 5 §2)
 * Route: app/(protected)/notifications/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Deep Carbon Ink (#111113)
 */

export interface NotificationsPageProps {
  onNavigateHome?: () => void;
  onNavigateOrder?: (orderNumber: string) => void;
}

export default function NotificationsPage({
  onNavigateHome,
  onNavigateOrder,
}: NotificationsPageProps) {
  const router = useRouter();
  const [items, setItems] = React.useState<NotificationItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  // Bumped by "Try again" to refetch.
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let mounted = true;
    activityApi.notifications().then((res) => {
      if (!mounted) return;
      if (!res.ok || !res.data) {
        setLoadFailed(true);
      } else {
        setLoadFailed(false);
        setItems(res.data.map(toFeedItem));
      }
      setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, [attempt]);

  const retry = () => {
    setLoading(true);
    setLoadFailed(false);
    setAttempt((n) => n + 1);
  };

  const markAllRead = () => {
    const before = items;
    setActionError(null);
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    void activityApi.markAllNotificationsRead().then((res) => {
      if (!res.ok) {
        // The server didn't save it, so put the unread marks back.
        setItems(before);
        setActionError("We couldn't mark your notifications as read. Please try again.");
        return;
      }
      announceActivityChanged();
    });
  };

  const handleSelectNotification = (notification: NotificationItem) => {
    if (!notification.isRead) {
      setItems((prev) => prev.map((n) => (n.id === notification.id ? { ...n, isRead: true } : n)));
      // The bell's count drops once the server has it.
      void activityApi.markNotificationRead(notification.id).then(announceActivityChanged);
    }
    if (notification.orderNumber && onNavigateOrder) {
      onNavigateOrder(notification.orderNumber);
      return;
    }
    const destination = notification.linkHref;
    if (destination?.startsWith("/") && !destination.startsWith("//")) {
      router.push(destination);
      return;
    }
    if (notification.orderNumber) {
      router.push(`/escrow/${encodeURIComponent(notification.orderNumber)}`);
    }
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[920px] px-4 sm:px-8 space-y-8">
          <div className="pb-6 border-b border-ink-faint">
            <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em] mb-2">
              <Link
                href="/marketplace"
                onClick={onNavigateHome}
                className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Marketplace</span>
              </Link>
              <span aria-hidden="true" className="text-ink/25">
                /
              </span>
              <span className="font-bold text-ink">Notifications</span>
            </div>
            <h1 className="font-primary text-3xl sm:text-4xl font-bold tracking-[-0.04em] text-ink uppercase">
              ESCROW &amp; SECURITY ALERTS
              <span className="text-accent-orange">.</span>
            </h1>
            <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
              Updates on your trades: payments held, gadgets sent, your
              48 hours to check, and disputes.
            </p>
          </div>

          {actionError && (
            <p role="alert" className="text-sm font-semibold text-state-error-strong">
              {actionError}
            </p>
          )}

          {loadFailed ? (
            <div
              role="alert"
              className="border border-state-error/30 bg-state-error/10 rounded-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <span className="text-sm font-semibold text-state-error-strong">
                We couldn&apos;t load your notifications. Check your connection and try again.
              </span>
              <button
                type="button"
                onClick={retry}
                className="self-start sm:self-auto rounded-full bg-ink text-white px-4 py-1.5 font-mono text-caption font-bold uppercase tracking-wider hover:bg-accent-orange transition-colors"
              >
                Try again
              </button>
            </div>
          ) : (
            <NotificationFeed
              notifications={items}
              loading={loading}
              onSelectNotification={handleSelectNotification}
              onMarkAllRead={markAllRead}
            />
          )}
        </div>
      </main>

      {/* Strategy 3: Compact Utility Bar for Feed/Notification Workspace */}
      <DashboardUtilityBar />
    </div>
  );
}
