"use client";

import { HIDE_ON_SCROLL, useHideOnScroll } from "@/lib/useHideOnScroll";
import React, { useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";
import { usePathname } from "next/navigation";
import { SupportChatWindow } from "./chat-window/SupportChatWindow";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/providers/AuthContext";
import { hasBuyBar, hasStepActionBar, hidesBottomBar, hidesChatButton, hidesSupportBubble } from "@/lib/app-chrome";

/**
 * LiveChatWidget Component (Phase 5 §3 - Customer Support)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Floating Action Button (FAB) + Collapsible Support Chat Window.
 * - Components: SupportChatWindow, FAQQuickLinks.
 * - On phones it slides away while the page is scrolled down, so it doesn't sit on listings.
 * - Responsive: Placed bottom-20 on mobile to not obscure MobileBottomNav, bottom-6 on desktop.
 */

export interface LiveChatWidgetProps {
  className?: string;
}

export function LiveChatWidget({ className }: LiveChatWidgetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { isAuthenticated, user } = useAuth();
  const pathname = usePathname();
  const away = useHideOnScroll();
  // Each account (and guests) has its own conversation; remounting on a
  // change of account clears whatever the previous person's chat showed.
  const owner = isAuthenticated && user?.id ? user.id : "guest";

  useEffect(() => {
    const handleOpen = () => setIsOpen(true);
    window.addEventListener("sp_open_live_chat", handleOpen);
    return () => {
      window.removeEventListener("sp_open_live_chat", handleOpen);
    };
  }, []);

  // Hidden on landing, sign-in and admin screens (lib/app-chrome.ts).
  if (hidesChatButton(pathname)) return null;
  // On an order page the bubble is hidden, but a "Talk to support" link can still open the window.
  const bubbleHidden = hidesSupportBubble(pathname);
  if (bubbleHidden && !isOpen) return null;

  return (
    <div
      className={cn(
        "fixed right-4 z-50 flex flex-col items-end transition-[opacity,translate] duration-200 motion-reduce:transition-none sm:right-6",
        away && !isOpen && HIDE_ON_SCROLL,
        // Sit above the mobile bottom bar or a listing's buy bar, only where they show.
        hasBuyBar(pathname)
          ? "bottom-28 lg:bottom-6"
          : hasStepActionBar(pathname)
          ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-6"
          : hidesBottomBar(pathname)
          ? "bottom-6"
          : "bottom-20 sm:bottom-6",
        className
      )}
    >
      {/* Floating Action Button (FAB) */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-ink text-surface shadow-xl hover:bg-ink/85 transition-all duration-200 ease-out hover:scale-105 active:scale-95 border border-surface/15 cursor-pointer"
          title="Live Escrow Support Chat"
          aria-label="Open Escrow Support Chat"
        >
          <MessageCircle className="h-6 w-6" />
        </button>
      )}

      {/* Support Chat Window */}
      <SupportChatWindow key={owner} owner={owner} isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </div>
  );
}

export default LiveChatWidget;
