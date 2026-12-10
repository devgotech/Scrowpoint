"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  BatteryCharging,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  Flag,
  ChevronRight,
  Clock,
  HardDrive,
  Heart,
  Lock,
  MapPin,
  Pause,
  Play,
  Share2,
  ShieldCheck,
  Smartphone,
  Video,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { type GadgetListingData } from "@/components/GadgetListingCard";
import { listingsApi, ordersApi, type EscrowQuoteDTO } from "@/lib/api";
import { DeliveryOptionsSummary } from "@/components/delivery/DeliveryOptionsSummary";
import { toGadgetListing } from "@/lib/listingView";
import { formatVideoTime } from "@/lib/listingVideo";
import { cn } from "@/lib/utils";
import { ReportDialog } from "@/components/ReportDialog";
import { SellerReviews } from "@/components/reviews/Reviews";
import { useAuth } from "@/components/providers/AuthContext";
import { useSavedListings } from "@/components/providers/useSavedListings";

/**
 * Screen 4 (Detail): Single Gadget Page (Phase 1 §4)
 * Route: app/(public)/gadget/[id]/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Warm Stone (#F0EFEA)
 * - Deep Carbon Ink (#111113), Vermilion Orange (#FF5A25), Forest Trust Green (#15803d)
 * - 0px sharp architectural cards (border-ink-faint) paired with 999px pill primary CTAs
 * - Integer kobo financial calculations (NEVER Rule #6)
 */

export interface GadgetDetailPageProps {
  gadgetId?: string;
  onBackToMarketplace?: () => void;
  onLockEscrow?: (gadgetId: string) => void;
}

const CONDITION_LABELS: Record<GadgetListingData["condition"], string> = {
  mint: "Mint",
  good: "Good",
  fair: "Fair",
  salvage: "For parts",
};

function formatKoboToNgn(kobo: number): string {
  const naira = Math.round(kobo / 100);
  return `₦${naira.toLocaleString("en-NG")}`;
}

export default function GadgetDetailPage({
  gadgetId: providedGadgetId,
  onBackToMarketplace,
  onLockEscrow,
}: GadgetDetailPageProps) {
  const routeParams = useParams<{ id?: string }>();
  const router = useRouter();
  const gadgetId = providedGadgetId ?? routeParams.id ?? "";
  const [liveGadget, setLiveGadget] = useState<GadgetListingData | null>(null);
  const [listingStatus, setListingStatus] = useState<{
    listingId: string;
    status: "available" | "unavailable";
  } | null>(null);
  // Only a real, live listing is shown: no stand-in gadget while loading or
  // for an id that doesn't exist.
  const gadget = liveGadget?.id === gadgetId ? liveGadget : null;
  const isRegisteredListing =
    liveGadget?.id === gadgetId &&
    listingStatus?.listingId === gadgetId &&
    listingStatus.status === "available";
  const currentListingStatus =
    listingStatus?.listingId === gadgetId ? listingStatus.status : "loading";

  useEffect(() => {
    let mounted = true;
    listingsApi.getById(gadgetId).then((res) => {
      if (!mounted) return;
      if (!res.ok || !res.data || res.data.status?.toLowerCase() !== "live") {
        setListingStatus({ listingId: gadgetId, status: "unavailable" });
        return;
      }
      setLiveGadget(toGadgetListing(res.data, { imageWidth: 1200 }));
      setListingStatus({ listingId: gadgetId, status: "available" });
    }).catch(() => {
      if (mounted) {
        setListingStatus({ listingId: gadgetId, status: "unavailable" });
      }
    });
    return () => {
      mounted = false;
    };
  }, [gadgetId]);

  // Media Gallery State
  const [activeMediaTab, setActiveMediaTab] = useState<"photos" | "video">(
    "photos"
  );
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const saved = useSavedListings();
  const isSaved = saved.isSaved(gadgetId);
  const [copied, setCopied] = useState(false);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [isVideoMuted, setIsVideoMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const thumbnailStripRef = useRef<HTMLDivElement>(null);

  // What this buyer would pay, from the server (fee tier, rewards, Paystack's
  // charge). Needs a signed-in buyer; otherwise the totals show at checkout.
  const [quote, setQuote] = useState<{ listingId: string; data: EscrowQuoteDTO } | null>(null);
  useEffect(() => {
    if (!isRegisteredListing) return;
    let mounted = true;
    ordersApi.quote(gadgetId).then((res) => {
      if (mounted && res.ok && res.data) setQuote({ listingId: gadgetId, data: res.data });
    });
    return () => {
      mounted = false;
    };
  }, [gadgetId, isRegisteredListing]);
  const buyerQuote = quote?.listingId === gadgetId ? quote.data : null;

  // Reporting the listing or its seller (not shown to the seller).
  const { user } = useAuth();
  const [reporting, setReporting] = useState<"listing" | "user" | null>(null);

  if (!gadget) {
    return (
      <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased">
        <Navbar />
        <main className="flex-1 w-full">
          <div className="mx-auto max-w-[720px] px-4 sm:px-8 py-16 text-center space-y-4">
            {currentListingStatus === "loading" ? (
              <p role="status" className="font-mono text-xs uppercase tracking-wider text-ink/55">
                Loading this gadget…
              </p>
            ) : (
              <>
                <h1 className="font-primary text-2xl font-bold tracking-[-0.03em] text-ink">
                  This gadget isn&apos;t available
                </h1>
                <p className="font-secondary text-sm text-ink/70">
                  It may have sold, been taken down by the seller, or the link may be wrong.
                </p>
                <Link
                  href="/marketplace"
                  onClick={onBackToMarketplace}
                  className="btn-primary inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-bold"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Browse the marketplace
                </Link>
              </>
            )}
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // Integer kobo; the quote is in naira.
  const priceKobo = gadget.price;
  const toKobo = (naira: number) => Math.round(naira * 100);

  const totalImages = gadget.images.length;

  const handlePrevImage = () => {
    setActiveImageIndex((prev) => (prev === 0 ? totalImages - 1 : prev - 1));
  };

  const handleNextImage = () => {
    setActiveImageIndex((prev) => (prev === totalImages - 1 ? 0 : prev + 1));
  };

  const handleSelectThumbnail = (index: number) => {
    setActiveImageIndex(index);
    setActiveMediaTab("photos");
  };

  const handleToggleVideoPlay = () => {
    if (!videoRef.current) return;
    if (isVideoPlaying) {
      videoRef.current.pause();
      setIsVideoPlaying(false);
    } else {
      videoRef.current.play();
      setIsVideoPlaying(true);
    }
  };

  const handleToggleMute = () => {
    if (!videoRef.current) return;
    videoRef.current.muted = !isVideoMuted;
    setIsVideoMuted(!isVideoMuted);
  };

  const handleShare = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const ownListing = Boolean(user?.id && gadget.sellerId && user.id === gadget.sellerId);
  const openReport = (kind: "listing" | "user") => {
    if (!user?.id) {
      router.push(`/login?redirect=${encodeURIComponent(`/gadget/${gadget.id}`)}`);
      return;
    }
    setReporting(kind);
  };

  const handleLockEscrow = () => {
    if (!isRegisteredListing) return;
    if (onLockEscrow) {
      onLockEscrow(gadget.id);
      return;
    }
    // The order is created when the buyer pays, so the listing id is the route.
    router.push(`/checkout/${encodeURIComponent(gadget.id)}?gadget=${encodeURIComponent(gadget.id)}`);
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased pb-20 lg:pb-0 selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full">
        {/* Breadcrumb Header */}
        <div className="bg-surface border-b border-ink-faint py-3.5">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.12em]">
                <Link
                  href="/marketplace"
                  onClick={onBackToMarketplace}
                  className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Marketplace</span>
                </Link>
                <span aria-hidden="true" className="text-ink/25">
                  /
                </span>
                <span className="text-ink/65">{gadget.category}</span>
                <span aria-hidden="true" className="text-ink/25">
                  /
                </span>
                <span className="font-bold text-ink truncate max-w-[180px] sm:max-w-none">
                  {gadget.model || gadget.title}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleShare}
                  className="h-9 px-3 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider text-ink/75 hover:text-ink hover:border-ink flex items-center gap-1.5 transition-colors rounded-ui"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {copied ? "Copied Link!" : "Share"}
                  </span>
                </button>
                {isRegisteredListing && !ownListing && (
                <button
                  type="button"
                  onClick={() => void saved.toggle(gadgetId)}
                  aria-pressed={isSaved}
                  className={cn(
                    "h-9 px-3 border text-xs font-mono uppercase tracking-wider flex items-center gap-1.5 transition-colors",
                    isSaved
                      ? "border-accent-orange text-accent-orange bg-accent-orange/10 font-bold"
                      : "border-ink/15 bg-surface text-ink/75 hover:text-ink hover:border-ink"
                  )}
                >
                  <Heart
                    className={cn("h-3.5 w-3.5", isSaved && "fill-current")}
                  />
                  <span className="hidden sm:inline">
                    {isSaved ? "Saved" : "Save"}
                  </span>
                </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Gadget Detail Layout */}
        <section className="py-8 sm:py-12">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
              {/* =============================================================
                  LEFT COLUMN: PHOTOS GALLERY, VIDEO & DIAGNOSTICS (7 Cols)
                  ============================================================= */}
              <div className="lg:col-span-7 space-y-8">
                {/* Media Container: Photos & Hardware Inspection Video */}
                <div className="border border-ink-faint bg-surface p-5 space-y-4 rounded-card">
                  {/* Media Mode Tabs: [Photos] vs [Inspection video] */}
                  <div className="flex items-center justify-between pb-3.5 border-b border-ink-faint">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveMediaTab("photos")}
                        className={cn(
                          "flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono uppercase tracking-wider font-bold transition-colors border",
                          activeMediaTab === "photos"
                            ? "bg-ink text-white border-ink"
                            : "bg-paper text-ink/70 hover:text-ink border-ink/15"
                        )}
                      >
                        <Camera className="h-3.5 w-3.5" />
                        <span>Photos ({totalImages})</span>
                      </button>

                      {gadget.videoUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveMediaTab("video");
                          if (videoRef.current && !isVideoPlaying) {
                            videoRef.current.play().catch(() => {});
                            setIsVideoPlaying(true);
                          }
                        }}
                        className={cn(
                          "flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono uppercase tracking-wider font-bold transition-colors border",
                          activeMediaTab === "video"
                            ? "bg-ink text-white border-ink"
                            : "bg-paper text-ink/70 hover:text-ink border-ink/15"
                        )}
                      >
                        <Video className="h-3.5 w-3.5 text-accent-orange" />
                        <span>
                          Video{gadget.videoDurationSec ? ` · ${formatVideoTime(gadget.videoDurationSec)}` : ""}
                        </span>
                        <span className="h-1.5 w-1.5 rounded-full bg-trust" />
                      </button>
                      )}
                    </div>

                    <div className="text-meta font-mono uppercase tracking-wider text-ink/60 hidden sm:block">
                      {activeMediaTab === "photos"
                        ? `Angle 0${activeImageIndex + 1} of 0${totalImages}`
                        : `Recorded on Scrowpoint${gadget.videoCode ? ` · code ${gadget.videoCode}` : ""}`}
                    </div>
                  </div>

                  {/* Viewport 1: High-Res Photo Gallery */}
                  {activeMediaTab === "photos" && (
                    <div className="space-y-4">
                      <div className="relative aspect-4/3 w-full overflow-hidden bg-surface-muted flex items-center justify-center border border-ink-faint group rounded-card">
                        <img
                          src={
                            gadget.images[activeImageIndex] || gadget.images[0]
                          }
                          alt={`${gadget.title} - View ${activeImageIndex + 1}`}
                          className="h-full w-full object-cover transition-all duration-200"
                        />

                        {/* Top Left: Condition Label */}
                        <div className="absolute top-3 left-3 bg-ink text-white px-3 py-1 font-mono text-xs font-bold uppercase tracking-wider">
                          {CONDITION_LABELS[gadget.condition]}
                        </div>

                        {/* Top Right: SmileID Verified Pill */}
                        {gadget.sellerVerified && (
                          <div className="absolute top-3 right-3 rounded-full bg-white/95 border border-ink/15 text-trust-strong px-3 py-1 font-mono text-xs font-bold flex items-center gap-1.5">
                            <ShieldCheck className="h-3.5 w-3.5 text-trust" />
                            <span>SmileID Verified</span>
                          </div>
                        )}

                        {/* Carousel Prev / Next Arrows */}
                        <button
                          type="button"
                          onClick={handlePrevImage}
                          aria-label="Previous photo"
                          className="absolute left-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-white/95 hover:bg-ink hover:text-white text-ink flex items-center justify-center opacity-85 group-hover:opacity-100 transition-colors border border-ink/15"
                        >
                          <ChevronLeft className="h-5 w-5" />
                        </button>
                        <button
                          type="button"
                          onClick={handleNextImage}
                          aria-label="Next photo"
                          className="absolute right-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-white/95 hover:bg-ink hover:text-white text-ink flex items-center justify-center opacity-85 group-hover:opacity-100 transition-colors border border-ink/15"
                        >
                          <ChevronRight className="h-5 w-5" />
                        </button>

                        {/* Bottom Counter Bar */}
                        <div className="absolute bottom-3 inset-x-0 flex justify-center">
                          <div className="bg-ink/90 text-white font-mono text-xs px-3.5 py-1 flex items-center gap-2">
                            <span>
                              0{activeImageIndex + 1} / 0{totalImages}
                            </span>
                            <span className="text-white/30">•</span>
                            <span className="text-white/80 text-caption uppercase tracking-wider font-bold">
                              Seller&apos;s photos
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Scrollable Thumbnail Carousel Strip */}
                      <div className="space-y-1.5">
                        <div className="text-meta font-mono uppercase tracking-wider text-ink/60 flex items-center justify-between">
                          <span>All photos</span>
                          <span className="text-caption">
                            {gadget.videoUrl ? "Tap a photo or the video" : "Tap a photo"}
                          </span>
                        </div>
                        <div
                          ref={thumbnailStripRef}
                          className="flex items-center gap-2.5 overflow-x-auto pb-1 pt-0.5"
                        >
                          {gadget.images.map((img, idx) => {
                            const isCurrent = activeImageIndex === idx;
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => handleSelectThumbnail(idx)}
                                className={cn(
                                  "relative h-16 w-20 sm:h-20 sm:w-24 shrink-0 overflow-hidden border transition-all duration-150",
                                  isCurrent
                                    ? "border-ink ring-2 ring-ink"
                                    : "border-ink/15 opacity-70 hover:opacity-100 hover:border-ink/50"
                                )}
                              >
                                <img
                                  src={img}
                                  alt={`Thumbnail ${idx + 1}`}
                                  className="h-full w-full object-cover"
                                />
                                <div className="absolute bottom-0 inset-x-0 bg-ink/85 text-white font-mono text-micro uppercase tracking-wider text-center py-0.5">
                                  Angle 0{idx + 1}
                                </div>
                              </button>
                            );
                          })}

                          {gadget.videoUrl && (
                          <>
                          {/* Quick Shortcut to Video */}
                          <button
                            type="button"
                            onClick={() => {
                              setActiveMediaTab("video");
                              if (videoRef.current) {
                                videoRef.current.play().catch(() => {});
                                setIsVideoPlaying(true);
                              }
                            }}
                            className="relative h-16 w-24 sm:h-20 sm:w-28 shrink-0 border border-dashed border-trust-strong bg-trust-strong/5 flex flex-col items-center justify-center p-1 text-center hover:bg-trust-strong/10 transition-colors"
                          >
                            <Play className="h-5 w-5 text-trust-strong mb-1 fill-trust-strong" />
                            <span className="font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
                              {gadget.videoDurationSec ? formatVideoTime(gadget.videoDurationSec) : "Video"}
                            </span>
                          </button>
                          </>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Viewport 2: Dedicated Hardware Inspection Video Segment */}
                  {activeMediaTab === "video" && gadget.videoUrl && (
                    <div className="space-y-4 animate-in fade-in duration-200">
                      <div className="relative aspect-video w-full overflow-hidden bg-ink border border-ink">
                        <video
                          ref={videoRef}
                          src={gadget.videoUrl}
                          playsInline
                          loop
                          muted={isVideoMuted}
                          poster={gadget.videoPosterUrl ?? gadget.images[0]}
                          onPlay={() => setIsVideoPlaying(true)}
                          onPause={() => setIsVideoPlaying(false)}
                          className="h-full w-full object-contain"
                        />

                        {/* Video Controls Overlay */}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/30 pointer-events-none flex flex-col justify-between p-4">
                          <div className="flex items-center justify-between pointer-events-auto">
                            <div className="bg-ink/90 text-white font-mono text-meta uppercase tracking-wider px-3 py-1 flex items-center gap-2 border border-white/15">
                              <span className="h-2 w-2 rounded-full bg-accent-orange animate-pulse" />
                              <span className="font-bold">
                                SELLER&apos;S VIDEO
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={handleToggleMute}
                              className="h-9 w-9 rounded-full bg-ink/80 hover:bg-ink text-white flex items-center justify-center transition-colors border border-white/20"
                              title={isVideoMuted ? "Unmute" : "Mute"}
                            >
                              {isVideoMuted ? (
                                <VolumeX className="h-4 w-4" />
                              ) : (
                                <Volume2 className="h-4 w-4" />
                              )}
                            </button>
                          </div>

                          <div className="flex items-center justify-between pointer-events-auto">
                            <button
                              type="button"
                              onClick={handleToggleVideoPlay}
                              className="h-11 w-11 rounded-full bg-accent-orange hover:bg-surface hover:text-ink text-white flex items-center justify-center transition-colors"
                              title={
                                isVideoPlaying ? "Pause Video" : "Play Video"
                              }
                            >
                              {isVideoPlaying ? (
                                <Pause className="h-5 w-5 fill-current" />
                              ) : (
                                <Play className="h-5 w-5 fill-current ml-0.5" />
                              )}
                            </button>

                            <div className="font-mono text-xs text-white bg-ink/85 px-3 py-1 border border-white/15">
                              Hardware: {gadget.model}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* What to look for: Scrowpoint doesn't review videos */}
                      <div className="p-5 border border-ink-faint bg-surface-muted space-y-3 rounded-card">
                        <div className="flex items-center gap-2 font-primary text-xs font-bold uppercase tracking-wider text-ink">
                          <Video className="h-4 w-4 text-accent-orange" />
                          <span>What to look for in the video</span>
                        </div>
                        <p className="text-xs text-ink/65 leading-relaxed">
                          The seller recorded this on Scrowpoint for this listing:
                          {gadget.videoCode ? (
                            <>
                              {" "}the bottom of the picture shows{" "}
                              <span className="font-mono font-bold text-ink">CODE {gadget.videoCode}</span> and the
                              date it was filmed.
                            </>
                          ) : null}{" "}
                          Scrowpoint doesn&apos;t review the video itself. Check it shows:
                        </p>
                        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-secondary text-ink/80">
                          {[
                            "The same phone as the photos, all around",
                            "The whole screen working to the touch",
                            "Front and rear cameras working",
                            "Model and storage in Settings → About",
                          ].map((item) => (
                            <li key={item} className="flex items-center gap-2">
                              <Check className="h-3.5 w-3.5 shrink-0 text-ink/50" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                </div>

                {/* Device details: only what the seller entered and what Scrowpoint checks */}
                <div className="border border-ink-faint bg-surface p-6 space-y-5 rounded-card">
                  <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-ink-faint">
                    <div className="flex items-center gap-2">
                      <Smartphone className="h-4 w-4 text-accent-orange" />
                      <h3 className="font-primary text-base font-bold tracking-[-0.02em] text-ink">
                        Device details
                      </h3>
                    </div>
                    <span className="font-mono text-caption uppercase tracking-wider text-ink/55">
                      As described by the seller
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 sm:grid-cols-3 border border-ink-faint bg-surface divide-y divide-x divide-ink-faint rounded-card overflow-hidden">
                    {(
                      [
                        { icon: CheckCircle2, label: "Condition", value: CONDITION_LABELS[gadget.condition] },
                        { icon: HardDrive, label: "Storage", value: gadget.storage },
                        { icon: Smartphone, label: "Colour", value: gadget.color },
                        {
                          icon: BatteryCharging,
                          label: "Battery health",
                          value: gadget.batteryHealth ? `${gadget.batteryHealth}%` : undefined,
                        },
                        {
                          icon: Lock,
                          label: "IMEI / serial",
                          value: gadget.imeiLast4 ? `Ends in ${gadget.imeiLast4}` : undefined,
                          note: gadget.imeiVerified ? "Valid IMEI number" : undefined,
                        },
                        { icon: MapPin, label: "Ships from", value: gadget.location },
                      ] as { icon: typeof Lock; label: string; value?: string; note?: string }[]
                    ).map((item) => (
                      <div key={item.label} className="p-4 bg-paper/60">
                        <dt className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-ink/60 mb-1">
                          <item.icon className="h-3.5 w-3.5 text-ink/60" />
                          <span>{item.label}</span>
                        </dt>
                        <dd className={cn("font-mono text-base font-bold", item.value ? "text-ink" : "text-ink/40")}>
                          {item.value || "Not given"}
                        </dd>
                        {item.note && (
                          <dd className="text-caption font-mono uppercase tracking-wider text-trust-strong font-bold mt-0.5">
                            {item.note}
                          </dd>
                        )}
                      </div>
                    ))}
                  </dl>

                  <p className="text-xs text-ink/65 leading-relaxed">
                    Scrowpoint hasn&apos;t inspected this phone. Your payment stays in escrow until it reaches you,
                    and you have 48 hours to check it. If it isn&apos;t as described, open a dispute before then and
                    the seller isn&apos;t paid.
                  </p>
                </div>

                {/* Seller Description */}
                <div className="border border-ink-faint bg-surface p-6 space-y-3 rounded-card">
                  <h3 className="font-primary text-base font-bold tracking-[-0.02em] text-ink">
                    Seller&apos;s notes
                  </h3>
                  <p className="font-secondary text-sm text-ink/75 leading-relaxed whitespace-pre-line">
                    {gadget.description || "The seller hasn't added notes about this device."}
                  </p>

                </div>
              </div>

              {/* =============================================================
                  RIGHT COLUMN: ESCROW PURCHASE DESK & SELLER CARD (5 Cols)
                  ============================================================= */}
              <div className="lg:col-span-5 space-y-6 lg:sticky lg:top-24">
                {/* 1. Escrow Lock Purchase Card */}
                <div className="border border-ink/15 bg-surface rounded-card overflow-hidden">
                  <div className="bg-ink text-white px-6 py-4 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-trust" />
                      <span className="font-mono text-meta uppercase tracking-[0.15em] font-bold">
                        Buy with escrow
                      </span>
                    </div>
                    <span className="font-mono text-caption uppercase tracking-wider text-accent-orange font-bold">
                      Escrow protected
                    </span>
                  </div>

                  <div className="p-6 space-y-5">
                    <div>
                      <span className="label block mb-1">
                        {gadget.sellerVerified ? "From an ID-verified seller" : "Listing"}
                      </span>
                      <h1 className="font-primary text-xl sm:text-2xl font-bold tracking-[-0.03em] text-ink">
                        {gadget.title}
                      </h1>
                    </div>

                    {/* Price Callout */}
                    <div className="p-4 bg-surface-muted border border-ink-faint rounded-card">
                      <div className="font-mono text-caption uppercase tracking-wider text-ink/60 mb-1">
                        Agreed Marketplace Price
                      </div>
                      <div className="font-mono text-3xl font-bold tracking-[-0.04em] text-ink">
                        {formatKoboToNgn(priceKobo)}
                      </div>
                      <div className="font-mono text-meta text-trust-strong flex items-center gap-1.5 mt-1.5 font-bold">
                        <CheckCircle2 className="h-3.5 w-3.5 text-trust-strong" />
                        <span>
                          Held in escrow until you&apos;ve checked the phone
                        </span>
                      </div>
                    </div>

                    {gadget.delivery && <DeliveryOptionsSummary delivery={gadget.delivery} className="border-t border-ink-faint pt-4" />}

                    {/* Escrow Fee Breakdown: the server's quote for this buyer */}
                    <div className="space-y-2.5 font-secondary text-xs border-y border-ink-faint py-4">
                      {buyerQuote ? (
                        <>
                          <div className="flex items-center justify-between">
                            <span className="text-ink/65">
                              Escrow fee ({Math.round(buyerQuote.feeTierRate * 1000) / 10}%)
                            </span>
                            <span className="font-mono font-semibold text-ink">
                              {buyerQuote.platformFee < buyerQuote.feeBeforeDiscount && (
                                <span className="mr-1.5 text-ink/45 line-through">
                                  {formatKoboToNgn(toKobo(buyerQuote.feeBeforeDiscount))}
                                </span>
                              )}
                              +{formatKoboToNgn(toKobo(buyerQuote.platformFee))}
                            </span>
                          </div>

                          {buyerQuote.gatewayFee > 0 && (
                            <div className="flex items-center justify-between">
                              <span className="text-ink/65">Payment processing</span>
                              <span className="font-mono font-semibold text-ink">
                                +{formatKoboToNgn(toKobo(buyerQuote.gatewayFee))}
                              </span>
                            </div>
                          )}

                          {buyerQuote.deliveryFee > 0 && (
                            <div className="flex items-center justify-between">
                              <span className="text-ink/65">Delivery</span>
                              <span className="font-mono font-semibold text-ink">
                                +{formatKoboToNgn(toKobo(buyerQuote.deliveryFee))}
                              </span>
                            </div>
                          )}

                          <div className="flex items-center justify-between pt-2.5 border-t border-ink-faint font-bold">
                            <span className="text-ink">
                              {gadget.delivery?.feeMode === "checkout" && buyerQuote.deliveryFee === 0 &&
                              (gadget.delivery.feeSameStateKobo > 0 || gadget.delivery.feeOtherStateKobo > 0)
                                ? "You pay, before delivery"
                                : "You pay"}
                            </span>
                            <span className="font-mono text-base text-ink">
                              {formatKoboToNgn(toKobo(buyerQuote.totalDue))}
                            </span>
                          </div>
                        </>
                      ) : (
                        <p className="text-ink/65 leading-relaxed">
                          The escrow fee and your total are worked out for you at checkout,
                          before you pay anything.
                        </p>
                      )}
                    </div>

                    {/* Primary Pill CTA */}
                    {!isRegisteredListing && (
                      <p role={currentListingStatus === "loading" ? "status" : "alert"} className="text-xs text-state-warning-strong">
                        {currentListingStatus === "loading"
                          ? "Confirming this listing with the marketplace..."
                          : "This gadget can't be bought right now."}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={handleLockEscrow}
                      disabled={!isRegisteredListing}
                      className="btn-primary w-full h-12 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Lock className="h-4 w-4 text-trust" />
                      <span>Lock Funds &amp; Start Escrow Trade</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>

                    {/* 48-Hour SLA Banner */}
                    <div className="border border-state-warning/60 bg-state-warning/15 p-3.5 flex items-start gap-2.5 text-xs text-state-warning-strong">
                      <Clock className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>
                        <strong>48-hour check:</strong> the seller isn&apos;t paid until the
                        phone reaches you and you confirm it, or 48 hours pass without
                        you opening a dispute.
                      </span>
                    </div>
                  </div>
                </div>

                {/* 2. Seller Identity Profile Card */}
                <div className="border border-ink-faint bg-surface p-5 space-y-4 rounded-card">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-full bg-ink text-white flex items-center justify-center font-mono font-bold text-xs">
                        {(gadget.sellerName || "?").slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <div className="font-primary text-sm font-bold tracking-[-0.02em] text-ink">
                          {gadget.sellerName}
                        </div>
                        {gadget.location && (
                          <div className="flex items-center gap-1 font-secondary text-xs text-ink/65">
                            <MapPin className="h-3 w-3 text-accent-orange" />
                            <span>{gadget.location}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {gadget.sellerVerified && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-trust-strong/10 px-2.5 py-0.5 text-caption font-mono font-bold uppercase tracking-wider text-trust-strong">
                        <ShieldCheck className="h-3 w-3 text-trust" />
                        <span>ID Verified</span>
                      </span>
                    )}
                  </div>

                  {isRegisteredListing && gadget.sellerId && <SellerReviews sellerId={gadget.sellerId} />}

                </div>

                {/* Report: listings and sellers, for anyone but the seller */}
                {isRegisteredListing && !ownListing && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-xs text-ink/60">
                    <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    <button type="button" onClick={() => openReport("listing")} className="underline-offset-2 hover:text-state-error hover:underline">
                      Report this listing
                    </button>
                    {gadget.sellerId && (
                      <button type="button" onClick={() => openReport("user")} className="underline-offset-2 hover:text-state-error hover:underline">
                        Report the seller
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Sticky Mobile Bottom Bar */}
      <div className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-surface border-t border-ink/15 p-3.5 flex items-center justify-between gap-3">
        <div>
          <div className="font-mono text-caption uppercase tracking-wider text-ink/60">
            Price in Escrow
          </div>
          <div className="font-mono text-lg font-bold text-ink">
            {formatKoboToNgn(priceKobo)}
          </div>
        </div>

        <button
          type="button"
          onClick={handleLockEscrow}
          disabled={!isRegisteredListing}
          className="btn-primary h-11 px-6 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Lock className="h-3.5 w-3.5 text-trust" />
          <span>Lock Funds</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {reporting && (
        <ReportDialog
          targetType={reporting}
          targetId={reporting === "listing" ? gadget.id : gadget.sellerId ?? ""}
          targetName={reporting === "listing" ? `${gadget.brand} ${gadget.model}` : gadget.sellerName || "This seller"}
          onClose={() => setReporting(null)}
        />
      )}

      <Footer />
    </div>
  );
}
