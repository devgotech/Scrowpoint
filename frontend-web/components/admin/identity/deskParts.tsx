"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { AlertTriangle, Check, ExternalLink, ImageOff, Info, Search, X } from "lucide-react";
import { adminApi, type AdminUserDetailDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Shared pieces of the identity review desk's detail pane. */

export const deskCard = "rounded-xl border border-ink-faint bg-surface";

export function fmtDateTime(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
}

export function fmtDate(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString("en-NG", { dateStyle: "medium" });
}

/** How long something has waited: "12 min", "19 h", "3 d". */
export function waitedFor(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

const ID_CHECK_WORDS: Record<string, string> = {
  approved: "Approved",
  pending: "In progress",
  rejected: "Rejected",
  manual_review_required: "Waiting for review",
  unverified: "Not started",
  none: "Not started",
  "": "Not started",
};

/** An identity-check status in plain words. */
export const idCheckWords = (status?: string) =>
  ID_CHECK_WORDS[status ?? ""] ?? (status ?? "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const ROLE_WORDS: Record<string, string> = {
  buyer: "Buyer",
  seller: "Seller",
  admin: "Admin",
  mediator: "Mediator",
  senior_mediator: "Senior mediator",
  support: "Support",
};

/** A small label on a queue row or a detail heading. */
export function Tag({ tone = "plain", children }: { tone?: "plain" | "warning"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium",
        tone === "warning" ? "bg-state-warning/25 text-state-warning-strong" : "bg-surface-muted text-ink"
      )}
    >
      {children}
    </span>
  );
}

/** A titled block inside the detail pane. */
export function Block({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("space-y-3", className)}>
      <h3 className="font-primary text-sm font-semibold tracking-[-0.01em] text-ink">{title}</h3>
      {children}
    </section>
  );
}

/** Label and value pairs, two across where there's room. Empty values are left out. */
export function Facts({ items }: { items: { label: string; value?: ReactNode; wide?: boolean }[] }) {
  const shown = items.filter((item) => item.value !== undefined && item.value !== null && item.value !== "");
  if (shown.length === 0) return null;
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {shown.map((item) => (
        <div key={item.label} className={cn("min-w-0", item.wide && "sm:col-span-2")}>
          <dt className="text-sm text-ink-medium">{item.label}</dt>
          <dd className="mt-0.5 break-words text-sm font-medium text-ink">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A note that stands out: why something needs a person, or a warning before deciding. */
export function Callout({ tone, title, children }: { tone: "warning" | "info"; title?: string; children: ReactNode }) {
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-ui border px-4 py-3 text-sm",
        tone === "warning" ? "border-state-warning-strong/30 bg-state-warning/15 text-ink" : "border-ink-faint bg-paper text-ink"
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", tone === "warning" ? "text-state-warning-strong" : "text-ink-medium")} aria-hidden="true" />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        <div className={cn("text-ink", title && "mt-0.5")}>{children}</div>
      </div>
    </div>
  );
}

const nameWords = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Whether two names are the same words, one inside the other, or different. A hint only. */
export function compareNames(a: string, b: string): "same" | "close" | "different" {
  const x = nameWords(a);
  const y = nameWords(b);
  if (x.length === 0 || y.length === 0) return "different";
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  const inside = shorter.every((word) => longer.includes(word));
  if (inside && x.length === y.length) return "same";
  if (inside && shorter.length >= 2) return "close";
  return "different";
}

/**
 * Two names side by side with a plain verdict under them. The verdict is a
 * hint for the reviewer (it only compares the words), never a decision.
 */
export function NameCompare({
  left,
  right,
}: {
  left: { label: string; value?: string };
  right: { label: string; value?: string };
}) {
  const both = Boolean(left.value && right.value);
  const verdict = both ? compareNames(left.value!, right.value!) : null;
  return (
    <div className="rounded-ui border border-ink-faint">
      <dl className="grid grid-cols-1 divide-y divide-ink-faint sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        {[left, right].map((side) => (
          <div key={side.label} className="min-w-0 px-4 py-3">
            <dt className="text-sm text-ink-medium">{side.label}</dt>
            <dd className={cn("mt-0.5 break-words text-base font-semibold", side.value ? "text-ink" : "text-ink-medium")}>
              {side.value || "Not recorded"}
            </dd>
          </div>
        ))}
      </dl>
      {verdict && (
        <p
          className={cn(
            "flex items-center gap-2 border-t border-ink-faint px-4 py-2.5 text-sm font-medium",
            verdict === "same" ? "text-state-success" : verdict === "close" ? "text-ink" : "text-state-warning-strong"
          )}
        >
          {verdict === "same" ? <Check className="size-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />}
          {verdict === "same"
            ? "These names are the same."
            : verdict === "close"
              ? "One name has extra words. Check they're the same person."
              : "These names are different. Check before you approve."}
        </p>
      )}
    </div>
  );
}

/** A photo as a thumbnail; a click opens it larger. The links are short-lived and private. */
export function Thumb({ label, url }: { label: string; url?: string }) {
  const [open, setOpen] = useState(false);
  if (!url) {
    return (
      <figure className="space-y-1.5">
        <figcaption className="text-sm text-ink-medium">{label}</figcaption>
        <div className="flex h-32 flex-col items-center justify-center gap-2 rounded-ui border border-dashed border-ink/25 px-3 text-center text-sm text-ink-medium">
          <ImageOff className="size-5" aria-hidden="true" />
          Photo not available. Reload the page to try again.
        </div>
      </figure>
    );
  }
  return (
    <figure className="space-y-1.5">
      <figcaption className="text-sm text-ink-medium">{label}</figcaption>
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Trigger
          aria-label={`Open the ${label.toLowerCase()} larger`}
          className="group relative block w-full overflow-hidden rounded-ui border border-ink-faint bg-surface-muted transition-[border-color,box-shadow] hover:border-ink/40 hover:shadow-soft-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
        >
          {/* Short-lived private link; next/image can't optimise it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={label} className="h-32 w-full object-cover" />
          <span className="absolute bottom-2 right-2 flex size-8 items-center justify-center rounded-full bg-ink/75 text-surface transition-colors group-hover:bg-ink">
            <Search className="size-4" aria-hidden="true" />
          </span>
        </DialogPrimitive.Trigger>
        {/* The photo viewer sits on a dark scrim in both themes, so its controls stay white. */}
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-scrim/70 duration-200 ease-out motion-reduce:animate-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
          <DialogPrimitive.Popup className="fixed inset-0 z-50 flex flex-col p-3 font-secondary outline-none duration-200 ease-out motion-reduce:animate-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 sm:p-6">
            <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 pb-3 text-white">
              <DialogPrimitive.Title className="font-primary text-lg font-semibold">{label}</DialogPrimitive.Title>
              <div className="flex items-center gap-1">
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-2 rounded-control px-4 text-sm font-semibold text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <ExternalLink className="size-4" aria-hidden="true" />
                  Open in a new tab
                </a>
                <DialogPrimitive.Close
                  aria-label="Close the photo"
                  className="flex size-11 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <X className="size-5" aria-hidden="true" />
                </DialogPrimitive.Close>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={label} className="max-h-full max-w-full rounded-ui object-contain" />
            </div>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </figure>
  );
}

// People already looked up this session, so moving up and down the queue doesn't ask again.
const people = new Map<string, AdminUserDetailDTO>();

/**
 * "Who they are": when they joined, their role and how many orders they've
 * made, from the admin user record. Shows what the queue already knows while
 * it loads, and just that if the record can't be read.
 */
export function PersonFacts({
  userId,
  email,
  joined,
  extra = [],
}: {
  userId?: string;
  email?: string;
  /** Known already from the queue item, if it is. */
  joined?: string;
  extra?: { label: string; value?: ReactNode; wide?: boolean }[];
}) {
  const [loaded, setLoaded] = useState<{ id: string; person: AdminUserDetailDTO } | null>(null);
  const cached = userId ? people.get(userId) : undefined;
  const person = cached ?? (loaded && loaded.id === userId ? loaded.person : undefined);

  useEffect(() => {
    if (!userId || people.has(userId)) return;
    let active = true;
    adminApi.getUser(userId).then((res) => {
      if (!res.ok || !res.data) return;
      people.set(userId, res.data);
      if (active) setLoaded({ id: userId, person: res.data });
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const activity = person?.activity;
  return (
    <Facts
      items={[
        { label: "Email", value: email ?? person?.email },
        { label: "Joined", value: fmtDate(person?.createdAt ?? joined) },
        { label: "Role", value: person ? (ROLE_WORDS[person.role] ?? person.role) : undefined },
        {
          label: "Orders",
          value: activity ? `${activity.ordersAsBuyer} bought · ${activity.ordersAsSeller} sold` : undefined,
        },
        { label: "Account", value: person?.isSuspended ? "Suspended" : undefined },
        ...extra,
      ]}
    />
  );
}

/**
 * The bottom of a detail pane: the two decisions, and why they're off when
 * they are.
 */
export function DecisionBar({
  approveLabel = "Approve",
  rejectLabel = "Reject…",
  onApprove,
  onReject,
  disabled,
  hint,
}: {
  approveLabel?: string;
  rejectLabel?: string;
  onApprove: () => void;
  onReject: () => void;
  disabled?: boolean;
  /** Why the buttons are off, or what to do first. */
  hint?: ReactNode;
}) {
  return (
    <div className="space-y-3 border-t border-ink-faint pt-5">
      {hint && <p className="text-sm text-ink-medium">{hint}</p>}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button
          variant="secondary"
          onClick={onReject}
          disabled={disabled}
          className="border-state-error-strong/60 text-state-error-strong hover:border-state-error-strong hover:bg-state-error/5 active:bg-state-error/10"
        >
          {rejectLabel}
        </Button>
        <Button onClick={onApprove} disabled={disabled} leadingIcon={<Check />} className="active:bg-ink/70">
          {approveLabel}
        </Button>
      </div>
    </div>
  );
}
