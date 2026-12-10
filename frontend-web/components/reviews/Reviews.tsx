"use client";

import React, { useEffect, useState } from "react";
import { Flag, Loader2, MessageSquareReply, Star } from "lucide-react";
import { reviewsApi, type OrderReviewDTO, type PublicReviewDTO, type SellerReviewsDTO } from "@/lib/api";
import { ReportDialog } from "@/components/ReportDialog";
import { useAuth } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";

/**
 * Seller ratings and reviews. Once a paid trade ends, its buyer can rate the
 * seller once (1 to 5 stars and an optional comment) for 60 days, and the
 * seller can answer once. Anyone can read a seller's reviews on their
 * listings.
 */

const MAX_TEXT = 1000;

const STAR_WORDS = ["", "Very poor", "Poor", "OK", "Good", "Excellent"];

const shortDate = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" }) : "";

const labelClass = "font-mono text-caption uppercase tracking-wider font-bold text-ink/70";
const primaryButton =
  "btn-primary w-full h-11 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-60 text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2";

/** Read-only stars, e.g. 4.5 shows four and a half. */
export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} aria-label={`${value} out of 5 stars`} role="img">
      {[1, 2, 3, 4, 5].map((n) => {
        const fill = Math.max(0, Math.min(1, value - (n - 1)));
        return (
          <span key={n} className="relative inline-block h-3.5 w-3.5" aria-hidden="true">
            <Star className="absolute inset-0 h-3.5 w-3.5 text-ink/20" />
            {fill > 0 && (
              <span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
                <Star className="h-3.5 w-3.5 fill-accent-orange text-accent-orange" />
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** Choosing 1 to 5 stars, as a group of radio buttons. */
function StarPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <fieldset className="space-y-1.5">
      <legend className={labelClass}>Your rating</legend>
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="cursor-pointer p-0.5" onMouseEnter={() => setHover(n)}>
              <input
                type="radio"
                name="review-rating"
                value={n}
                checked={value === n}
                onChange={() => onChange(n)}
                className="sr-only peer"
              />
              <Star
                aria-hidden="true"
                className={cn(
                  "h-7 w-7 transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-ink rounded-sm",
                  n <= shown ? "fill-accent-orange text-accent-orange" : "text-ink/25"
                )}
              />
              <span className="sr-only">
                {n} star{n === 1 ? "" : "s"}: {STAR_WORDS[n]}
              </span>
            </label>
          ))}
        </div>
        <span className="font-secondary text-xs text-ink/70" aria-live="polite">
          {STAR_WORDS[shown]}
        </span>
      </div>
    </fieldset>
  );
}

/** One review, with the seller's answer under it. */
export function ReviewItem({ review, onReport }: { review: PublicReviewDTO; onReport?: () => void }) {
  return (
    <article className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Stars value={review.rating} />
        <span className="font-secondary text-xs font-semibold text-ink">{review.buyerName}</span>
        <span className="font-mono text-caption uppercase tracking-wider text-trust-strong">Verified purchase</span>
        <span className="font-secondary text-xs text-ink/55">{shortDate(review.createdAt)}</span>
      </div>
      {review.item && <p className="font-secondary text-xs text-ink/60">Bought: {review.item}</p>}
      {review.hidden ? (
        <p className="font-secondary text-xs italic text-ink/55">
          This review&apos;s comment was removed for breaking our rules. Its rating still counts.
        </p>
      ) : (
        review.comment && (
          <p className="font-secondary text-sm text-ink/85 leading-relaxed whitespace-pre-line break-words">{review.comment}</p>
        )
      )}
      {review.reply && !review.hidden && (
        <div className="ml-3 border-l-2 border-ink-faint pl-3 space-y-1">
          <span className="flex items-center gap-1.5 font-mono text-caption uppercase tracking-wider font-bold text-ink/60">
            <MessageSquareReply className="h-3 w-3" aria-hidden="true" />
            Seller&apos;s answer · {shortDate(review.repliedAt)}
          </span>
          <p className="font-secondary text-xs text-ink/80 leading-relaxed whitespace-pre-line break-words">{review.reply}</p>
        </div>
      )}
      {onReport && !review.hidden && (
        <button
          type="button"
          onClick={onReport}
          className="inline-flex items-center gap-1 font-secondary text-xs text-ink/50 underline-offset-2 hover:text-state-error hover:underline"
        >
          <Flag className="h-3 w-3" aria-hidden="true" />
          Report this review
        </button>
      )}
    </article>
  );
}

/**
 * Escrow room: the buyer rates the seller once the trade has ended; the
 * seller sees it and can answer once. Shows nothing while there's nothing to
 * do or see. refreshKey reloads it (e.g. when the order's state changes).
 */
export function OrderReviewPanel({ orderId, isSeller, refreshKey }: { orderId: string; isSeller: boolean; refreshKey?: string }) {
  const [view, setView] = useState<OrderReviewDTO | null>(null);
  const [reloads, setReloads] = useState(0);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    void reviewsApi.forOrder(orderId).then((res) => {
      if (!cancelled && res.ok && res.data) setView(res.data);
    });
    return () => {
      cancelled = true;
    };
  }, [orderId, refreshKey, reloads]);

  if (!view || (!view.review && !view.canReview)) return null;

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rating < 1) {
      setError("Choose from 1 to 5 stars.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await reviewsApi.submit(orderId, { rating, comment: comment.trim() || undefined });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Your review didn't go through. Please try again.");
      return;
    }
    setReloads((n) => n + 1);
  };

  const submitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) {
      setError("Write your answer first.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await reviewsApi.reply(orderId, reply.trim());
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Your answer didn't go through. Please try again.");
      return;
    }
    setReloads((n) => n + 1);
  };

  return (
    <section className="border border-ink-faint bg-surface p-6 space-y-4 rounded-card" aria-labelledby="order-review-title">
      <div className="flex items-center gap-2.5 pb-3.5 border-b border-ink-faint">
        <div className="flex h-8 w-8 items-center justify-center bg-ink text-white">
          <Star className="h-4 w-4 text-accent-orange" aria-hidden="true" />
        </div>
        <div>
          <h2 id="order-review-title" className="font-primary text-sm font-bold tracking-[-0.02em] text-ink block">
            {view.review ? (isSeller ? "The buyer's review" : "Your review") : "Rate the seller"}
          </h2>
          <span className="font-mono text-caption uppercase tracking-wider text-ink/60">
            {view.review ? "Shown on the seller's listings" : `Open until ${shortDate(view.reviewableUntil)}`}
          </span>
        </div>
      </div>

      {view.review ? (
        <>
          <ReviewItem review={view.review} onReport={isSeller ? () => setReporting(true) : undefined} />
          {view.canReply && (
            <form onSubmit={submitReply} className="space-y-2 border-t border-ink-faint pt-4">
              <label htmlFor="review-reply" className={labelClass}>
                Answer publicly (once)
              </label>
              <textarea
                id="review-reply"
                rows={3}
                maxLength={MAX_TEXT}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                placeholder="Thank the buyer, or explain what happened. Everyone who reads the review sees your answer."
                className="w-full border border-ink-faint bg-surface p-3 text-sm text-ink placeholder:text-ink/40 focus:outline-none focus:border-ink rounded-ui"
              />
              <p className="font-secondary text-xs text-ink/55">
                You can answer once and can&apos;t change it. If the review is abusive, report it instead.
              </p>
              {error && (
                <p role="alert" className="font-secondary text-xs text-state-error-strong">
                  {error}
                </p>
              )}
              <button type="submit" disabled={busy} className={primaryButton}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Post answer
              </button>
            </form>
          )}
        </>
      ) : (
        <form onSubmit={submitReview} className="space-y-4">
          <p className="font-secondary text-xs text-ink/75 leading-relaxed">
            How was buying from this seller? Your rating and comment appear on their listings with your first name.
            You can only review once, and can&apos;t change it afterwards.
          </p>
          <StarPicker
            value={rating}
            onChange={(n) => {
              setRating(n);
              setError(null);
            }}
          />
          <div className="space-y-1.5">
            <label htmlFor="review-comment" className={labelClass}>
              Comment (optional)
            </label>
            <textarea
              id="review-comment"
              rows={3}
              maxLength={MAX_TEXT}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Was the gadget as described? How was delivery and talking to the seller?"
              className="w-full border border-ink-faint bg-surface p-3 text-sm text-ink placeholder:text-ink/40 focus:outline-none focus:border-ink rounded-ui"
            />
            <p className="font-secondary text-xs text-ink/55">
              Don&apos;t include phone numbers, addresses or anyone&apos;s private details.
            </p>
          </div>
          {error && (
            <p role="alert" className="font-secondary text-xs text-state-error-strong">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Post review
          </button>
        </form>
      )}

      {reporting && view.review && (
        <ReportDialog
          targetType="review"
          targetId={view.review.id}
          targetName={`${view.review.buyerName}'s review`}
          onClose={() => setReporting(false)}
        />
      )}
    </section>
  );
}

/** The seller's rating in a line: "4.8 ★★★★★ · 12 reviews", or "No reviews yet". */
export function RatingSummary({ avg, count, className }: { avg: number; count: number; className?: string }) {
  if (count === 0) {
    return <span className={cn("font-secondary text-xs text-ink/60", className)}>No reviews yet</span>;
  }
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-secondary text-xs text-ink/75", className)}>
      <span className="font-mono font-bold text-ink">{avg.toFixed(1)}</span>
      <Stars value={avg} />
      <span>
        · {count} review{count === 1 ? "" : "s"}
      </span>
    </span>
  );
}

/**
 * Listing page: the seller's rating, completed sales and reviews, newest
 * first, 10 at a time.
 */
export function SellerReviews({ sellerId }: { sellerId: string }) {
  const { userId } = useAuth();
  const [data, setData] = useState<SellerReviewsDTO | null>(null);
  const [reviews, setReviews] = useState<PublicReviewDTO[]>([]);
  const [open, setOpen] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reporting, setReporting] = useState<PublicReviewDTO | null>(null);

  useEffect(() => {
    if (!sellerId) return;
    let cancelled = false;
    void reviewsApi.forSeller(sellerId, 1).then((res) => {
      if (cancelled || !res.ok || !res.data) return;
      setData(res.data);
      setReviews(res.data.reviews);
    });
    return () => {
      cancelled = true;
    };
  }, [sellerId]);

  if (!data) return null;

  const loadMore = async () => {
    setLoadingMore(true);
    const res = await reviewsApi.forSeller(sellerId, data.page + 1);
    setLoadingMore(false);
    if (res.ok && res.data) {
      setData(res.data);
      setReviews((prev) => [...prev, ...res.data!.reviews]);
    }
  };

  const canReport = Boolean(userId) && userId !== sellerId;

  return (
    <div className="space-y-3 border-t border-ink-faint pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RatingSummary avg={data.ratingAvg} count={data.ratingCount} />
        <span className="font-secondary text-xs text-ink/60">
          {data.completedSales} completed sale{data.completedSales === 1 ? "" : "s"}
        </span>
      </div>

      {data.ratingCount > 0 && (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="-mx-1 inline-flex min-h-11 items-center px-1 font-secondary text-sm font-semibold text-ink underline underline-offset-4 hover:text-accent-orange focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            {open ? "Hide reviews" : `Read ${data.ratingCount === 1 ? "the review" : `the ${data.ratingCount} reviews`}`}
          </button>

          {open && (
            <div className="space-y-4">
              <ul className="space-y-1" aria-label="Reviews by star rating">
                {[5, 4, 3, 2, 1].map((n) => {
                  const c = data.stars[n - 1] ?? 0;
                  return (
                    <li key={n} className="flex items-center gap-2 font-secondary text-xs text-ink/70">
                      <span className="w-12 shrink-0">{n} star{n === 1 ? "" : "s"}</span>
                      <span className="h-1.5 flex-1 bg-ink/10 rounded-full overflow-hidden" aria-hidden="true">
                        <span
                          className="block h-full bg-accent-orange"
                          style={{ width: `${data.ratingCount ? (c / data.ratingCount) * 100 : 0}%` }}
                        />
                      </span>
                      <span className="w-6 text-right font-mono">{c}</span>
                    </li>
                  );
                })}
              </ul>
              <div className="space-y-4 divide-y divide-ink-faint">
                {reviews.map((r) => (
                  <div key={r.id} className="pt-4 first:pt-0">
                    <ReviewItem review={r} onReport={canReport ? () => setReporting(r) : undefined} />
                  </div>
                ))}
              </div>
              {reviews.length < data.total && (
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="w-full h-10 rounded-full border border-ink-faint bg-surface hover:bg-paper disabled:opacity-60 text-ink text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2"
                >
                  {loadingMore && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  More reviews
                </button>
              )}
            </div>
          )}
        </>
      )}

      {reporting && (
        <ReportDialog
          targetType="review"
          targetId={reporting.id}
          targetName={`${reporting.buyerName}'s review`}
          onClose={() => setReporting(null)}
        />
      )}
    </div>
  );
}
