"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Flag, Heart, MapPin, Share2, ShieldCheck } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { type GadgetListingData } from "@/components/GadgetListingCard";
import { ListingGallery } from "@/components/listing/ListingGallery";
import { ListingFacts } from "@/components/listing/ListingFacts";
import { ListingDetails } from "@/components/listing/ListingDetails";
import { BuyBox, nairaFromKobo } from "@/components/listing/BuyBox";
import { ShareDialog } from "@/components/listing/ShareDialog";
import { Button, ButtonLink } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { listingsApi, ordersApi, type BackendListingDTO, type EscrowQuoteDTO } from "@/lib/api";
import { LISTING_CONDITIONS } from "@/lib/listingCategories";
import { toGadgetListing } from "@/lib/listingView";
import { cn } from "@/lib/utils";
import { ReportDialog } from "@/components/ReportDialog";
import { SellerReviews } from "@/components/reviews/Reviews";
import { useAuth } from "@/components/providers/AuthContext";
import { useSavedListings } from "@/components/providers/useSavedListings";

/**
 * Screen: Listing page
 * Route: app/(public)/gadget/[id]/page.tsx
 *
 * One live listing: photos and video, the buy box, what the seller says about
 * it, and the seller. Only a real, live listing is shown, never a stand-in.
 */

export interface GadgetDetailPageProps {
  gadgetId?: string;
  onBackToMarketplace?: () => void;
  onLockEscrow?: (gadgetId: string) => void;
}

type Status = "loading" | "available" | "unavailable";

export default function GadgetDetailPage({ gadgetId: providedGadgetId, onBackToMarketplace, onLockEscrow }: GadgetDetailPageProps) {
  const routeParams = useParams<{ id?: string }>();
  const router = useRouter();
  const gadgetId = providedGadgetId ?? routeParams.id ?? "";

  const [loaded, setLoaded] = useState<{ id: string; gadget: GadgetListingData | null; listing: BackendListingDTO | null } | null>(null);
  useEffect(() => {
    let mounted = true;
    listingsApi
      .getById(gadgetId)
      .then((res) => {
        if (!mounted) return;
        const live = res.ok && res.data && res.data.status?.toLowerCase() === "live";
        setLoaded({
          id: gadgetId,
          gadget: live ? toGadgetListing(res.data!, { imageWidth: 1200 }) : null,
          listing: live ? res.data! : null,
        });
      })
      .catch(() => mounted && setLoaded({ id: gadgetId, gadget: null, listing: null }));
    return () => {
      mounted = false;
    };
  }, [gadgetId]);
  const gadget = loaded?.id === gadgetId ? loaded.gadget : null;
  const listing = loaded?.id === gadgetId ? loaded.listing : null;
  const status: Status = loaded?.id !== gadgetId ? "loading" : gadget ? "available" : "unavailable";

  // What this buyer would pay, from the server (fee tier, rewards, Paystack's
  // charge). Needs a signed-in buyer; otherwise the totals show at checkout.
  const [quote, setQuote] = useState<{ listingId: string; data: EscrowQuoteDTO } | null>(null);
  useEffect(() => {
    if (status !== "available") return;
    let mounted = true;
    ordersApi.quote(gadgetId).then((res) => {
      if (mounted && res.ok && res.data) setQuote({ listingId: gadgetId, data: res.data });
    });
    return () => {
      mounted = false;
    };
  }, [gadgetId, status]);
  const buyerQuote = quote?.listingId === gadgetId ? quote.data : null;

  const saved = useSavedListings();
  const { user, isStaff } = useAuth();
  const [shareOpen, setShareOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const [reporting, setReporting] = useState<"listing" | "user" | null>(null);

  if (!gadget) {
    return (
      <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
        <Navbar />
        <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-8 sm:px-8">
          {status === "loading" ? (
            <div aria-busy="true" aria-label="Loading this gadget" className="grid gap-8 lg:grid-cols-12">
              <Skeleton className="aspect-4/3 w-full lg:col-span-7" />
              <div className="space-y-4 lg:col-span-5">
                <Skeleton className="h-9 w-3/4" />
                <Skeleton className="h-10 w-1/3" />
                <Skeleton className="h-40 w-full" />
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-md space-y-4 py-16 text-center">
              <h1 className="font-primary text-2xl font-semibold tracking-[-0.03em]">This gadget isn&apos;t available</h1>
              <p className="text-base text-ink-medium">It may have sold, the seller may have taken it down, or the link may be wrong.</p>
              <ButtonLink href="/marketplace" onClick={onBackToMarketplace} leadingIcon={<ArrowLeft aria-hidden="true" />}>
                Browse the marketplace
              </ButtonLink>
            </div>
          )}
        </main>
        <Footer />
      </div>
    );
  }

  const ownListing = Boolean(user?.id && gadget.sellerId && user.id === gadget.sellerId);
  const isSaved = saved.isSaved(gadgetId);
  const condition = LISTING_CONDITIONS.find((c) => c.id === gadget.condition);

  // Phones open their share sheet; elsewhere (or if it fails) a dialog
  // with the link, a Copy button and WhatsApp.
  const share = async () => {
    const url = window.location.href;
    setShareUrl(url);
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: gadget.title, url });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    setShareOpen(true);
  };

  const openReport = (kind: "listing" | "user") => {
    if (!user?.id) {
      router.push(`/login?redirect=${encodeURIComponent(`/gadget/${gadget.id}`)}`);
      return;
    }
    setReporting(kind);
  };

  const buy = () => {
    if (status !== "available") return;
    if (onLockEscrow) return onLockEscrow(gadget.id);
    // The order is created when the buyer pays, so the listing id is the route.
    router.push(`/checkout/${encodeURIComponent(gadget.id)}?gadget=${encodeURIComponent(gadget.id)}`);
  };

  return (
    <div className="flex min-h-screen flex-col bg-paper pb-28 font-secondary text-ink antialiased lg:pb-0">
      <Navbar />

      <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 sm:px-8 sm:py-8">
        <div className="mb-4 flex items-center justify-between gap-3">
          <Link
            href="/marketplace"
            onClick={onBackToMarketplace}
            className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-ui px-2 text-sm text-ink-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Marketplace
          </Link>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => void share()} leadingIcon={<Share2 aria-hidden="true" />}>
              Share
            </Button>
            <ShareDialog open={shareOpen} onOpenChange={setShareOpen} title={gadget.title} url={shareUrl} />
            {!ownListing && (
              <Button
                variant="ghost"
                onClick={() => void saved.toggle(gadgetId)}
                aria-pressed={isSaved}
                leadingIcon={<Heart className={cn(isSaved && "fill-accent-orange-strong text-accent-orange-strong")} aria-hidden="true" />}
              >
                {isSaved ? "Saved" : "Save"}
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-x-12">
          <div className="lg:col-span-7">
            <ListingGallery
              title={gadget.title}
              images={gadget.images}
              conditionLabel={condition?.title}
              video={
                gadget.videoUrl
                  ? { url: gadget.videoUrl, durationSec: gadget.videoDurationSec, posterUrl: gadget.videoPosterUrl, code: gadget.videoCode }
                  : undefined
              }
            />
          </div>

          <aside className="space-y-6 lg:sticky lg:top-24 lg:col-span-5 lg:row-span-2 lg:row-start-1 lg:col-start-8">
            <BuyBox gadget={gadget} quote={buyerQuote} status={status} ownListing={ownListing} staff={isStaff} onBuy={buy} />

            <section aria-labelledby="seller-title" className="space-y-4 rounded-card border border-ink/15 bg-surface p-5">
              <h2 id="seller-title" className="sr-only">
                The seller
              </h2>
              <div className="flex items-center gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-semibold text-surface" aria-hidden="true">
                  {(gadget.sellerName || "?").slice(0, 2).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold">{gadget.sellerName || "Seller"}</p>
                  {gadget.location && (
                    <p className="flex items-center gap-1 text-sm text-ink-medium">
                      <MapPin className="size-3.5" aria-hidden="true" />
                      {gadget.location}
                    </p>
                  )}
                </div>
                {gadget.sellerVerified && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-trust-strong/10 px-2.5 py-1 text-sm text-trust-strong">
                    <ShieldCheck className="size-4" aria-hidden="true" />
                    ID verified
                  </span>
                )}
              </div>
              {gadget.sellerId && <SellerReviews sellerId={gadget.sellerId} />}
            </section>

            {!ownListing && (
              <div className="flex flex-wrap items-center gap-x-2 text-sm text-ink-medium">
                <Flag className="size-4" aria-hidden="true" />
                <button type="button" onClick={() => openReport("listing")} className="min-h-11 px-1 underline-offset-4 hover:text-ink hover:underline">
                  Report this listing
                </button>
                {gadget.sellerId && (
                  <button type="button" onClick={() => openReport("user")} className="min-h-11 px-1 underline-offset-4 hover:text-ink hover:underline">
                    Report the seller
                  </button>
                )}
              </div>
            )}
          </aside>

          <div className="lg:col-span-7 lg:row-start-2">
            <div className="space-y-6">
              <ListingFacts gadget={gadget} faults={listing?.faults} />
              {listing && <ListingDetails listing={listing} />}
            </div>
          </div>
        </div>
      </main>

      {/* Phones: the price and the buy button stay in reach. */}
      {!ownListing && !isStaff && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-4 border-t border-ink/15 bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
          <div className="min-w-0">
            <p className="font-primary text-xl font-semibold tabular-nums">{nairaFromKobo(gadget.price)}</p>
            <p className="text-sm text-ink-medium">Nothing is charged yet</p>
          </div>
          <Button onClick={buy} disabled={status !== "available"}>
            Buy with escrow
          </Button>
        </div>
      )}

      {reporting && (
        <ReportDialog
          targetType={reporting}
          targetId={reporting === "listing" ? gadget.id : gadget.sellerId ?? ""}
          targetName={reporting === "listing" ? gadget.title : gadget.sellerName || "This seller"}
          onClose={() => setReporting(null)}
        />
      )}

      <Footer />
      {/* Room for the fixed buy bar, so it never covers the end of the footer. */}
      {!ownListing && !isStaff && <div aria-hidden="true" className="h-[calc(5.25rem+env(safe-area-inset-bottom))] shrink-0 lg:hidden" />}
    </div>
  );
}
