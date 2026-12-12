"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Mail, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { ListNotice, ShowMore, type ListChip } from "@/components/admin/list/parts";
import { formatDay, formatWhen, pillClass } from "@/components/admin/list/format";
import { adminApi, CLIENT_HEADERS, type WaitlistEntryDTO } from "@/lib/api";
import { InviteNextBox } from "./InviteNextBox";

const ROLE_LABELS: Record<string, string> = { buyer: "Buyer", seller: "Seller", both: "Both" };
const PAGE = 50;

type Chip = "all" | "waiting" | "invited" | "claimed";
type InvitePayload = { count: number } | { ids: string[] };

/** How many names the invite confirmation lists before "and N more". */
const NAMES_SHOWN = 5;

/**
 * Who "Invite the next N" emails, in the order the API picks them
 * (core-backend WaitlistService.InviteEntries): not yet invited, then by
 * place, join time and email.
 */
function nextInQueue(entries: WaitlistEntryDTO[], count: number): WaitlistEntryDTO[] {
  return entries
    .filter((e) => !e.invitedAt)
    .sort(
      (a, b) =>
        a.queuePosition - b.queuePosition ||
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
        (a.email < b.email ? -1 : a.email > b.email ? 1 : 0),
    )
    .slice(0, count);
}

/** The people an invite will email: the first few by name and email, then "and N more". */
function InviteRecipients({ people }: { people: WaitlistEntryDTO[] }) {
  if (people.length === 0) return <p className="font-secondary text-sm text-ink-medium">No one: everyone chosen was already invited.</p>;
  const more = people.length - NAMES_SHOWN;
  return (
    <div className="font-secondary text-sm text-ink">
      <ul className="space-y-1.5 rounded-ui border border-ink-faint bg-paper p-3">
        {people.slice(0, NAMES_SHOWN).map((e) => (
          <li key={e.id}>
            <span className="font-semibold">{e.fullName}</span>
            <span className="block break-all text-ink-medium">{e.email}</span>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="mt-2 text-ink-medium">and {more} more.</p>}
    </div>
  );
}

const stage = (e: WaitlistEntryDTO): Exclude<Chip, "all"> => (e.claimedAt ? "claimed" : e.invitedAt ? "invited" : "waiting");

/** Where someone is in the founding invite: waiting, invited, or has an account. */
function InviteStatus({ entry }: { entry: WaitlistEntryDTO }) {
  if (entry.claimedAt) return <span className={pillClass("good")}>Account · {formatDay(entry.claimedAt)}</span>;
  if (entry.invitedAt) return <span className={pillClass("warn")}>Invited · {formatDay(entry.invitedAt)}</span>;
  return <span className="text-ink/65">Waiting</span>;
}

const mailLink = (e: WaitlistEntryDTO) => (
  <a href={`mailto:${e.email}`} className="break-all text-ink underline decoration-ink/25 underline-offset-4 hover:decoration-ink">
    {e.email}
  </a>
);

const COLUMNS: ListColumn<WaitlistEntryDTO>[] = [
  { key: "joined", header: "Joined", className: "whitespace-nowrap tabular-nums text-ink/65", cell: (e) => formatWhen(e.createdAt) },
  { key: "name", header: "Name", className: "font-semibold", cell: (e) => e.fullName },
  {
    key: "email",
    header: "Email",
    cell: (e) => (
      <>
        {mailLink(e)}
        {e.phone && <span className="block whitespace-nowrap text-xs text-ink/65">{e.phone}</span>}
      </>
    ),
  },
  { key: "role", header: "Role", cell: (e) => ROLE_LABELS[e.role] ?? e.role },
  { key: "city", header: "City", className: "text-ink/80", cell: (e) => e.city || "—" },
  { key: "invites", header: "Invites", align: "right", className: "tabular-nums", cell: (e) => e.referralCount },
  { key: "place", header: "Place", align: "right", className: "tabular-nums", cell: (e) => `#${e.queuePosition}` },
  { key: "invite", header: "Invite", className: "whitespace-nowrap", cell: (e) => <InviteStatus entry={e} /> },
];

/** /admin/waitlist: everyone on the waitlist, founding-group invites and a CSV download (admins only). */
export function WaitlistScreen() {
  const [entries, setEntries] = useState<WaitlistEntryDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState<Chip>("all");
  const [shownCount, setShownCount] = useState(PAGE);
  const [downloading, setDownloading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [inviting, setInviting] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // The invite waiting for "Send the founding-group invite email to …?".
  const [pendingInvite, setPendingInvite] = useState<{ payload: InvitePayload; label: string; people: WaitlistEntryDTO[] } | null>(
    null,
  );

  const load = useCallback(async () => {
    setRefreshing(true);
    const res = await adminApi.listWaitlist();
    setRefreshing(false);
    if (!res.ok || !res.data) {
      setError(res.error || "Couldn't load the waitlist.");
      return;
    }
    setError(null);
    setEntries(res.data.entries ?? []);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  const searched = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Newest first on screen; the CSV keeps join order.
    const ordered = [...(entries ?? [])].reverse();
    if (!q) return ordered;
    return ordered.filter((e) => [e.fullName, e.email, e.phone, e.city, e.referralCode].some((v) => (v || "").toLowerCase().includes(q)));
  }, [entries, query]);
  const filtered = useMemo(() => (chip === "all" ? searched : searched.filter((e) => stage(e) === chip)), [searched, chip]);

  const counts = useMemo(() => {
    const list = entries ?? [];
    return {
      total: list.length,
      sellers: list.filter((e) => e.role === "seller" || e.role === "both").length,
      referred: list.filter((e) => e.referredBy).length,
      invited: list.filter((e) => e.invitedAt).length,
      // Invited and not signed up yet: the "Invited" chip. Someone who created
      // an account is counted under "Has an account" only, so the header
      // uses these two numbers and they match the chips.
      invitedWaiting: list.filter((e) => stage(e) === "invited").length,
      claimed: list.filter((e) => stage(e) === "claimed").length,
    };
  }, [entries]);
  const byStage = useMemo(() => {
    const out = { waiting: 0, invited: 0, claimed: 0 };
    for (const e of searched) out[stage(e)] += 1;
    return out;
  }, [searched]);

  const chips: ListChip<Chip>[] = [
    { key: "all", label: "All", count: entries ? searched.length : undefined },
    { key: "waiting", label: "Waiting", count: entries ? byStage.waiting : undefined },
    { key: "invited", label: "Invited", count: entries ? byStage.invited : undefined },
    { key: "claimed", label: "Has an account", count: entries ? byStage.claimed : undefined },
  ];

  const sendInvites = async (payload: InvitePayload) => {
    setInviting(true);
    setNotice(null);
    const res = await adminApi.inviteWaitlist(payload);
    setInviting(false);
    if (!res.ok || !res.data) {
      setNotice({ ok: false, text: res.error || "Couldn't send the invites. Try again." });
      return;
    }
    const n = res.data.invited;
    setNotice({
      ok: true,
      text:
        n === 0
          ? "No one new to invite: everyone chosen was already invited."
          : `Invited ${n} ${n === 1 ? "person" : "people"}. Their emails are being sent now, about two a second.`,
    });
    setSelected(new Set());
    void load();
  };

  const downloadCsv = async () => {
    setDownloading(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/waitlist/export", { headers: { ...CLIENT_HEADERS }, credentials: "same-origin" });
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `scrowpoint-waitlist-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setNotice({ ok: false, text: "Couldn't download the CSV. Try again." });
    } finally {
      setDownloading(false);
    }
  };

  const n = selected.size;
  const people = (k: number) => `${k} ${k === 1 ? "person" : "people"}`;

  return (
    <div className="space-y-6">
      <AdminPageHeading
        title="Waitlist"
        description={
          entries === null ? (
            "Loading…"
          ) : (
            <>
              {`${people(counts.total)} · ${counts.sellers} want to sell · ${counts.referred} came from an invite link`}
              <br />
              Founding group: {counts.claimed} created an account · {counts.invitedWaiting} invited, not signed up yet
            </>
          )
        }
        actions={
          <>
            <Button variant="secondary" leadingIcon={<RefreshCw />} loading={refreshing && entries !== null} onClick={() => void load()}>
              Refresh
            </Button>
            <Button leadingIcon={<Download />} loading={downloading} disabled={!entries?.length} onClick={() => void downloadCsv()}>
              Download CSV
            </Button>
          </>
        }
      />

      <InviteNextBox
        disabled={inviting || !entries?.length || counts.invited >= counts.total}
        busy={inviting}
        onInvite={(count) => {
          const next = nextInQueue(entries ?? [], count);
          setPendingInvite({ payload: { count }, label: people(next.length), people: next });
        }}
      />

      <AdminList
        label="Waitlist"
        chips={chips}
        activeChip={chip}
        onChip={(key) => {
          setChip(key);
          setShownCount(PAGE);
        }}
        search={{
          value: query,
          onChange: (value) => {
            setQuery(value);
            setShownCount(PAGE);
          },
          label: "Search the waitlist",
          placeholder: "Name, email, phone, city or code",
        }}
        above={
          notice && (
            <ListNotice tone={notice.ok ? "ok" : "error"} onDismiss={() => setNotice(null)}>
              {notice.text}
            </ListNotice>
          )
        }
        rows={entries ? filtered.slice(0, shownCount) : null}
        refreshing={refreshing && entries !== null}
        error={error}
        onRetry={load}
        rowKey={(e) => e.id}
        rowLabel={(e) => e.fullName}
        columns={COLUMNS}
        tableFrom="xl"
        empty={entries?.length === 0 ? "No one has joined yet." : "No one matches."}
        footer={
          filtered.length > shownCount ? (
            <ShowMore label={`Show more (${filtered.length - shownCount} left)`} onClick={() => setShownCount((c) => c + PAGE)} />
          ) : null
        }
        selection={{
          selected,
          onChange: setSelected,
          isSelectable: (e) => !e.invitedAt,
          allKeys: filtered.filter((e) => !e.invitedAt).map((e) => e.id),
          selectAllLabel: "Select all waiting",
          actions: (
            <Button
              leadingIcon={<Mail />}
              loading={inviting}
              onClick={() => {
                const chosen = (entries ?? []).filter((e) => selected.has(e.id) && !e.invitedAt);
                setPendingInvite({ payload: { ids: [...selected] }, label: people(chosen.length), people: chosen });
              }}
            >
              Invite {n}…
            </Button>
          ),
        }}
        card={(e) => (
          <>
            <span className="block font-semibold text-ink">{e.fullName}</span>
            <span className="block text-sm">{mailLink(e)}</span>
            {e.phone && <span className="block text-sm text-ink/65">{e.phone}</span>}
            <span className="mt-1 block text-sm text-ink/80">
              {ROLE_LABELS[e.role] ?? e.role}
              {e.city ? ` · ${e.city}` : ""} · place #{e.queuePosition} · {e.referralCount} invites
            </span>
            <span className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <InviteStatus entry={e} />
              <span className="text-xs tabular-nums text-ink/65">Joined {formatWhen(e.createdAt)}</span>
            </span>
          </>
        )}
      />

      <ConfirmDialog
        open={pendingInvite !== null}
        onOpenChange={(open) => {
          if (!open) setPendingInvite(null);
        }}
        title={`Send the founding-group invite email to ${pendingInvite?.label ?? "these people"}?`}
        description="Each person gets an email with a link to create their account. People already invited are skipped."
        confirmLabel="Send invites"
        onConfirm={() => (pendingInvite ? sendInvites(pendingInvite.payload) : undefined)}
      >
        {pendingInvite && <InviteRecipients people={pendingInvite.people} />}
      </ConfirmDialog>
    </div>
  );
}
