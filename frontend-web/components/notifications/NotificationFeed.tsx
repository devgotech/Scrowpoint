"use client";

import React, { useState } from "react";
import { ArrowRight, Bell, Clock, Lock, MessageSquare, ShieldAlert, ShieldCheck, Truck } from "lucide-react";
import { cn } from "@/lib/utils";
import { StateFigure } from "@/components/empty-states/StateFigure";

/**
 * NotificationFeed Component (Phase 5 §2 - Global Notifications Center)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Renders real-time escrow milestone alerts, shipping tracking updates, and dispute notices.
 * - Token Compliance: 8px container radius, 4px badges, Geist Mono timestamps.
 */

export interface NotificationItem {
  id: string;
  type: "ESCROW_LOCKED" | "SHIPPED" | "INSPECTION_ALERT" | "DISPUTE" | "PAYOUT" | "MESSAGE" | "GENERAL";
  title: string;
  message: string;
  orderNumber?: string;
  timestamp: string;
  isRead: boolean;
  linkHref?: string;
}

/** Example notifications for the component sandbox only. */
export const SAMPLE_NOTIFICATIONS: NotificationItem[] = [
  {
    id: "notif-1",
    type: "INSPECTION_ALERT",
    title: "48-Hour Hardware Inspection Active",
    message: "Your iPhone 14 Pro Max has arrived. You have 14h 20m left to check it.",
    orderNumber: "SP-ORD-9421",
    timestamp: "2h ago",
    isRead: false,
    linkHref: "/escrow/SP-ORD-9421",
  },
  {
    id: "notif-2",
    type: "ESCROW_LOCKED",
    title: "₦850,000 held in escrow",
    message: "The buyer's payment for your iPhone 14 Pro Max is held in escrow. You can send it now.",
    orderNumber: "SP-ORD-9421",
    timestamp: "Yesterday",
    isRead: true,
    linkHref: "/escrow/SP-ORD-9421",
  },
  {
    id: "notif-3",
    type: "SHIPPED",
    title: "Waybill Generated & Tracked",
    message: "Sent with GIG Logistics, tracking #GIG-948102-LOS.",
    orderNumber: "SP-ORD-9421",
    timestamp: "Yesterday",
    isRead: true,
    linkHref: "/escrow/SP-ORD-9421",
  },
  {
    id: "notif-4",
    type: "PAYOUT",
    title: "₦320,000 Settled to GTBank",
    message: "Buyer approved Google Pixel 7 Pro. NIP settlement transferred to your linked bank account.",
    orderNumber: "SP-ORD-8210",
    timestamp: "3 days ago",
    isRead: true,
    linkHref: "/seller/wallet",
  },
];

export interface NotificationFeedProps {
  notifications?: NotificationItem[];
  onSelectNotification?: (item: NotificationItem) => void;
  /** Called after "Mark all read" marks them read here. */
  onMarkAllRead?: () => void;
  /** Shown instead of the list while the first load is under way. */
  loading?: boolean;
  className?: string;
}

export function NotificationFeed({
  notifications = [],
  onSelectNotification,
  onMarkAllRead,
  loading = false,
  className,
}: NotificationFeedProps) {
  const [filter, setFilter] = useState<"all" | "unread">("all");
  // Read here: "Mark all read" until new notifications arrive.
  const [allReadAt, setAllReadAt] = useState<NotificationItem[] | null>(null);
  const items =
    allReadAt === notifications
      ? notifications.map((item) => ({ ...item, isRead: true }))
      : notifications;

  const filteredItems = items.filter((item) => (filter === "unread" ? !item.isRead : true));
  const unreadCount = items.filter((item) => !item.isRead).length;

  const markAllRead = () => {
    setAllReadAt(notifications);
    onMarkAllRead?.();
  };

  const getIcon = (type: NotificationItem["type"]) => {
    switch (type) {
      case "INSPECTION_ALERT":
        return <Clock className="h-4 w-4 text-state-warning" />;
      case "ESCROW_LOCKED":
        return <Lock className="h-4 w-4 text-trust" />;
      case "SHIPPED":
        return <Truck className="h-4 w-4 text-ink" />;
      case "PAYOUT":
        return <ShieldCheck className="h-4 w-4 text-trust" />;
      case "DISPUTE":
        return <ShieldAlert className="h-4 w-4 text-state-error" />;
      case "MESSAGE":
        return <MessageSquare className="h-4 w-4 text-accent-orange" />;
      default:
        return <Bell className="h-4 w-4 text-ink/70" />;
    }
  };

  return (
    <div
      className={cn(
        "border border-ink-faint bg-surface overflow-hidden rounded-card",
        className
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-ink-faint bg-paper">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-ink" />
          <h3 className="font-primary text-sm font-bold text-ink tracking-[-0.02em]">
            Notification Activity
          </h3>
          {!loading && unreadCount > 0 && (
            <span className="font-mono text-caption font-bold text-white bg-accent-orange px-1.5 py-0.5 rounded-ui">
              {unreadCount} unread
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex bg-surface border border-ink-faint p-0.5 text-xs font-mono rounded-card">
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={cn(
                "px-2.5 py-0.5 cursor-pointer",
                filter === "all" ? "bg-ink text-white font-bold" : "text-ink/60"
              )}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilter("unread")}
              className={cn(
                "px-2.5 py-0.5 cursor-pointer",
                filter === "unread" ? "bg-ink text-white font-bold" : "text-ink/60"
              )}
            >
              Unread
            </button>
          </div>

          <button
            type="button"
            onClick={markAllRead}
            disabled={loading || unreadCount === 0}
            className="text-meta font-mono text-ink/60 hover:text-accent-orange disabled:opacity-40 disabled:hover:text-ink/60 disabled:cursor-default transition-colors cursor-pointer"
          >
            Mark all read
          </button>
        </div>
      </div>

      {/* Feed List */}
      <div className="divide-y divide-ink-faint">
        {loading ? (
          <div className="p-8 text-center text-xs font-secondary text-ink/60">
            Loading your notifications…
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-8 text-center text-xs font-secondary text-ink/60">
            <StateFigure kind="no-notifications" />
            {filter === "unread" ? "No unread notifications." : "No notifications yet. Updates on your trades, payouts and verification will show here."}
          </div>
        ) : (
          filteredItems.map((n) => (
            <button
              type="button"
              key={n.id}
              onClick={() => onSelectNotification?.(n)}
              aria-label={`${n.isRead ? "" : "Unread: "}${n.title}`}
              className={cn(
                "w-full text-left p-4 flex items-start gap-3 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-inset",
                !n.isRead ? "bg-paper hover:bg-surface-muted" : "bg-surface hover:bg-paper"
              )}
            >
              <div className="flex h-9 w-9 items-center justify-center bg-surface border border-ink-faint shrink-0 mt-0.5 rounded-ui">
                {getIcon(n.type)}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between mb-0.5">
                  <h4 className="font-primary text-xs font-bold text-ink flex items-center gap-2">
                    <span>{n.title}</span>
                    {!n.isRead && (
                      <span className="h-2 w-2 rounded-full bg-accent-orange" />
                    )}
                  </h4>
                  <span className="font-mono text-caption text-ink/60">
                    {n.timestamp}
                  </span>
                </div>

                <p className="font-secondary text-xs text-ink/65 leading-relaxed">
                  {n.message}
                </p>

                {n.orderNumber && (
                  <div className="mt-2 flex items-center gap-1 font-mono text-caption font-bold text-ink">
                    <span>Order {n.orderNumber}</span>
                    <ArrowRight className="h-3 w-3 text-ink/60" />
                  </div>
                )}
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export default NotificationFeed;
