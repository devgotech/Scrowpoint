import type { Metadata } from "next";
import { Space_Grotesk, Plus_Jakarta_Sans } from "next/font/google";
import { Suspense, type ReactNode } from "react";
import "./globals.css";

import { AuthProvider } from "@/components/providers/AuthContext";
import { AccountActivityProvider } from "@/components/providers/AccountActivityProvider";
import MobileBottomNav from "@/components/MobileBottomNav";
import { LiveChatWidget } from "@/components/support/LiveChatWidget";
import { ReferralCapture } from "@/components/referrals/ReferralCapture";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeHead } from "@/components/theme/ThemeHead";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-primary",
});
const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-secondary",
});
const spaceMono = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-mono",
});

/**
 * The fallback tab title and description, for pages that don't set their own.
 * A page that sets a plain title gets " | Scrowpoint" added by the template;
 * pages that set { absolute } (home, pricing, legal...) are left as they are.
 */
export const metadata: Metadata = {
  title: {
    default: "Buy and sell used phones and laptops in Nigeria | Scrowpoint",
    template: "%s | Scrowpoint",
  },
  description:
    "Buy and sell used phones and laptops in Nigeria. We hold the payment until the buyer has checked the device.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    // suppressHydrationWarning: ThemeHead's script may add data-theme to <html>
    // before React hydrates (light / dark chosen in Settings or the footer).
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${plusJakartaSans.variable} ${spaceMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <ThemeHead />
      </head>
      {/* flex flex-col min-h-screen ensures the footer always pushes to the bottom */}
      <body className="antialiased flex flex-col min-h-screen">
        
        {/* The AuthProvider wraps the entire app so all components know the user's login state */}
        <AuthProvider>
          {/* One shared copy of the account's trades and notifications. */}
          <AccountActivityProvider>
            <TooltipProvider delayDuration={300}>
              {/* Each page renders its own <main>, header and footer. */}
              <div className="flex flex-1 flex-col">{children}</div>
              <Suspense fallback={null}>
                <MobileBottomNav />
              </Suspense>
              <Suspense fallback={null}>
                <LiveChatWidget />
              </Suspense>
              <ReferralCapture />
            </TooltipProvider>
          </AccountActivityProvider>
        </AuthProvider>
      </body>
    </html>
  );
}