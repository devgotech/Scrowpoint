"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Briefcase, Search, ShieldCheck, Landmark, LifeBuoy } from "lucide-react";
import {
  adminIdentityApi,
  type AccountRecoveryReviewDTO,
  type AdminIdentityLookupDTO,
  type BusinessReviewDTO,
  type PayoutAccountReviewDTO,
} from "@/lib/api";

/**
 * Admin: identity lookup with re-verification, lost-authenticator account
 * recovery requests, businesses that couldn't be checked with CAC
 * automatically, and the queue of payout bank accounts whose name didn't
 * match the owner's verified legal name (or verified business).
 */

const BUSINESS_PREFIX: Record<string, string> = { bn: "BN", co: "RC", it: "IT" };

const field = "h-10 px-3 border border-ink/15 bg-surface text-xs text-ink focus:border-ink outline-none rounded-ui";
const pill = "h-9 px-4 rounded-full text-xs font-mono uppercase tracking-wider font-bold disabled:opacity-40";

function fmtDate(value?: string) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
}

function historyNote(metadata?: string): string {
  if (!metadata) return "";
  try {
    const decoded = JSON.parse(typeof window !== "undefined" ? window.atob(metadata) : metadata);
    if (decoded.action === "reverification_requested") return `Re-verification requested: ${decoded.reason}`;
    const bits = [decoded.idType, decoded.idNumberLast4 && `•••• ${decoded.idNumberLast4}`, decoded.verifiedName].filter(Boolean);
    return bits.join(" · ");
  } catch {
    return "";
  }
}

export interface AdminIdentityPanelProps {
  /** Bump to reload the review lists (live dashboard updates). */
  refreshKey?: number;
  /** Called after the admin decides a review, so the page can note it. */
  onChanged?: () => void;
}

export function AdminIdentityPanel({ refreshKey = 0, onChanged }: AdminIdentityPanelProps = {}) {
  const [email, setEmail] = useState("");
  const [result, setResult] = useState<AdminIdentityLookupDTO | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [reviews, setReviews] = useState<PayoutAccountReviewDTO[]>([]);
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [businesses, setBusinesses] = useState<BusinessReviewDTO[]>([]);
  const [businessNotes, setBusinessNotes] = useState<Record<string, string>>({});
  const [businessNames, setBusinessNames] = useState<Record<string, string>>({});
  const [businessError, setBusinessError] = useState<string | null>(null);

  const [recoveries, setRecoveries] = useState<AccountRecoveryReviewDTO[]>([]);
  const [recoveryNotes, setRecoveryNotes] = useState<Record<string, string>>({});
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);

  const loadReviews = useCallback(async () => {
    const [payouts, recovery, biz] = await Promise.all([
      adminIdentityApi.payoutReviews(),
      adminIdentityApi.recoveryRequests(),
      adminIdentityApi.businessReviews(),
    ]);
    if (payouts.ok && Array.isArray(payouts.data)) setReviews(payouts.data);
    if (biz.ok && Array.isArray(biz.data)) setBusinesses(biz.data);
    if (recovery.ok && Array.isArray(recovery.data)) setRecoveries(recovery.data);
  }, []);

  const decideRecovery = async (id: string, approve: boolean) => {
    setRecoveryMessage(null);
    const res = await adminIdentityApi.reviewRecovery(id, approve, (recoveryNotes[id] || "").trim());
    if (!res.ok || !res.data) {
      setRecoveryMessage(res.error || "Couldn't save the decision.");
      return;
    }
    setRecoveryMessage(
      approve
        ? `Approved. Two-step sign-in removed, all sessions signed out, payouts paused until ${fmtDate(res.data.payoutHoldUntil)}${
            res.data.identityRecheck ? ", and an ID re-check was requested" : ""
          }. The user was emailed.`
        : "Declined. Two-step sign-in stays on and the user was emailed."
    );
    await loadReviews();
    onChanged?.();
  };

  useEffect(() => {
    const t = window.setTimeout(() => void loadReviews(), 0);
    return () => window.clearTimeout(t);
  }, [loadReviews, refreshKey]);

  const lookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    setLookupError(null);
    setActionMessage(null);
    const res = await adminIdentityApi.lookup(email.trim());
    setBusy(false);
    if (!res.ok || !res.data) {
      setResult(null);
      setLookupError(res.error || "No account found.");
      return;
    }
    setResult(res.data);
  };

  const requestReverification = async () => {
    if (!result) return;
    setBusy(true);
    setActionMessage(null);
    const res = await adminIdentityApi.requestReverification(result.user.id, reason.trim());
    setBusy(false);
    if (!res.ok) {
      setActionMessage(res.error || "Couldn't request re-verification.");
      return;
    }
    setReason("");
    setActionMessage("Re-verification requested. The user can update their name and verify again.");
    await lookup();
  };

  const review = async (id: string, approve: boolean) => {
    setReviewError(null);
    const res = await adminIdentityApi.reviewPayoutAccount(id, approve, (reviewReasons[id] || "").trim());
    if (!res.ok) {
      setReviewError(res.error || "Couldn't save the decision.");
      return;
    }
    await loadReviews();
    onChanged?.();
  };

  const decideBusiness = async (id: string, approve: boolean) => {
    setBusinessError(null);
    const res = await adminIdentityApi.reviewBusiness(
      id,
      approve,
      (businessNotes[id] || "").trim(),
      (businessNames[id] || "").trim() || undefined
    );
    if (!res.ok) {
      setBusinessError(res.error || "Couldn't save the decision.");
      return;
    }
    await loadReviews();
    onChanged?.();
  };

  const user = result?.user;

  return (
    <section className="border border-ink-faint bg-surface p-6 space-y-8 rounded-card">
      {/* Identity lookup */}
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-ink" />
          <h2 className="font-primary text-base font-bold text-ink">Identity lookup</h2>
        </div>
        <form onSubmit={lookup} className="flex gap-2 max-w-lg">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="user@example.com"
            aria-label="User email"
            className={`${field} flex-1`}
          />
          <button type="submit" disabled={busy || !email.trim()} className={`${pill} bg-ink text-white inline-flex items-center gap-1.5`}>
            <Search className="h-3.5 w-3.5" /> Look up
          </button>
        </form>
        {lookupError && <p className="text-sm text-state-error-strong">{lookupError}</p>}

        {user && result && (
          <div className="space-y-4">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
              <div><dt className="text-ink/55">Account name</dt><dd className="font-semibold text-ink">{user.name}</dd></div>
              <div>
                <dt className="text-ink/55">Legal name</dt>
                <dd className="font-semibold text-ink">
                  {user.legalName || "—"}
                  {user.legalNameVerifiedAt && <span className="font-normal text-ink/60"> (from ID, {fmtDate(user.legalNameVerifiedAt)})</span>}
                </dd>
              </div>
              <div><dt className="text-ink/55">Email</dt><dd className="font-semibold text-ink">{user.email}</dd></div>
              <div><dt className="text-ink/55">KYC status</dt><dd className="font-semibold text-ink">{user.kycStatus}</dd></div>
              <div><dt className="text-ink/55">Two-step sign-in</dt><dd className="font-semibold text-ink">{user.twoFactorEnabled ? "On" : "Off"}</dd></div>
              <div><dt className="text-ink/55">Store name</dt><dd className="font-semibold text-ink">{user.storeName || "—"}</dd></div>
            </dl>

            <div>
              <h3 className="font-primary text-xs font-bold text-ink mb-2">Verification history</h3>
              {result.kycHistory.length === 0 ? (
                <p className="text-xs text-ink/60">No verification attempts.</p>
              ) : (
                <ul className="text-xs divide-y divide-ink-faint border border-ink-faint rounded-ui">
                  {[...result.kycHistory].reverse().slice(0, 10).map((v) => (
                    <li key={v.id} className="px-3 py-2 flex flex-wrap gap-x-3 gap-y-1">
                      <span className="text-ink/60">{fmtDate(v.createdAt)}</span>
                      <span className="font-semibold text-ink">{v.status}</span>
                      {v.rejectionReason && <span className="text-state-error-strong">{v.rejectionReason}</span>}
                      <span className="text-ink/70">{historyNote(v.metadata)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="font-primary text-xs font-bold text-ink mb-2">Payout accounts</h3>
              {result.payoutAccounts.length === 0 ? (
                <p className="text-xs text-ink/60">None.</p>
              ) : (
                <ul className="text-xs space-y-1">
                  {result.payoutAccounts.map((a) => (
                    <li key={a.id}>
                      <span className="font-mono font-bold">{a.maskedDetails}</span> · {a.accountName} ·{" "}
                      {a.accountType === "business" ? "business · " : ""}
                      <span className="font-semibold">{a.nameMatchStatus}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-ink-faint pt-4 space-y-2 max-w-lg">
              <h3 className="font-primary text-xs font-bold text-ink">Require re-verification</h3>
              <p className="text-xs text-ink/65">
                Use when their legal name changed or their ID record was wrong. It unlocks their name and asks them to
                verify again. Your reason is saved in their history.
              </p>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                placeholder="e.g. Legal name changed after marriage (NIMC record updated)"
                aria-label="Reason for re-verification"
                className={`${field} w-full h-auto py-2`}
              />
              <button
                type="button"
                disabled={busy || reason.trim().length < 5 || user.kycStatus === "pending"}
                onClick={() => void requestReverification()}
                className={`${pill} bg-state-error-strong text-white`}
              >
                Require re-verification
              </button>
              {actionMessage && <p className="text-xs text-ink/80">{actionMessage}</p>}
            </div>
          </div>
        )}
      </div>

      {/* Lost-authenticator account recovery */}
      <div className="space-y-3 border-t border-ink-faint pt-6">
        <div className="flex items-center gap-2">
          <LifeBuoy className="h-4 w-4 text-ink" />
          <h2 className="font-primary text-base font-bold text-ink">
            Account recovery requests <span className="text-ink/50">({recoveries.length})</span>
          </h2>
        </div>
        <p className="text-xs text-ink/60">
          The requester proved the password and the account email. Approving removes two-step sign-in, signs the user
          out everywhere, pauses payouts for 72 hours, and asks verified sellers to confirm their ID again. Contact
          the user through a channel you already trust before approving.
        </p>
        {recoveries.length === 0 ? (
          <p className="text-xs text-ink/60">No recovery requests.</p>
        ) : (
          <ul className="space-y-3">
            {recoveries.map(({ request: rq, user: u, previousAttempts }) => (
              <li key={rq.id} className="border border-ink-faint p-4 space-y-2 rounded-card">
                <div className="text-xs grid grid-cols-1 sm:grid-cols-2 gap-1">
                  <span><span className="text-ink/55">User:</span> {u?.email}</span>
                  <span><span className="text-ink/55">Legal name:</span> <strong>{u?.legalName || "not verified"}</strong></span>
                  <span><span className="text-ink/55">KYC:</span> {u?.kycStatus}</span>
                  <span><span className="text-ink/55">Account created:</span> {fmtDate(u?.createdAt)}</span>
                  <span><span className="text-ink/55">Requested:</span> {fmtDate(rq.createdAt)}</span>
                  <span><span className="text-ink/55">Email confirmed:</span> {fmtDate(rq.emailVerifiedAt)}</span>
                  <span><span className="text-ink/55">From IP:</span> {rq.requestIp || "—"}</span>
                  <span className="truncate" title={rq.userAgent}><span className="text-ink/55">Device:</span> {rq.userAgent || "—"}</span>
                </div>
                <p className="text-xs bg-paper border border-ink-faint p-2.5 rounded-card">
                  <span className="text-ink/55">What happened:</span> {rq.reason}
                </p>
                {previousAttempts > 0 && (
                  <p className="text-xs text-state-warning-strong">
                    {previousAttempts} earlier recovery attempt{previousAttempts === 1 ? "" : "s"} on this account.
                  </p>
                )}
                <input
                  value={recoveryNotes[rq.id] || ""}
                  onChange={(e) => setRecoveryNotes((prev) => ({ ...prev, [rq.id]: e.target.value }))}
                  placeholder="How you confirmed it (e.g. called the phone on file, matched ID details)"
                  aria-label="Recovery review note"
                  className={`${field} w-full`}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={(recoveryNotes[rq.id] || "").trim().length < 5}
                    onClick={() => void decideRecovery(rq.id, true)}
                    className={`${pill} bg-ink text-white`}
                  >
                    Approve recovery
                  </button>
                  <button
                    type="button"
                    disabled={(recoveryNotes[rq.id] || "").trim().length < 5}
                    onClick={() => void decideRecovery(rq.id, false)}
                    className={`${pill} border border-state-error-strong text-state-error-strong`}
                  >
                    Decline
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {recoveryMessage && <p className="text-sm text-ink/80">{recoveryMessage}</p>}
      </div>

      {/* Businesses that couldn't be checked with CAC automatically */}
      <div className="space-y-3 border-t border-ink-faint pt-6">
        <div className="flex items-center gap-2">
          <Briefcase className="h-4 w-4 text-ink" />
          <h2 className="font-primary text-base font-bold text-ink">
            Businesses awaiting review <span className="text-ink/50">({businesses.length})</span>
          </h2>
        </div>
        <p className="text-xs text-ink/60">
          Look the number up on the CAC public search (search.cac.gov.ng). Approve only if the business is active and
          the seller&apos;s verified name is its proprietor, a director or a trustee. Correct the name to CAC&apos;s if it
          differs: business bank accounts are matched against it.
        </p>
        {businesses.length === 0 ? (
          <p className="text-xs text-ink/60">Nothing to review.</p>
        ) : (
          <ul className="space-y-3">
            {businesses.map(({ business: b, userEmail, legalName }) => (
              <li key={b.id} className="border border-ink-faint p-4 space-y-2 rounded-card">
                <div className="text-xs grid grid-cols-1 sm:grid-cols-2 gap-1">
                  <span><span className="text-ink/55">User:</span> {userEmail}</span>
                  <span><span className="text-ink/55">Verified name:</span> <strong>{legalName}</strong></span>
                  <span><span className="text-ink/55">Business:</span> <strong>{b.businessName}</strong></span>
                  <span>
                    <span className="text-ink/55">CAC number:</span>{" "}
                    <span className="font-mono">{BUSINESS_PREFIX[b.businessType] ?? ""} {b.registrationNumber}</span>
                  </span>
                  {b.people && b.people.length > 0 && (
                    <span className="sm:col-span-2">
                      <span className="text-ink/55">CAC lists:</span> {b.people.join(", ")}
                    </span>
                  )}
                  <span><span className="text-ink/55">Submitted:</span> {fmtDate(b.createdAt)}</span>
                </div>
                {b.note && (
                  <p className="text-xs bg-paper border border-ink-faint p-2.5 rounded-card">
                    <span className="text-ink/55">Why it&apos;s here:</span> {b.note}
                  </p>
                )}
                <input
                  value={businessNames[b.id] ?? ""}
                  onChange={(e) => setBusinessNames((prev) => ({ ...prev, [b.id]: e.target.value }))}
                  placeholder={`Registered name on CAC, if not "${b.businessName}"`}
                  aria-label="Registered business name"
                  className={`${field} w-full`}
                />
                <input
                  value={businessNotes[b.id] || ""}
                  onChange={(e) => setBusinessNotes((prev) => ({ ...prev, [b.id]: e.target.value }))}
                  placeholder="Reason (e.g. CAC search shows them as proprietor, status active)"
                  aria-label="Business review reason"
                  className={`${field} w-full`}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={(businessNotes[b.id] || "").trim().length < 5}
                    onClick={() => void decideBusiness(b.id, true)}
                    className={`${pill} bg-ink text-white`}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={(businessNotes[b.id] || "").trim().length < 5}
                    onClick={() => void decideBusiness(b.id, false)}
                    className={`${pill} border border-state-error-strong text-state-error-strong`}
                  >
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {businessError && <p className="text-sm text-state-error-strong">{businessError}</p>}
      </div>

      {/* Payout account review */}
      <div className="space-y-3 border-t border-ink-faint pt-6">
        <div className="flex items-center gap-2">
          <Landmark className="h-4 w-4 text-ink" />
          <h2 className="font-primary text-base font-bold text-ink">
            Payout accounts awaiting review <span className="text-ink/50">({reviews.length})</span>
          </h2>
        </div>
        {reviews.length === 0 ? (
          <p className="text-xs text-ink/60">Nothing to review.</p>
        ) : (
          <ul className="space-y-3">
            {reviews.map((r) => (
              <li key={r.account.id} className="border border-ink-faint p-4 space-y-2 rounded-card">
                <div className="text-xs grid grid-cols-1 sm:grid-cols-2 gap-1">
                  <span><span className="text-ink/55">User:</span> {r.userEmail}</span>
                  <span><span className="text-ink/55">Verified name:</span> <strong>{r.legalName}</strong></span>
                  <span><span className="text-ink/55">Account:</span> {r.account.maskedDetails}</span>
                  <span><span className="text-ink/55">Bank&apos;s account name:</span> <strong>{r.account.accountName}</strong></span>
                  <span>
                    <span className="text-ink/55">Type:</span>{" "}
                    {r.account.accountType === "business" ? "Business" : "Personal"}
                  </span>
                  {r.business && (
                    <span>
                      <span className="text-ink/55">Their business:</span> <strong>{r.business.businessName}</strong> (
                      {r.business.status})
                    </span>
                  )}
                </div>
                <input
                  value={reviewReasons[r.account.id] || ""}
                  onChange={(e) => setReviewReasons((prev) => ({ ...prev, [r.account.id]: e.target.value }))}
                  placeholder="Reason (e.g. business account, CAC documents checked)"
                  aria-label="Review reason"
                  className={`${field} w-full`}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={(reviewReasons[r.account.id] || "").trim().length < 5}
                    onClick={() => void review(r.account.id, true)}
                    className={`${pill} bg-ink text-white`}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={(reviewReasons[r.account.id] || "").trim().length < 5}
                    onClick={() => void review(r.account.id, false)}
                    className={`${pill} border border-state-error-strong text-state-error-strong`}
                  >
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {reviewError && <p className="text-sm text-state-error-strong">{reviewError}</p>}
      </div>
    </section>
  );
}
