"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, Clock, Package, Plus, Search, Smartphone, Truck, Undo2, XCircle } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { MediaPhoto } from "@/components/ui/MediaPhoto";
import { PageHeading } from "@/components/ui/page-heading";
import { ButtonLink } from "@/components/ui/button";
import { LoadError, ListSkeleton } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { InfoTip } from "@/components/ui/info-tip";
import { StatusChip, type ChipTone } from "@/components/ui/status-chip";
import { formatCurrency } from "@/lib/currency";
import { mediaImageUrl } from "@/lib/mediaUrl";
import { listingPhotoUrls } from "@/lib/listingView";
import { listingsApi, ordersApi, paymentsApi, type BackendListingDTO, type BackendOrderDTO } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SellerStrikesNotice } from "@/components/seller/SellerStrikesNotice";
import { disputeNeedsSeller, sellerOrderMoney } from "@/components/seller/sellerOrderMoney";

/**
 * The seller dashboard (R16, context_docs/17_ui_redesign.md).
 *
 * In the order a seller needs it: what needs them now (orders to ship,
 * problems to answer), their money, what they have for sale, then every
 * order. Each part loads on its own and says so when it can't.
 */

type Money = { inEscrow: number; inDispute: number; onItsWay: number; paidOut: number };
type Load<T> = { data: T | null; error: string | null };

export interface SellerDashboardPageProps {
  onNavigateEscrowRoom?: (orderId: string) => void;
  /** Kept for the /pages preview; the page links directly now. */
  onNavigateHome?: () => void;
  onNavigateWallet?: () => void;
}

export default function SellerDashboardPage({ onNavigateEscrowRoom }: SellerDashboardPageProps) {
  const [orders, setOrders] = useState<Load<BackendOrderDTO[]>>({ data: null, error: null });
  const [money, setMoney] = useState<Load<Money>>({ data: null, error: null });
  const [listings, setListings] = useState<Load<BackendListingDTO[]>>({ data: null, error: null });

  const loadOrders = useCallback(async () => {
    const res = await ordersApi.list("seller");
    setOrders(res.ok && res.data ? { data: res.data.items ?? [], error: null } : { data: null, error: res.error || "Check your connection and try again." });
  }, []);
  const loadMoney = useCallback(async () => {
    const res = await paymentsApi.getEarningsSummary();
    setMoney(
      res.ok && res.data
        ? {
            data: {
              inEscrow: res.data.pendingBalance ?? 0,
              inDispute: res.data.inDisputeBalance ?? 0,
              onItsWay: res.data.availableBalance ?? 0,
              paidOut: res.data.totalPaidOut ?? 0,
            },
            error: null,
          }
        : { data: null, error: res.error || "Check your connection and try again." },
    );
  }, []);
  const loadListings = useCallback(async () => {
    const res = await listingsApi.mine();
    setListings(res.ok && Array.isArray(res.data) ? { data: res.data, error: null } : { data: null, error: res.error || "Check your connection and try again." });
  }, []);

  useEffect(() => {
    // Each part fills in as its request returns.
    void Promise.resolve().then(() => Promise.all([loadOrders(), loadMoney(), loadListings()]));
  }, [loadOrders, loadMoney, loadListings]);

  const all = orders.data ?? [];
  const needsYou = all.flatMap((o) => {
    const action = needsYouAction(o);
    return action ? [{ order: o, action }] : [];
  });
  const live = (listings.data ?? []).filter((l) => l.status === "live");
  const orderHref = (o: BackendOrderDTO) => `/escrow/${encodeURIComponent(o.id)}`;

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />

      <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-8 sm:px-8 sm:py-12">
        <PageHeading
          title="Selling"
          description="Ship what's paid for, follow each buyer's 48-hour check, and see your money."
          actions={
            <>
              <ButtonLink href="/seller/listings" variant="secondary">Your listings</ButtonLink>
              <ButtonLink href="/seller/post-gadget" leadingIcon={<Plus />}>Sell a gadget</ButtonLink>
            </>
          }
        />

        <SellerStrikesNotice />

        <div className="grid gap-10 lg:grid-cols-[1fr_340px] lg:grid-rows-[auto_1fr] lg:gap-x-12">
            {/* 1. Needs you */}
            <section aria-labelledby="needs-you" className="min-w-0 lg:col-start-1">
              <SectionTitle id="needs-you" count={orders.data ? needsYou.length : undefined}>Needs you</SectionTitle>
              {orders.error ? (
                <LoadError compact title="We couldn't load your orders" onRetry={loadOrders} />
              ) : !orders.data ? (
                <ListSkeleton rows={1} />
              ) : needsYou.length === 0 ? (
                <p className="flex items-center gap-3 rounded-card border border-ink-faint bg-surface px-5 py-4 text-base text-ink-medium">
                  <CheckCircle2 className="size-5 shrink-0 text-trust-strong" aria-hidden="true" />
                  Nothing needs you right now. We&apos;ll email you when an order is paid.
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {needsYou.map(({ order: o, action }) => {
                    const s = STATUS[stateOf(o)] ?? STATUS.created!;
                    return (
                      <li key={o.id}>
                        <Link
                          href={orderHref(o)}
                          onClick={(e) => {
                            if (onNavigateEscrowRoom) {
                              e.preventDefault();
                              onNavigateEscrowRoom(o.id);
                            }
                          }}
                          className={cn(
                            "group flex items-center gap-4 rounded-card border bg-surface p-4 transition-colors hover:border-ink/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink",
                            s.tone === "red" ? "border-state-error-strong/40" : "border-ink/25",
                          )}
                        >
                          <Thumb order={o} />
                          <div className="min-w-0 flex-1">
                            <p className={cn("flex items-center gap-1.5 text-sm font-semibold", s.tone === "red" ? "text-state-error-strong" : "text-ink")}>
                              <s.icon className="size-4" aria-hidden="true" />
                              {action}
                            </p>
                            <p className="mt-0.5 line-clamp-2 text-base font-medium">{titleOf(o)}</p>
                            <p className="text-sm text-ink-medium">
                              {o.buyerName || "Buyer"} · {formatCurrency(Math.round(priceOf(o) * 100))}
                              {(o.deliveryFee ?? 0) > 0 && ` + ${formatCurrency(Math.round((o.deliveryFee ?? 0) * 100))} delivery`}
                            </p>
                          </div>
                          <span className="hidden items-center gap-1 text-sm font-semibold sm:inline-flex">
                            Open order
                            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />
                          </span>
                          <ChevronRight className="size-5 text-ink/50 sm:hidden" aria-hidden="true" />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

          <aside className="flex flex-col gap-10 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            {/* 2. Money */}
            <section aria-labelledby="money">
              <SectionTitle id="money">Your money</SectionTitle>
              {money.error ? (
                <LoadError compact title="We couldn't load your money" onRetry={loadMoney} />
              ) : (
                <div className="rounded-card bg-ink p-5 text-surface">
                  <p className="flex items-center gap-1.5 text-sm text-surface/70">
                    Held in escrow
                    <InfoTip label="About money held in escrow">
                      What buyers have paid for your orders that is on its way to you, including rulings in your favour. Each one is
                      paid to you when the buyer accepts the gadget, or when their 48-hour check ends with no problem reported. Money in
                      an open dispute, or ruled back to the buyer, isn&apos;t counted here.
                    </InfoTip>
                  </p>
                  {money.data ? (
                    <p className="mt-1 font-primary text-3xl font-semibold tracking-[-0.03em] tabular-nums">{formatCurrency(money.data.inEscrow * 100)}</p>
                  ) : (
                    <Skeleton className="mt-2 h-8 w-40 bg-surface/15" />
                  )}
                  <p className="mt-1 text-sm text-surface/70">Paid to you once each buyer&apos;s check ends.</p>
                  {money.data && money.data.inDispute > 0 && (
                    <p className="mt-3 flex items-center gap-1.5 text-sm text-surface/80">
                      <span>
                        In dispute: <span className="font-semibold tabular-nums">{formatCurrency(money.data.inDispute * 100)}</span>
                      </span>
                      <InfoTip label="About money in dispute">
                        Held while a buyer&apos;s problem is decided. You get it only if the decision goes your way.
                      </InfoTip>
                    </p>
                  )}
                  <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-surface/15 pt-4">
                    <div>
                      <dt className="flex items-start gap-1 text-sm text-surface/70">
                        On its way to your bank
                        <InfoTip label="About money on its way">
                          Released to you but not in your bank yet: being sent, or held up. Your wallet shows each payout and why one is
                          held.
                        </InfoTip>
                      </dt>
                      <dd className="mt-0.5 font-primary text-lg font-semibold tabular-nums">{money.data ? formatCurrency(money.data.onItsWay * 100) : "…"}</dd>
                    </div>
                    <div>
                      <dt className="text-sm text-surface/70">Paid out so far</dt>
                      <dd className="mt-0.5 font-primary text-lg font-semibold tabular-nums">{money.data ? formatCurrency(money.data.paidOut * 100) : "…"}</dd>
                    </div>
                  </dl>
                  <Link
                    href="/seller/wallet"
                    className="mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-ui text-sm font-semibold underline decoration-surface/40 underline-offset-4 hover:decoration-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface"
                  >
                    Wallet and payouts
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </section>

            {/* 4. For sale */}
            <section aria-labelledby="for-sale">
              <SectionTitle id="for-sale" count={listings.data ? live.length : undefined} aside={<TextLink href="/seller/listings">Manage</TextLink>}>
                For sale
              </SectionTitle>
              {listings.error ? (
                <LoadError compact title="We couldn't load your listings" onRetry={loadListings} />
              ) : !listings.data ? (
                <ListSkeleton rows={2} />
              ) : live.length === 0 ? (
                <div className="rounded-card border border-dashed border-ink/30 px-5 py-8 text-center">
                  <p className="font-medium">Nothing for sale</p>
                  <p className="mt-1 text-sm text-ink-medium">List a gadget in a few minutes. Buyers pay into escrow first.</p>
                  <ButtonLink href="/seller/post-gadget" variant="secondary" className="mt-4" leadingIcon={<Plus />}>
                    Sell a gadget
                  </ButtonLink>
                </div>
              ) : (
                <ul className="flex flex-col gap-2">
                  {live.slice(0, 4).map((l) => {
                    const photo = listingPhotoUrls(l, 160)[0];
                    return (
                      <li key={l.id}>
                        <Link
                          href={`/gadget/${l.id}`}
                          className="flex items-center gap-3 rounded-card p-2 transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                        >
                          <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-ui bg-surface-muted">
                            {photo ? (
                              <MediaPhoto src={photo} widths={[112, 224]} sizes="56px" alt="" className="size-full object-cover" />
                            ) : (
                              <Smartphone className="size-5 text-ink/40" aria-hidden="true" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-base font-medium">{[l.brand, l.model, l.storage].filter(Boolean).join(" ")}</span>
                            <span className="block text-sm tabular-nums text-ink-medium">{formatCurrency(Math.round(l.price * 100))}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                  {live.length > 4 && (
                    <li className="px-2 pt-1">
                      <TextLink href="/seller/listings">See all {live.length}</TextLink>
                    </li>
                  )}
                </ul>
              )}
            </section>
          </aside>
            {/* 3. Every order */}
            <section aria-labelledby="orders" className="min-w-0 lg:col-start-1">
              <SectionTitle id="orders" count={orders.data ? all.length : undefined}>Orders</SectionTitle>
              {orders.error ? (
                <LoadError compact title="We couldn't load your orders" onRetry={loadOrders} />
              ) : !orders.data ? (
                <ListSkeleton rows={3} />
              ) : all.length === 0 ? (
                <div className="rounded-card border border-dashed border-ink/30 px-6 py-10 text-center">
                  <Package className="mx-auto size-8 text-ink/40" aria-hidden="true" />
                  <p className="mt-3 font-medium">No orders yet</p>
                  <p className="mx-auto mt-1 max-w-sm text-sm text-ink-medium">When someone buys one of your gadgets, it shows here with what to do next.</p>
                </div>
              ) : (
                <ul className="divide-y divide-ink-faint overflow-hidden rounded-card border border-ink-faint bg-surface">
                  {all.map((o) => {
                    const s = STATUS[stateOf(o)] ?? STATUS.created!;
                    const m = sellerOrderMoney(o);
                    return (
                      <li key={o.id}>
                        <Link
                          href={orderHref(o)}
                          onClick={(e) => {
                            if (onNavigateEscrowRoom) {
                              e.preventDefault();
                              onNavigateEscrowRoom(o.id);
                            }
                          }}
                          className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink"
                        >
                          <Thumb order={o} small />
                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-2 text-base font-medium">{titleOf(o)}</p>
                            <p className="truncate text-sm text-ink-medium">
                              {o.buyerName || "Buyer"}
                              {dateOf(o) && ` · ${dateOf(o)}`}
                            </p>
                            {m.appealNote && <p className="text-sm text-ink-medium">{m.appealNote}</p>}
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            {m.amount === null ? (
                              <span className="text-sm text-ink-medium">{m.amountNote}</span>
                            ) : (
                              <span className="font-primary text-base font-semibold tabular-nums">
                                <span className="sr-only">{m.amountLabel} </span>
                                {formatCurrency(Math.round(m.amount * 100))}
                              </span>
                            )}
                            <StatusPill state={stateOf(o)} label={m.label ?? statusLabel(o, s.label)} />
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
        </div>
      </main>

      <DashboardUtilityBar />
    </div>
  );
}

function SectionTitle({ id, count, aside, children }: { id: string; count?: number; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-baseline justify-between gap-3">
      <h2 id={id} className="font-primary text-xl font-semibold tracking-[-0.02em]">
        {children}
        {count !== undefined && <span className="ml-2 font-secondary text-base font-normal text-ink-medium tabular-nums">{count}</span>}
      </h2>
      {aside}
    </div>
  );
}

function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center gap-1 rounded-ui text-sm font-semibold underline decoration-ink/25 underline-offset-4 hover:decoration-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
    >
      {children}
    </Link>
  );
}

function Thumb({ order, small }: { order: BackendOrderDTO; small?: boolean }) {
  const media = order.listing?.media?.find((m) => !m.mediaType || m.mediaType === "photo");
  return (
    <span className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-ui bg-surface-muted", small ? "size-12" : "size-16")}>
      {media ? (
        <MediaPhoto src={mediaImageUrl(media.mediaUrl, 160)} widths={[128, 256]} sizes="64px" alt="" className="size-full object-cover" />
      ) : (
        <Smartphone className="size-5 text-ink/40" aria-hidden="true" />
      )}
    </span>
  );
}

type Tone = ChipTone;
type Icon = React.ComponentType<{ className?: string }>;

/** What each order state means to the seller, in plain words. */
const STATUS: Record<string, { label: string; tone: Tone; needsYou?: boolean; action?: string; icon: Icon }> = {
  created: { label: "Waiting for payment", tone: "amber", icon: Clock },
  pending_payment: { label: "Waiting for payment", tone: "amber", icon: Clock },
  funds_held: { label: "Paid · ship it", tone: "blue", needsYou: true, action: "Paid. Pack and ship it", icon: Truck },
  cancel_pending: { label: "Cancelled · not sent in time", tone: "amber", needsYou: true, action: "Cancelled for not sending it. Sent it already? Show the waybill within 24 hours", icon: Clock },
  in_transit: { label: "On its way", tone: "violet", icon: Truck },
  inspection_period: { label: "Buyer is checking", tone: "cyan", icon: Search },
  // Whether a dispute needs the seller comes from the case (disputeNeedsSeller).
  disputed: { label: "Problem reported", tone: "red", icon: AlertTriangle },
  completed: { label: "Completed", tone: "green", icon: CheckCircle2 },
  released_manual: { label: "Completed", tone: "green", icon: CheckCircle2 },
  refunded: { label: "Refunded", tone: "slate", icon: Undo2 },
  cancelled: { label: "Cancelled", tone: "slate", icon: XCircle },
};

function StatusPill({ state, label }: { state: string; label: string }) {
  const s = STATUS[state];
  return (
    <StatusChip tone={s?.tone ?? "slate"} icon={s?.icon} size="sm">
      {label}
    </StatusChip>
  );
}

function stateOf(o: BackendOrderDTO): string {
  return (o.escrowState || o.status || "").toLowerCase();
}

function titleOf(o: BackendOrderDTO): string {
  return [o.listing?.brand, o.listing?.model, o.listing?.storage].filter(Boolean).join(" ") || o.listing_title || "Gadget";
}

function priceOf(o: BackendOrderDTO): number {
  return o.itemPrice ?? (o.amount_kobo ? o.amount_kobo / 100 : 0);
}

/** What the order needs from the seller now, or undefined when it's not their move. */
function needsYouAction(o: BackendOrderDTO): string | undefined {
  if (stateOf(o) === "disputed") return disputeNeedsSeller(o);
  if (stateOf(o) === "funds_held" && courierCollects(o)) return `Paid. Pack it for ${o.courier?.courierName || "the courier"}`;
  const s = STATUS[stateOf(o)];
  return s?.needsYou ? s.action : undefined;
}

function dateOf(o: BackendOrderDTO): string {
  const created = o.createdAt || o.created_at;
  return created ? new Date(created).toLocaleDateString("en-NG", { day: "numeric", month: "short" }) : "";
}

/** "Buyer is checking · 14h left" while the 48-hour check runs. */
/** Scrowpoint booked the courier and it hasn't failed to collect: the seller packs, nothing to send by hand. */
function courierCollects(o: BackendOrderDTO): boolean {
  const status = o.courier?.bookingStatus;
  return (status === "booked" || status === "booking") && !o.courier?.pickupFailedAt;
}

function statusLabel(o: BackendOrderDTO, base: string): string {
  if (stateOf(o) === "funds_held" && courierCollects(o)) return "Paid · pack it";
  const ends = o.inspectionExpiresAt || o.inspection_expires_at;
  if (stateOf(o) !== "inspection_period" || !ends) return base;
  const ms = Date.parse(ends) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return base;
  return `${base} · ${Math.max(1, Math.floor(ms / 3_600_000))}h left`;
}
