"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { adminIdentityApi, type AdminIdentityLookupDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Block, Facts, fmtDateTime, idCheckWords } from "./deskParts";

/**
 * "Find a person": look an account up by email or account ID and see its
 * names, ID-check history and payout accounts. From here an admin can also
 * ask the person to verify their identity again.
 */

function historyNote(metadata?: string): string {
  if (!metadata) return "";
  try {
    const decoded = JSON.parse(window.atob(metadata));
    if (decoded.action === "reverification_requested") return `Asked to verify again: ${decoded.reason}`;
    return [decoded.idType, decoded.idNumberLast4 && `•••• ${decoded.idNumberLast4}`, decoded.verifiedName].filter(Boolean).join(" · ");
  } catch {
    return "";
  }
}

const MATCH_WORDS: Record<string, string> = {
  matched: "Name matches",
  approved: "Approved by an admin",
  review: "Waiting for review",
  pending_review: "Waiting for review",
  rejected: "Rejected",
  mismatch: "Name doesn't match",
};

export function LookupDialog({
  open,
  onOpenChange,
  initialQuery = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Looked up straight away when given (from a queue item's "Full record"). */
  initialQuery?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [result, setResult] = useState<AdminIdentityLookupDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const find = useCallback(async (value: string) => {
    const q = value.trim();
    if (!q) return;
    setBusy(true);
    setError(null);
    const res = await adminIdentityApi.lookup(q);
    setBusy(false);
    if (!res.ok || !res.data) {
      setResult(null);
      setError(res.error || "No account found.");
      return;
    }
    setResult(res.data);
  }, []);

  useEffect(() => {
    if (!open || !initialQuery) return;
    const t = window.setTimeout(() => void find(initialQuery), 0);
    return () => window.clearTimeout(t);
  }, [open, initialQuery, find]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setDone(null);
    void find(query);
  };

  const user = result?.user;

  // Runs from the confirm dialog; a failure throws so the dialog shows it.
  const reverify = async () => {
    if (!user) return;
    const res = await adminIdentityApi.requestReverification(user.id, reason.trim());
    if (!res.ok) throw new Error(res.error || "The request wasn't saved. Try again.");
    setReason("");
    setDone("Done. They can update their name and verify again.");
    await find(user.email);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Find a person</DialogTitle>
          <DialogDescription>Look an account up by its email or account ID.</DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <Field label="Email or account ID">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="name@example.com"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
          </div>
          <Button type="submit" loading={busy} disabled={!query.trim()} leadingIcon={<Search />}>
            Find
          </Button>
        </form>

        {error && (
          <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
            {error}
          </p>
        )}

        {user && result && (
          <div className="space-y-6 border-t border-ink-faint pt-5">
            <Block title={user.name || user.email}>
              <Facts
                items={[
                  { label: "Email", value: user.email },
                  { label: "Joined", value: fmtDateTime(user.createdAt) },
                  {
                    label: "Legal name",
                    value: user.legalName
                      ? `${user.legalName}${user.legalNameVerifiedAt ? ` (from ID, ${fmtDateTime(user.legalNameVerifiedAt)})` : ""}`
                      : "Not verified",
                  },
                  { label: "ID check", value: idCheckWords(user.kycStatus) },
                  { label: "Two-step sign-in", value: user.twoFactorEnabled ? "On" : "Off" },
                  { label: "Store name", value: user.storeName },
                  { label: "Account ID", value: user.id, wide: true },
                ]}
              />
            </Block>

            <Block title="ID check history">
              {result.kycHistory.length === 0 ? (
                <p className="text-sm text-ink-medium">No ID checks yet.</p>
              ) : (
                <ul className="divide-y divide-ink-faint rounded-ui border border-ink-faint text-sm">
                  {[...result.kycHistory]
                    .reverse()
                    .slice(0, 10)
                    .map((v) => (
                      <li key={v.id} className="flex flex-wrap gap-x-3 gap-y-1 px-4 py-2.5">
                        <span className="text-ink-medium">{fmtDateTime(v.createdAt)}</span>
                        <span className="font-semibold text-ink">{idCheckWords(v.status)}</span>
                        {v.rejectionReason && <span className="text-state-error-strong">{v.rejectionReason}</span>}
                        <span className="text-ink-medium">{historyNote(v.metadata)}</span>
                      </li>
                    ))}
                </ul>
              )}
            </Block>

            <Block title="Payout accounts">
              {result.payoutAccounts.length === 0 ? (
                <p className="text-sm text-ink-medium">None added.</p>
              ) : (
                <ul className="divide-y divide-ink-faint rounded-ui border border-ink-faint text-sm">
                  {result.payoutAccounts.map((a) => (
                    <li key={a.id} className="flex flex-wrap gap-x-3 gap-y-1 px-4 py-2.5">
                      <span className="font-semibold text-ink tabular-nums">{a.maskedDetails}</span>
                      <span className="text-ink">{a.accountName}</span>
                      <span className="text-ink-medium">
                        {a.accountType === "business" ? "Business · " : ""}
                        {MATCH_WORDS[a.nameMatchStatus ?? ""] ?? (a.nameMatchStatus ?? "").replace(/_/g, " ")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Block>

            <Block title="Ask them to verify again">
              <p className="text-sm text-ink-medium">
                Use this when their legal name changed or their ID record was wrong. It unlocks their name and asks them
                to verify again. Your reason is saved in their history.
              </p>
              <Field label="Reason">
                <Textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  placeholder="e.g. Legal name changed after marriage (NIMC record updated)"
                  className="min-h-20"
                />
              </Field>
              {user.kycStatus === "pending" && (
                <p className="text-sm text-ink-medium">They have an ID check in progress, so this is off until it finishes.</p>
              )}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <Button variant="danger" disabled={reason.trim().length < 5 || user.kycStatus === "pending"} onClick={() => setConfirming(true)}>
                  Require re-verification…
                </Button>
                {done && (
                  <p role="status" className="text-sm font-medium text-state-success">
                    {done}
                  </p>
                )}
              </div>
            </Block>
          </div>
        )}

        {user && (
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={`Ask ${user.name || user.email} to verify again?`}
            description="Their name unlocks and they're asked to verify their ID again. Your reason is saved in their history."
            confirmLabel="Require re-verification"
            tone="danger"
            onConfirm={reverify}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
