"use client";

import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PRESS_STEP } from "@/components/home/parts";

/** Opens the support chat window (LiveChatWidget listens for sp_open_live_chat). */
export function StartChatButton({ children, className }: { children: string; className?: string }) {
  return (
    <Button
      leadingIcon={<MessageCircle aria-hidden="true" />}
      className={cn(PRESS_STEP, className)}
      onClick={() => window.dispatchEvent(new CustomEvent("sp_open_live_chat"))}
    >
      {children}
    </Button>
  );
}
