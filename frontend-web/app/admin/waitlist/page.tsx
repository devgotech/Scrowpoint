"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, RefreshCw, Search } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { useAuth } from "@/components/providers/AuthContext";
import { adminApi, CLIENT_HEADERS, type WaitlistEntryDTO } from "@/lib/api";

const ROLE_LABELS: Record<string, string> = { buyer: "Buyer", seller: "Seller", both: "Both" };

function formatJoined(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Route: /admin/waitlist — everyone on the waitlist, with a CSV download (admins only). */
export default function AdminWaitlistPage() {
  const { isAdmin } = useAuth();
  const [entries, setEntries] = useState<WaitlistEntryDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [downloading, setDownloading] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const res = await adminApi.listWaitlist();
    if (!res.ok || !res.data) {
      setError(res.error || "Couldn't load the waitlist.");
      return;
    }
    setEntries(res.data.entries ?? []);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [isAdmin, load]);

  const filtered = useMemo(() => {
    const list = entries ?? [];
    const q = query.trim().toLowerCase();
    // Newest first on screen; the CSV keeps join order.
    const ordered = [...list].reverse();
    if (!q) return ordered;
    return ordered.filter((e) =>
      [e.fullName, e.email, e.phone, e.city, e.referralCode].some((v) => (v || "").toLowerCase().includes(q))
    );
  }, [entries, query]);

  const counts = useMemo(() => {
    const list = entries ?? [];
    return {
      total: list.length,
      sellers: list.filter((e) => e.role === "seller" || e.role === "both").length,
      referred: list.filter((e) => e.referredBy).length,
    };
  }, [entries]);

  const downloadCsv = async () => {
    setDownloading(true);
    setError(null);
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
      setError("Couldn't download the CSV. Try again.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased">
      <Navbar />
      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-6">
          <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em]">
            <Link href="/admin/dashboard" className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Admin</span>
            </Link>
            <span aria-hidden="true" className="text-ink/25">/</span>
            <span className="font-bold text-ink">Waitlist</span>
          </div>

          {!isAdmin ? (
            <p className="text-sm text-ink/70">The waitlist is for admins.</p>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <h1 className="font-primary text-3xl font-bold tracking-[-0.03em]">Waitlist</h1>
                  <p className="text-sm text-ink/65 mt-1">
                    {entries === null
                      ? "Loading…"
                      : `${counts.total} ${counts.total === 1 ? "person" : "people"} · ${counts.sellers} want to sell · ${counts.referred} came from an invite link`}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void load()}
                    className="h-10 px-4 rounded-full border border-ink/15 text-xs font-mono uppercase tracking-wider font-bold inline-flex items-center gap-2 hover:border-ink"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadCsv()}
                    disabled={downloading || !entries?.length}
                    className="h-10 px-4 rounded-full bg-ink text-white text-xs font-mono uppercase tracking-wider font-bold inline-flex items-center gap-2 hover:bg-accent-orange disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {downloading ? "Preparing…" : "Download CSV"}
                  </button>
                </div>
              </div>

              {error && (
                <p role="alert" className="text-sm font-semibold text-state-error-strong">
                  {error}
                </p>
              )}

              <label className="relative block max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink/40" aria-hidden="true" />
                <span className="sr-only">Search the waitlist</span>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, email, phone, city or code"
                  className="w-full h-11 pl-9 pr-3 border border-ink/15 bg-surface rounded-ui text-sm focus:outline-none focus:border-ink"
                />
              </label>

              <div className="border border-ink/15 bg-surface rounded-card overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-ink/10 text-left text-xs font-mono uppercase tracking-wider text-ink/60">
                      <th className="px-4 py-3 font-semibold">Joined</th>
                      <th className="px-4 py-3 font-semibold">Name</th>
                      <th className="px-4 py-3 font-semibold">Email</th>
                      <th className="px-4 py-3 font-semibold">Phone</th>
                      <th className="px-4 py-3 font-semibold">Role</th>
                      <th className="px-4 py-3 font-semibold">City</th>
                      <th className="px-4 py-3 font-semibold text-right">Invites</th>
                      <th className="px-4 py-3 font-semibold text-right">Place</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((e) => (
                      <tr key={e.id} className="border-b border-ink/5 last:border-0 align-top">
                        <td className="px-4 py-3 whitespace-nowrap text-ink/70">{formatJoined(e.createdAt)}</td>
                        <td className="px-4 py-3 font-semibold">{e.fullName}</td>
                        <td className="px-4 py-3">
                          <a href={`mailto:${e.email}`} className="hover:text-accent-orange">
                            {e.email}
                          </a>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-ink/70">{e.phone || "—"}</td>
                        <td className="px-4 py-3">{ROLE_LABELS[e.role] ?? e.role}</td>
                        <td className="px-4 py-3 text-ink/70">{e.city || "—"}</td>
                        <td className="px-4 py-3 text-right font-mono">{e.referralCount}</td>
                        <td className="px-4 py-3 text-right font-mono">#{e.queuePosition}</td>
                      </tr>
                    ))}
                    {entries !== null && filtered.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-10 text-center text-ink/60">
                          {entries.length === 0 ? "No one has joined yet." : "No one matches that search."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </main>
      <DashboardUtilityBar />
    </div>
  );
}
