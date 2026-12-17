"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, Lock, Pencil, Plus, Radio, ShoppingBag, Trash2, Truck } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { MediaPhoto } from "@/components/ui/MediaPhoto";
import { PageHeading } from "@/components/ui/page-heading";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { StatusChip, type ChipTone } from "@/components/ui/status-chip";
import { ListSkeleton, LoadError } from "@/components/ui/states";
import { listingDeliveryMethods, listingsApi, type BackendListingDTO } from "@/lib/api";
import { listingPhotoUrls } from "@/lib/listingView";
import { cn } from "@/lib/utils";
import { SellerStrikesNotice } from "@/components/seller/SellerStrikesNotice";
import { CourierPausedNotice } from "@/components/seller/CourierPausedNotice";
import { useCourierEnabled } from "@/components/delivery/courier";

/**
 * Screen: Your listings (seller)
 * Route: app/(protected)/seller/listings/page.tsx
 *
 * Every listing the seller has published, with edit, unpublish or relist,
 * and delete. A listing with an open order, or a sold one, can't be changed.
 */

type Filter = "all" | "live" | "removed" | "locked" | "sold";

const STATUS: Record<string, { label: string; tone: ChipTone; icon: React.ComponentType<{ className?: string }>; hint: string }> = {
  live: { label: "Live", tone: "green", icon: Radio, hint: "Buyers can see and buy it." },
  removed: { label: "Unpublished", tone: "slate", icon: EyeOff, hint: "Hidden from buyers. Relist it when you're ready." },
  locked: { label: "Order open", tone: "amber", icon: Lock, hint: "A buyer has an order on it, so it can't be changed for now." },
  sold: { label: "Sold", tone: "blue", icon: ShoppingBag, hint: "Sold listings stay here as a record." },
};

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "live", label: "Live" },
  { id: "removed", label: "Unpublished" },
  { id: "locked", label: "Order open" },
  { id: "sold", label: "Sold" },
];

const naira = (amount: number) => `₦${Math.round(amount).toLocaleString("en-NG")}`;
const titleOf = (l: BackendListingDTO) => [l.brand, l.model, l.storage].filter(Boolean).join(" ") || "Untitled gadget";

export default function MyListingsPage() {
  const [listings, setListings] = useState<BackendListingDTO[] | null>(null);
  // false while Courier via Scrowpoint is paused (null while asking, so no flash).
  const courierOn = useCourierEnabled();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [deleting, setDeleting] = useState<BackendListingDTO | null>(null);
  const [discarding, setDiscarding] = useState(false);

  const load = useCallback(async () => {
    const res = await listingsApi.mine();
    if (!res.ok) {
      setLoadError(res.error || "Check your connection and try again.");
      return;
    }
    setLoadError(null);
    setListings(res.data ?? []);
  }, []);

  useEffect(() => {
    // load() only sets state once the request answers.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Opening the sell page saves an empty draft, so only remind the seller
  // once they've put something in it.
  const draft = (listings ?? []).find(
    (l) => l.status === "draft" && Boolean(l.brand || l.model || l.price > 0 || l.imei || l.description || l.locationCity || l.media?.length),
  );
  const published = (listings ?? []).filter((l) => l.status !== "draft");
  const shown = filter === "all" ? published : published.filter((l) => l.status === filter);
  const countOf = (f: Filter) => (f === "all" ? published.length : published.filter((l) => l.status === f).length);

  const act = async (id: string, action: "unpublish" | "relist") => {
    setBusyId(id);
    setRowError(null);
    const res = await listingsApi[action](id);
    setBusyId(null);
    if (!res.ok) {
      const message = res.error || "That didn't work. Try again.";
      setRowError({ id, message: message.charAt(0).toUpperCase() + message.slice(1) });
      return;
    }
    await load();
  };

  /** Throws so the confirm dialog shows what went wrong. */
  const discardDraft = async () => {
    if (!draft) return;
    const res = await listingsApi.discardDraft();
    if (!res.ok) throw new Error(res.error || "We couldn't discard it. Try again.");
    await load();
  };

  /** Throws so the confirm dialog shows what went wrong. */
  const remove = async () => {
    if (!deleting) return;
    const res = await listingsApi.remove(deleting.id);
    if (!res.ok) throw new Error(res.error || "We couldn't delete it. Try again.");
    await load();
  };

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />

      <main className="w-full flex-1 py-8 sm:py-12">
        <div className="mx-auto max-w-5xl space-y-6 px-4 sm:px-8">
          <PageHeading
            back={{ href: "/seller/dashboard", label: "Selling" }}
            title="Your listings"
            description="Change a price or delivery, hide a gadget for a while, or delete it."
            actions={
              <ButtonLink href="/seller/post-gadget" leadingIcon={<Plus aria-hidden="true" />}>
                Post a gadget
              </ButtonLink>
            }
          />

          <SellerStrikesNotice />

          {draft && (
            <div className="flex flex-col gap-3 rounded-card border border-ink/15 bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-base">
                You have an unfinished listing{draft.brand || draft.model ? `: ${titleOf(draft)}` : ""}.
              </p>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setDiscarding(true)}>
                  Discard
                </Button>
                <ButtonLink href="/seller/post-gadget" variant="secondary">
                  Finish it
                </ButtonLink>
              </div>
            </div>
          )}

          {loadError ? (
            <LoadError title="We couldn't load your listings" description={loadError} onRetry={load} />
          ) : listings === null ? (
            <ListSkeleton rows={4} />
          ) : published.length === 0 ? (
            <EmptyState
              title="No listings yet"
              description="When you post a gadget it shows up here, and you can edit, hide or delete it."
              figure={<StateFigure kind="empty-shelf" />}
              actionLabel="Post a gadget"
              actionHref="/seller/post-gadget"
            />
          ) : (
            <>
              <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
                <div className="flex w-max gap-2" role="group" aria-label="Show listings">
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={filter === f.id}
                      onClick={() => setFilter(f.id)}
                      className={cn(
                        "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2",
                        filter === f.id
                          ? "border-ink bg-ink font-semibold text-surface"
                          : "border-ink/20 bg-surface text-ink hover:border-ink"
                      )}
                    >
                      {f.label}
                      <span className={cn("tabular-nums", filter === f.id ? "text-surface/70" : "text-ink-medium")}>{countOf(f.id)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {shown.length === 0 ? (
                <p className="rounded-card border border-dashed border-ink/20 p-8 text-center text-base text-ink-medium">
                  No {FILTERS.find((f) => f.id === filter)?.label.toLowerCase()} listings.
                </p>
              ) : (
                <ul className="divide-y divide-ink/10 overflow-hidden rounded-card border border-ink/15 bg-surface">
                  {shown.map((l) => {
                    const status = STATUS[l.status] ?? STATUS.live;
                    const photo = listingPhotoUrls(l, 160)[0];
                    const busy = busyId === l.id;
                    const canChange = l.status === "live" || l.status === "removed";
                    const needsDelivery =
                      canChange && !l.deliveryFeeMode && !listingDeliveryMethods(l).every((m) => m === "local_handoff");
                    const editHref = `/seller/listings/${encodeURIComponent(l.id)}/edit`;
                    return (
                      <li key={l.id} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
                        <div className="flex min-w-0 flex-1 items-start gap-4">
                          <div className="size-16 shrink-0 overflow-hidden rounded-ui border border-ink/10 bg-paper sm:size-20">
                            {photo && (
                              <MediaPhoto src={photo} widths={[160, 320]} sizes="80px" alt="" className="size-full object-cover" />
                            )}
                          </div>
                          <div className="min-w-0 space-y-1.5">
                            <Link
                              href={`/gadget/${encodeURIComponent(l.id)}`}
                              className="block truncate text-base font-semibold text-ink hover:underline hover:underline-offset-4"
                            >
                              {titleOf(l)}
                            </Link>
                            <p className="text-base font-semibold tabular-nums">{naira(l.price)}</p>
                            <div className="flex flex-wrap items-center gap-2">
                              <StatusChip tone={status.tone} icon={status.icon} size="sm">
                                {status.label}
                              </StatusChip>
                              <span className="text-sm text-ink-medium">
                                {l.status === "removed" && l.refundedBackAt
                                  ? "Back with you after a refund. Check it, then relist."
                                  : status.hint}
                              </span>
                            </div>
                            {canChange && l.deliveryFeeMode === "courier" && courierOn === false && <CourierPausedNotice />}
                            {needsDelivery && (
                              <p className="flex items-start gap-1.5 text-sm text-state-warning-strong">
                                <Truck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                                <span>
                                  Buyers can&apos;t order until you{" "}
                                  <Link href={editHref} className="font-medium underline underline-offset-4">
                                    add delivery details
                                  </Link>
                                  .
                                </span>
                              </p>
                            )}
                          </div>
                        </div>

                        {canChange && (
                          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                            <ButtonLink href={editHref} variant="secondary" leadingIcon={<Pencil aria-hidden="true" />}>
                              Edit
                            </ButtonLink>
                            {l.status === "live" ? (
                              <Button
                                variant="secondary"
                               
                                loading={busy}
                                disabled={busy}
                                onClick={() => act(l.id, "unpublish")}
                                leadingIcon={busy ? undefined : <EyeOff aria-hidden="true" />}
                              >
                                Unpublish
                              </Button>
                            ) : (
                              <Button
                               
                                loading={busy}
                                disabled={busy}
                                onClick={() => act(l.id, "relist")}
                                leadingIcon={busy ? undefined : <Eye aria-hidden="true" />}
                              >
                                Relist
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              disabled={busy}
                              onClick={() => setDeleting(l)}
                              aria-label={`Delete ${titleOf(l)}`}
                              className="text-ink-medium hover:text-state-error-strong"
                            >
                              <Trash2 aria-hidden="true" />
                            </Button>
                          </div>
                        )}

                        {rowError?.id === l.id && (
                          <p role="alert" className="text-sm text-state-error-strong sm:basis-full">
                            {rowError.message}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleting ? `Delete ${titleOf(deleting)}?` : "Delete this listing?"}
        description="It's removed for good and buyers can't see it. To sell it again you'd post it from the start. If you only want to hide it for a while, unpublish it instead."
        confirmLabel="Delete it"
        cancelLabel="Keep it"
        tone="danger"
        onConfirm={remove}
      />

      <ConfirmDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title="Discard your unfinished listing?"
        description="Its details and photos are deleted and it won't be published. You can start a new listing any time."
        confirmLabel="Discard it"
        cancelLabel="Keep it"
        tone="danger"
        onConfirm={discardDraft}
      />

      <DashboardUtilityBar />
    </div>
  );
}
