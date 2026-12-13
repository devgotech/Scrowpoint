"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { ArrowLeft, CheckCircle2, ChevronRight, Inbox, UserSearch } from "lucide-react";
import {
  adminApi,
  adminIdentityApi,
  type AccountRecoveryReviewDTO,
  type BusinessReviewDTO,
  type PayoutAccountReviewDTO,
  type PendingKYCReviewDTO,
} from "@/lib/api";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { LiveBadge } from "@/components/admin/LiveBadge";
import { QueueError, UpdatesBanner, describeChanges } from "@/components/admin/QueueUpdates";
import { useQueueWatch } from "@/components/admin/useQueueWatch";
import { useAuth } from "@/components/providers/AuthContext";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { LookupDialog } from "./LookupDialog";
import { BusinessDetail, IdCheckDetail, PayoutAccountDetail, RecoveryDetail, type Draft } from "./details";
import { deskCard, waitedFor } from "./deskParts";

/**
 * The identity review desk (R19): four queues as tabs, each a list on the
 * left (oldest first) and the selected item on the right. After a decision
 * the next item opens by itself. J / K move through the list from anywhere
 * on the page, and the arrow keys do while the list has focus. On phones the
 * list fills the screen and an item opens over it with "Back to list".
 */

type TabId = "kyc" | "recoveries" | "businesses" | "payoutAccounts";

const TABS: { id: TabId; label: string; what: string }[] = [
  { id: "kyc", label: "ID checks", what: "the ID checks" },
  { id: "recoveries", label: "Account recoveries", what: "the account recoveries" },
  { id: "businesses", label: "Business verification", what: "the business verifications" },
  { id: "payoutAccounts", label: "Payout accounts", what: "the payout accounts" },
];

const WATCHED: string[] = TABS.map((tab) => tab.id);

/** One row of a queue list, whatever kind of item it is. */
interface Row {
  id: string;
  name: string;
  kind: string;
  since: string;
  reason: string;
}

interface Lists {
  kyc: PendingKYCReviewDTO[] | null;
  recoveries: AccountRecoveryReviewDTO[] | null;
  businesses: BusinessReviewDTO[] | null;
  payoutAccounts: PayoutAccountReviewDTO[] | null;
}

const byOldest = (a: Row, b: Row) => new Date(a.since).getTime() - new Date(b.since).getTime();

function rowsOf(lists: Lists, tab: TabId): Row[] | null {
  switch (tab) {
    case "kyc":
      return (
        lists.kyc
          ?.map((item) => ({
            id: item.id,
            name: item.fullName || item.email,
            kind: item.source === "manual_upload" ? "ID upload" : item.status === "pending" ? "Waiting for Smile ID" : "Smile ID",
            since: item.submittedAt,
            reason: item.reason || (item.recoveryCheck ? "Recovered account: the ID must match the verified name" : item.idType || "Identity document"),
          }))
          .sort(byOldest) ?? null
      );
    case "recoveries":
      return (
        lists.recoveries
          ?.map(({ request, user }) => ({
            id: request.id,
            name: user?.name || user?.legalName || user?.email || "Unknown account",
            kind: "Lost authenticator",
            since: request.createdAt,
            reason: request.reason,
          }))
          .sort(byOldest) ?? null
      );
    case "businesses":
      return (
        lists.businesses
          ?.map(({ business, userEmail }) => ({
            id: business.id,
            name: business.businessName,
            kind: "CAC check",
            since: business.createdAt,
            reason: business.note || userEmail,
          }))
          .sort(byOldest) ?? null
      );
    case "payoutAccounts":
      return (
        lists.payoutAccounts
          ?.map(({ account, userEmail, legalName }) => ({
            id: account.id,
            name: account.accountName || userEmail,
            kind: account.accountType === "business" ? "Business account" : "Personal account",
            since: account.createdAt,
            reason: `Bank name doesn't match ${legalName || userEmail}`,
          }))
          .sort(byOldest) ?? null
      );
  }
}

const isTyping = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
};

function useNow(everyMs = 60_000) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, everyMs);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [everyMs]);
  return now;
}

export function IdentityDesk() {
  const { user: me } = useAuth();
  const now = useNow();

  const [lists, setLists] = useState<Lists>({ kyc: null, recoveries: null, businesses: null, payoutAccounts: null });
  const [failed, setFailed] = useState<Record<TabId, boolean>>({ kyc: false, recoveries: false, businesses: false, payoutAccounts: false });
  const [tab, setTab] = useState<TabId>("kyc");
  // Set once someone picks a tab (or the address names one), so the desk
  // stops choosing for them.
  const chosen = useRef(false);
  const [picked, setPicked] = useState<Partial<Record<TabId, string>>>({});
  // Phones only: whether the picked item is open over the list.
  const [reading, setReading] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [lookup, setLookup] = useState<{ open: boolean; query: string; run: number }>({ open: false, query: "", run: 0 });

  const listRef = useRef<HTMLUListElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (which: TabId) => {
    const res =
      which === "kyc"
        ? await adminApi.listPendingKYC()
        : which === "recoveries"
          ? await adminIdentityApi.recoveryRequests()
          : which === "businesses"
            ? await adminIdentityApi.businessReviews()
            : await adminIdentityApi.payoutReviews();
    if (!res.ok || !Array.isArray(res.data)) {
      setFailed((prev) => ({ ...prev, [which]: true }));
      return;
    }
    setFailed((prev) => ({ ...prev, [which]: false }));
    setLists((prev) => ({ ...prev, [which]: res.data }));
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      // /admin/identity?tab=businesses opens that queue.
      const named = new URLSearchParams(window.location.search).get("tab");
      // Take the id from our own list, never the address itself, so a crafted
      // ?tab= can't become a property name (CodeQL js/remote-property-injection).
      const found = TABS.find((entry) => entry.id === named);
      if (found) {
        chosen.current = true;
        setTab(found.id);
      }
      for (const { id } of TABS) void load(id);
    }, 0);
    return () => window.clearTimeout(t);
  }, [load]);

  // With nothing chosen and no ID checks waiting, open the first queue that
  // has something in it, so a waiting business or payout account isn't
  // hidden behind an empty first tab.
  useEffect(() => {
    if (chosen.current || TABS.some(({ id }) => lists[id] === null && !failed[id])) return;
    chosen.current = true;
    if ((lists.kyc?.length ?? 0) > 0) return;
    const first = TABS.find(({ id }) => (lists[id]?.length ?? 0) > 0);
    if (first) {
      const t = window.setTimeout(() => setTab(first.id), 0);
      return () => window.clearTimeout(t);
    }
  }, [lists, failed]);

  // On a phone the tab strip scrolls sideways: keep the open tab in view.
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current
      ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);

  const { changes, paused, accept, resync } = useQueueWatch(true);
  const updates = describeChanges(changes, WATCHED);
  const showUpdates = () => {
    for (const name of accept(WATCHED)) void load(name as TabId);
  };

  const rows = rowsOf(lists, tab);
  const current = rows?.find((row) => row.id === picked[tab]) ?? rows?.[0] ?? null;
  const currentId = current?.id;

  const pick = useCallback(
    (id: string, open = true) => {
      setPicked((prev) => ({ ...prev, [tab]: id }));
      if (open) setReading(true);
    },
    [tab]
  );

  /** Move up or down the list by one. */
  const step = useCallback(
    (by: 1 | -1, focusRow: boolean) => {
      if (!rows || rows.length === 0) return;
      const at = rows.findIndex((row) => row.id === currentId);
      const next = rows[Math.min(rows.length - 1, Math.max(0, at + by))];
      if (!next) return;
      pick(next.id, false);
      const el = listRef.current?.querySelector<HTMLElement>(`[data-row="${next.id}"]`);
      el?.scrollIntoView({ block: "nearest" });
      if (focusRow) el?.focus();
    },
    [rows, currentId, pick]
  );

  // J and K move through the list from anywhere, unless the person is typing or a dialog is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const key = event.key.toLowerCase();
      if (key !== "j" && key !== "k") return;
      event.preventDefault();
      step(key === "j" ? 1 : -1, false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [step]);

  const draftKey = currentId ? `${tab}:${currentId}` : "";
  const draft = drafts[draftKey] ?? {};
  const onDraft = (patch: Draft) => setDrafts((prev) => ({ ...prev, [draftKey]: { ...prev[draftKey], ...patch } }));

  /** After a decision: open the next item, reload this list and say what happened. */
  const onDecided = async (message: string) => {
    const at = rows?.findIndex((row) => row.id === currentId) ?? -1;
    const next = rows?.[at + 1] ?? rows?.[at - 1] ?? null;
    setPicked((prev) => ({ ...prev, [tab]: next?.id }));
    if (!next) setReading(false);
    setDrafts((prev) => {
      const rest = { ...prev };
      delete rest[draftKey];
      return rest;
    });
    setNotice(message);
    await load(tab);
    void resync([tab]);
    detailRef.current?.scrollTo?.({ top: 0 });
  };

  const openLookup = (query = "") => setLookup((prev) => ({ open: true, query, run: prev.run + 1 }));

  const detail = (): ReactNode => {
    if (!currentId) return null;
    const shared = { draft, onDraft, onDecided, onLookup: openLookup };
    if (tab === "kyc") {
      const item = lists.kyc?.find((i) => i.id === currentId);
      return item ? <IdCheckDetail key={item.id} item={item} isOwn={Boolean(me?.id) && item.userId === me?.id} {...shared} /> : null;
    }
    if (tab === "recoveries") {
      const item = lists.recoveries?.find((i) => i.request.id === currentId);
      return item ? <RecoveryDetail key={item.request.id} item={item} {...shared} /> : null;
    }
    if (tab === "businesses") {
      const item = lists.businesses?.find((i) => i.business.id === currentId);
      return item ? <BusinessDetail key={item.business.id} item={item} {...shared} /> : null;
    }
    const item = lists.payoutAccounts?.find((i) => i.account.id === currentId);
    return item ? <PayoutAccountDetail key={item.account.id} item={item} {...shared} /> : null;
  };

  const tabInfo = TABS.find((t) => t.id === tab)!;

  const body = failed[tab] ? (
    <QueueError message={`We couldn't load ${tabInfo.what}`} onRetry={() => void load(tab)} />
  ) : rows === null ? (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]" role="status" aria-busy="true">
      <span className="sr-only">Loading {tabInfo.what}…</span>
      <div className={cn(deskCard, "space-y-4 p-4")}>
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-full" />
          </div>
        ))}
      </div>
      <div className={cn(deskCard, "hidden space-y-4 p-6 lg:block")}>
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  ) : rows.length === 0 ? (
    <div className={cn(deskCard, "flex flex-col items-center gap-2 px-6 py-14 text-center")}>
      <Inbox className="size-6 text-ink-medium" aria-hidden="true" />
      <p className="font-primary text-lg font-semibold text-ink">Nothing waiting</p>
      <p className="max-w-sm text-sm text-ink-medium">New ones show up here on their own while this page is open.</p>
    </div>
  ) : (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      {/* The queue, oldest first. */}
      <div className={cn(deskCard, "overflow-hidden lg:sticky lg:top-20 lg:block", reading && "hidden")}>
        <p className="border-b border-ink-faint px-4 py-2.5 text-sm text-ink-medium">
          Oldest first
          <span className="hidden lg:inline"> · press J or K to move</span>
        </p>
        <ul
          ref={listRef}
          aria-label={`${tabInfo.label} waiting`}
          className="max-h-none divide-y divide-ink-faint overflow-y-auto lg:max-h-[calc(100vh-11rem)]"
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            step(event.key === "ArrowDown" ? 1 : -1, true);
          }}
        >
          {rows.map((row) => {
            const selected = row.id === currentId;
            return (
              <li key={row.id}>
                <button
                  type="button"
                  data-row={row.id}
                  aria-current={selected ? "true" : undefined}
                  onClick={() => pick(row.id)}
                  className={cn(
                    "relative flex w-full items-center gap-3 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink active:bg-ink/10",
                    selected ? "lg:bg-ink/[0.05]" : "hover:bg-ink/[0.03]"
                  )}
                >
                  {selected && <span aria-hidden="true" className="absolute inset-y-0 left-0 hidden w-[3px] bg-ink lg:block" />}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-semibold text-ink">{row.name}</span>
                      <span className="shrink-0 text-sm text-ink-medium tabular-nums">
                        {now ? (
                          <>
                            <span className="sr-only">Waiting </span>
                            {waitedFor(row.since, now)}
                          </>
                        ) : null}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-sm text-ink-medium">{row.kind}</span>
                    <span className="mt-0.5 line-clamp-2 block text-sm text-ink-medium">{row.reason}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-ink-medium lg:hidden" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* The picked item. On phones it takes the list's place. */}
      <div ref={detailRef} className={cn("min-w-0 lg:block", !reading && "hidden")}>
        <Button variant="ghost" onClick={() => setReading(false)} leadingIcon={<ArrowLeft />} className="-ml-2 mb-3 active:bg-ink/10 lg:hidden">
          Back to list
        </Button>
        <section aria-label="Selected item" className={cn(deskCard, "p-4 sm:p-6")}>
          {detail()}
        </section>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <AdminPageHeading
        title="Identity"
        description="ID checks, account recoveries, business verifications and payout accounts waiting for a person."
        actions={
          <>
            <LiveBadge paused={paused} />
            <Button variant="secondary" onClick={() => openLookup()} leadingIcon={<UserSearch />} className="active:bg-surface-muted">
              Find a person
            </Button>
          </>
        }
      />

      <UpdatesBanner updates={updates} onShow={showUpdates} />

      {notice && (
        <div role="status" className="flex flex-col justify-between gap-3 rounded-xl border border-trust-strong/30 bg-trust/10 p-4 sm:flex-row sm:items-center">
          <p className="flex items-start gap-2 text-sm font-medium text-trust-strong">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {notice}
          </p>
          <Button variant="ghost" className="self-start active:bg-ink/10 sm:self-auto" onClick={() => setNotice(null)}>
            Dismiss
          </Button>
        </div>
      )}

      <Tabs.Root
        value={tab}
        onValueChange={(value) => {
          chosen.current = true;
          setTab(value as TabId);
          setReading(false);
          const url = new URL(window.location.href);
          url.searchParams.set("tab", value as string);
          window.history.replaceState(window.history.state, "", url);
        }}
        className="space-y-4"
      >
        <Tabs.List
          ref={tabsRef}
          activateOnFocus
          aria-label="Identity queues"
          className="-mx-4 flex gap-1 overflow-x-auto border-b border-ink-faint px-4 [scrollbar-width:none] sm:mx-0 sm:px-0"
        >
          {TABS.map((t) => {
            const count = lists[t.id]?.length;
            return (
              <Tabs.Tab
                key={t.id}
                value={t.id}
                className="relative -mb-px inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 border-transparent px-3 text-sm font-medium text-ink-medium transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink data-active:border-ink data-active:font-semibold data-active:text-ink"
              >
                {t.label}
                {count !== undefined && (
                  <span
                    className={cn(
                      "inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold leading-5 tabular-nums",
                      count > 0 ? "bg-state-warning/25 text-state-warning-strong" : "bg-surface-muted text-ink-medium"
                    )}
                  >
                    {count}
                    <span className="sr-only"> waiting</span>
                  </span>
                )}
              </Tabs.Tab>
            );
          })}
        </Tabs.List>
        {TABS.map((t) => (
          <Tabs.Panel key={t.id} value={t.id} className="outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-4 focus-visible:ring-offset-paper">
            {t.id === tab ? body : null}
          </Tabs.Panel>
        ))}
      </Tabs.Root>

      <LookupDialog
        key={lookup.run}
        open={lookup.open}
        onOpenChange={(open) => setLookup((prev) => ({ ...prev, open }))}
        initialQuery={lookup.query}
      />
    </div>
  );
}

export default IdentityDesk;
