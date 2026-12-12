"use client";

import React, { useEffect, useRef, useState } from "react";
import { Flag, Loader2, X, CheckCircle2 } from "lucide-react";
import { reportsApi, REPORT_CATEGORIES, type ReportCategory, type ReportTargetType } from "@/lib/api";
import { cn } from "@/lib/utils";

const MIN_DETAILS = 10;
const MAX_DETAILS = 1000;

/** What can be wrong with a review: a narrower list than for listings. */
const REVIEW_CATEGORIES: { value: ReportCategory; label: string; hint: string }[] = [
  { value: "abusive", label: "Abusive or threatening", hint: "Insults, threats, hate, or someone's private details" },
  { value: "misleading", label: "Not about this trade", hint: "Untrue, or about a different order or person" },
  { value: "other", label: "Something else", hint: "" },
];

interface ReportDialogProps {
  targetType: ReportTargetType;
  targetId: string;
  /** What's being reported, e.g. "Apple iPhone 13" or the seller's name. */
  targetName: string;
  onClose: () => void;
}

/**
 * Report a listing or an account to the Scrowpoint team. The reporter is
 * told once it's been reviewed, but never what happened to the other person.
 */
export function ReportDialog({ targetType, targetId, targetName, onClose }: ReportDialogProps) {
  const [category, setCategory] = useState<ReportCategory | "">("");
  const [details, setDetails] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const trimmed = details.trim();
  const canSend = category !== "" && trimmed.length >= MIN_DETAILS && !submitting;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!category || !canSend) return;
    setSubmitting(true);
    setError("");
    const res = await reportsApi.create({ targetType, targetId, category, reason: trimmed });
    setSubmitting(false);
    if (res.ok) {
      setSent(true);
    } else if (res.status === 401) {
      setError("Sign in to send a report.");
    } else {
      setError(res.error || "We couldn't send your report. Please try again.");
    }
  };

  const what = targetType === "listing" ? "listing" : targetType === "review" ? "review" : "seller";
  const categories = targetType === "review" ? REVIEW_CATEGORIES : REPORT_CATEGORIES;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-lg border border-ink/15 bg-surface p-6 shadow-2xl overflow-y-auto max-h-[90vh] space-y-5 rounded-card">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-ink-faint">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-state-error/10 text-state-error">
              <Flag className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <span className="font-mono text-caption font-bold uppercase tracking-wider text-ink/60">
                Report this {what}
              </span>
              <h2 id="report-title" className="font-primary text-lg font-bold tracking-[-0.03em] text-ink truncate">
                {targetName}
              </h2>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 text-ink/60 hover:bg-surface-muted hover:text-ink rounded"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {sent ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 text-sm text-ink">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-trust mt-0.5" />
              <div className="space-y-2">
                <p className="font-bold">Thanks, we&apos;ve got your report.</p>
                <p className="text-ink/75">
                  Our team will look into it. We&apos;ll let you know once it&apos;s been reviewed, but to protect
                  everyone&apos;s privacy we don&apos;t share what happens to another account or listing.
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-5 rounded-full bg-ink text-white text-xs font-mono uppercase tracking-wider font-bold hover:bg-accent-orange"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-5">
            <fieldset className="space-y-2">
              <legend className="text-sm font-bold text-ink mb-2">What&apos;s wrong?</legend>
              {categories.map((c) => (
                <label
                  key={c.value}
                  className={cn(
                    "flex items-start gap-3 border p-3 cursor-pointer rounded-lg transition-colors",
                    category === c.value ? "border-ink bg-surface-muted" : "border-ink-faint hover:border-ink/40"
                  )}
                >
                  <input
                    type="radio"
                    name="report-category"
                    value={c.value}
                    checked={category === c.value}
                    onChange={() => setCategory(c.value)}
                    className="mt-1 accent-ink"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-ink">{c.label}</span>
                    {c.hint && <span className="block text-xs text-ink/65">{c.hint}</span>}
                  </span>
                </label>
              ))}
            </fieldset>

            <div className="space-y-1.5">
              <label htmlFor="report-details" className="text-sm font-bold text-ink">
                Tell us what happened
              </label>
              <textarea
                id="report-details"
                value={details}
                onChange={(e) => setDetails(e.target.value.slice(0, MAX_DETAILS))}
                rows={4}
                placeholder={
                  targetType === "review"
                    ? "What's wrong with this review? Tell us which words, and why."
                    : "What did you notice? Include anything that helps us check, like what the seller said."
                }
                className="w-full border border-ink-faint bg-paper p-3 text-sm text-ink rounded-lg focus:outline-none focus:border-ink"
              />
              <div className="flex justify-between text-xs text-ink/60">
                <span>{trimmed.length < MIN_DETAILS ? `At least ${MIN_DETAILS} characters` : " "}</span>
                <span>
                  {details.length}/{MAX_DETAILS}
                </span>
              </div>
            </div>

            {targetType === "review" ? (
              <p className="text-xs text-ink/65">
                The buyer won&apos;t see who reported their review. If it breaks our rules, we hide its comment; its
                stars still count towards the rating.
              </p>
            ) : (
              <p className="text-xs text-ink/65">
                The seller won&apos;t see who reported them. If you&apos;ve already paid for an order and something&apos;s
                wrong with it, open the order and choose Report a problem instead: that keeps your money held.
              </p>
            )}

            {error && (
              <p role="alert" className="text-sm text-state-error-strong">
                {error}
              </p>
            )}

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-5 rounded-full border border-ink/20 text-xs font-mono uppercase tracking-wider font-bold text-ink hover:bg-surface-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSend}
                className="h-10 px-5 rounded-full bg-ink text-white text-xs font-mono uppercase tracking-wider font-bold hover:bg-accent-orange disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Send report
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
