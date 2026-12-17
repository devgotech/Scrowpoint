"use client";

import { useState, type ReactNode } from "react";
import { UserSearch } from "lucide-react";
import {
  adminApi,
  adminIdentityApi,
  type AccountRecoveryReviewDTO,
  type BusinessReviewDTO,
  type PayoutAccountReviewDTO,
  type PendingKYCReviewDTO,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Block, Callout, DecisionBar, Facts, NameCompare, PersonFacts, Tag, Thumb, fmtDate, fmtDateTime, idCheckWords } from "./deskParts";

/**
 * The right-hand pane of the identity desk: one component per kind of item.
 * Each shows who the person is, why the item needs a person, and the
 * decision, which is always confirmed in a dialog first. Reasons are still
 * required wherever they were.
 */

/** What the reviewer has typed for an item, kept by the desk so switching items or tabs doesn't lose it. */
export interface Draft {
  reason?: string;
  name?: string;
}

interface DetailProps<T> {
  item: T;
  draft: Draft;
  onDraft: (patch: Draft) => void;
  /** Called once the decision is saved: the desk moves to the next item and says what happened. */
  onDecided: (message: string) => void | Promise<void>;
  /** Opens "Find a person" for this account. */
  onLookup: (query: string) => void;
}

const BUSINESS_PREFIX: Record<string, string> = { bn: "BN", co: "RC", it: "IT" };

const MIN_REASON = 5;
const hasReason = (text?: string) => (text ?? "").trim().length >= MIN_REASON;

/** Starter reasons an admin can pick and then edit. */
const REJECT_REASONS = [
  "The ID photo is blurry or cut off. Please retake it in good light with the whole ID in the frame.",
  "The selfie doesn't clearly match the photo on the ID.",
  "The ID has expired. Please use a current government ID.",
  "The name on the ID doesn't match the name on this account.",
];

function Heading({ name, sub, tags, onLookup }: { name: string; sub?: string; tags?: ReactNode; onLookup?: () => void }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h2 className="break-words font-primary text-xl font-semibold leading-tight tracking-[-0.02em] text-ink">{name}</h2>
        {sub && <p className="mt-1 break-words text-sm text-ink-medium">{sub}</p>}
        {tags && <div className="mt-2.5 flex flex-wrap gap-1.5">{tags}</div>}
      </div>
      {onLookup && (
        <Button variant="ghost" onClick={onLookup} leadingIcon={<UserSearch />} className="-mr-2 active:bg-ink/10">
          Full record
        </Button>
      )}
    </header>
  );
}

type Pending = { kind: "approve" | "reject"; title: string; description: string; confirmLabel: string; tone: "default" | "danger" };

// ---------------------------------------------------------------------------
// ID checks
// ---------------------------------------------------------------------------

export function IdCheckDetail({
  item,
  isOwn,
  draft,
  onDraft,
  onDecided,
  onLookup,
}: DetailProps<PendingKYCReviewDTO> & { isOwn: boolean }) {
  const [confirming, setConfirming] = useState<"approve" | "reject" | null>(null);
  const name = item.fullName || item.email;
  const manual = item.source === "manual_upload";
  const waitingForSmileId = item.status === "pending";
  // Prefilled with the best name we have; the reviewer confirms or corrects it against the ID.
  const legalNameValue = draft.name ?? item.verifiedName ?? item.legalName ?? item.fullName ?? "";
  const legalName = legalNameValue.trim();
  const [nameError, setNameError] = useState<string | null>(null);
  const reason = (draft.reason ?? "").trim();

  // Runs from the dialog. A failure throws, so the dialog stays open and shows it.
  const save = async (approve: boolean) => {
    if (!approve && !hasReason(reason)) throw new Error("Write the reason the person will see before rejecting.");
    if (approve && !legalName) throw new Error("Enter the legal name as printed on the ID before approving.");
    const result = await adminApi.reviewKYC(item.id, {
      approve,
      reason: approve ? undefined : reason,
      legalName: approve ? legalName : undefined,
    });
    if (!result.ok) throw new Error(`Not saved: ${result.error || "request failed"}`);
    await onDecided(
      approve
        ? `Approved identity verification for ${name}. They've been emailed.`
        : `Rejected identity verification for ${name}. They've been emailed the reason and can try again.`
    );
  };

  return (
    <div className="space-y-6">
      <Heading
        name={name}
        sub={item.fullName ? item.email : undefined}
        onLookup={() => onLookup(item.email)}
        tags={
          <>
            <Tag>{item.idType || "Identity document"}</Tag>
            <Tag>{manual ? "ID upload" : waitingForSmileId ? "Waiting for Smile ID" : "Smile ID"}</Tag>
            {item.recoveryCheck && <Tag tone="warning">Recovered account</Tag>}
          </>
        }
      />

      <Callout tone="warning" title="Why it needs a person">
        {item.reason ||
          (manual
            ? "Smile ID couldn't be used, so the person uploaded their ID and a selfie."
            : waitingForSmileId
              ? "Smile ID hasn't sent its result yet."
              : "Smile ID couldn't decide this check.")}
      </Callout>

      {item.recoveryCheck && (
        <Callout tone="warning" title="This account was recovered">
          Approve only if the ID is for the same person as the verified name on the account ({item.legalName || "not recorded"}).
        </Callout>
      )}

      <Block title="Who they are">
        <PersonFacts
          userId={item.userId}
          email={item.email}
          joined={item.accountCreatedAt}
          extra={[
            { label: "Phone", value: item.phone },
            { label: "Location", value: item.location },
            {
              label: "Earlier checks",
              value: item.previousAttempts ? `${item.previousAttempts} (${item.previousRejections} rejected)` : "None",
            },
          ]}
        />
      </Block>

      <Block title="Names">
        <NameCompare
          left={{ label: "Name on the ID record", value: item.verifiedName }}
          right={{ label: item.legalName ? "Verified name on the account" : "Account name", value: item.legalName || item.fullName }}
        />
      </Block>

      <Block title={manual ? "Photos they uploaded" : "What Smile ID sent"}>
        {manual ? (
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <Thumb label="ID" url={item.documentUrl} />
            <Thumb label="Selfie" url={item.selfieUrl} />
          </div>
        ) : (
          <Callout tone="info">
            Smile ID keeps the selfie and ID images. Open the job in the Smile ID portal to compare them
            {item.smileJobId ? ` (job ${item.smileJobId})` : ""}.
          </Callout>
        )}
        <Facts
          items={[
            { label: "Date of birth", value: item.dateOfBirth },
            { label: "ID number", value: item.idNumberLast4 ? `•••• ${item.idNumberLast4}` : undefined },
            { label: "Smile ID job", value: item.smileJobId },
            { label: "Sent in", value: fmtDateTime(item.submittedAt) },
          ]}
        />
      </Block>

      <Block title="Your decision">
        <Field
          label="Legal name as printed on the ID"
          hint="Needed to approve. Check it against the ID and correct it if it differs. Payout bank accounts must be in this name."
          error={nameError ?? undefined}
          required
        >
          <Input
            value={legalNameValue}
            onChange={(e) => {
              onDraft({ name: e.target.value });
              if (e.target.value.trim()) setNameError(null);
            }}
            placeholder="e.g. Ngozi Adaeze Eze"
            autoComplete="off"
            disabled={isOwn}
          />
        </Field>
      </Block>

      <DecisionBar
        disabled={isOwn}
        hint={isOwn ? "This is your own identity check. Another admin has to review it." : undefined}
        onApprove={() => {
          if (!legalName) {
            setNameError("Enter the legal name as printed on the ID to approve.");
            return;
          }
          setConfirming("approve");
        }}
        onReject={() => setConfirming("reject")}
      />

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        title={confirming === "reject" ? `Reject ${name}'s identity check?` : `Approve ${name}'s identity check?`}
        description={
          confirming === "reject"
            ? "They'll be emailed your reason and asked to try again."
            : `They'll be emailed that they're verified. Their legal name is saved as ${legalName}, and payout bank accounts must be in that name.`
        }
        confirmLabel={confirming === "reject" ? "Reject" : "Approve"}
        tone={confirming === "reject" ? "danger" : "default"}
        onConfirm={() => save(confirming !== "reject")}
      >
        {confirming === "reject" && (
          <div className="space-y-3">
            <Field label="Reason the person will see">
              <Textarea value={draft.reason ?? ""} onChange={(e) => onDraft({ reason: e.target.value })} rows={3} />
            </Field>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Common reasons">
              {REJECT_REASONS.map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => onDraft({ reason: text })}
                  className="min-h-9 rounded-full border border-ink/30 px-3 text-left text-sm text-ink transition-colors hover:border-ink/60 hover:bg-paper active:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                >
                  {text.split(".")[0]}
                </button>
              ))}
            </div>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared: a decision that needs a written reason first
// ---------------------------------------------------------------------------

function ReasonedDecision({
  label,
  placeholder,
  draft,
  onDraft,
  approve,
  reject,
  run,
}: {
  /** The reason field's label. */
  label: string;
  placeholder: string;
  draft: Draft;
  onDraft: (patch: Draft) => void;
  approve: Omit<Pending, "kind">;
  reject: Omit<Pending, "kind">;
  /** Saves the decision; throws with the message to show if it fails. */
  run: (approve: boolean) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState<Pending | null>(null);
  const ready = hasReason(draft.reason);
  return (
    <>
      <Field label={label} hint="Saved with your decision.">
        <Textarea value={draft.reason ?? ""} onChange={(e) => onDraft({ reason: e.target.value })} rows={2} placeholder={placeholder} className="min-h-20" />
      </Field>
      <DecisionBar
        approveLabel={approve.confirmLabel}
        rejectLabel={`${reject.confirmLabel}…`}
        disabled={!ready}
        hint={ready ? undefined : "Write a few words above to turn these on."}
        onApprove={() => setConfirming({ kind: "approve", ...approve })}
        onReject={() => setConfirming({ kind: "reject", ...reject })}
      />
      {confirming && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(null);
          }}
          title={confirming.title}
          description={confirming.description}
          confirmLabel={confirming.confirmLabel}
          tone={confirming.tone}
          onConfirm={() => run(confirming.kind === "approve")}
        >
          <blockquote className="rounded-ui border border-ink-faint bg-paper px-4 py-3 text-sm text-ink">{(draft.reason ?? "").trim()}</blockquote>
        </ConfirmDialog>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Account recoveries (lost authenticator app)
// ---------------------------------------------------------------------------

export function RecoveryDetail({ item, draft, onDraft, onDecided, onLookup }: DetailProps<AccountRecoveryReviewDTO>) {
  const { request: rq, user, previousAttempts } = item;
  const who = user?.email || "this account";

  const run = async (approve: boolean) => {
    const res = await adminIdentityApi.reviewRecovery(rq.id, approve, (draft.reason ?? "").trim());
    if (!res.ok || !res.data) throw new Error(res.error || "The decision wasn't saved. Try again.");
    await onDecided(
      approve
        ? `Recovery approved for ${who}. Two-step sign-in removed, all sessions signed out, payouts paused until ${fmtDateTime(res.data.payoutHoldUntil)}${
            res.data.identityRecheck ? ", and an ID re-check was requested" : ""
          }. They were emailed.`
        : `Recovery declined for ${who}. Two-step sign-in stays on and they were emailed.`
    );
  };

  return (
    <div className="space-y-6">
      <Heading
        name={user?.name || user?.legalName || who}
        sub={user?.email}
        onLookup={user?.email ? () => onLookup(user.email) : undefined}
        tags={<Tag>Lost their authenticator</Tag>}
      />

      <Callout tone="warning" title="Before you approve">
        They proved the password and the account email. Contact them through a channel you already trust before
        approving: it removes two-step sign-in, signs them out everywhere, pauses payouts for 72 hours and asks verified
        sellers to confirm their ID again.
      </Callout>

      {previousAttempts > 0 && (
        <Callout tone="warning">
          {previousAttempts} earlier recovery {previousAttempts === 1 ? "attempt" : "attempts"} on this account.
        </Callout>
      )}

      <Block title="What they said happened">
        <blockquote className="rounded-ui border border-ink-faint bg-paper px-4 py-3 text-sm leading-relaxed text-ink">{rq.reason}</blockquote>
      </Block>

      <Block title="Who they are">
        <PersonFacts
          userId={user?.id}
          email={user?.email}
          joined={user?.createdAt}
          extra={[
            { label: "Legal name", value: user?.legalName || "Not verified" },
            { label: "ID check", value: idCheckWords(user?.kycStatus) },
          ]}
        />
      </Block>

      <Block title="The request">
        <Facts
          items={[
            { label: "Asked", value: fmtDateTime(rq.createdAt) },
            { label: "Email confirmed", value: fmtDateTime(rq.emailVerifiedAt) || "Not yet" },
            { label: "From IP address", value: rq.requestIp },
            { label: "Device", value: rq.userAgent, wide: true },
          ]}
        />
      </Block>

      <ReasonedDecision
        label="How you confirmed it's them"
        placeholder="e.g. Called the phone on file and matched their ID details"
        draft={draft}
        onDraft={onDraft}
        run={run}
        approve={{
          title: `Approve the recovery of ${who}?`,
          description:
            "Two-step sign-in is removed, they're signed out everywhere, payouts pause for 72 hours, and verified sellers are asked to confirm their ID again. They're emailed.",
          confirmLabel: "Approve recovery",
          tone: "danger",
        }}
        reject={{
          title: `Decline the recovery of ${who}?`,
          description: "Two-step sign-in stays on, and they're emailed.",
          confirmLabel: "Decline",
          tone: "default",
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Businesses CAC couldn't confirm automatically
// ---------------------------------------------------------------------------

export function BusinessDetail({ item, draft, onDraft, onDecided, onLookup }: DetailProps<BusinessReviewDTO>) {
  const { business: b, userEmail, legalName } = item;
  const corrected = (draft.name ?? "").trim();
  const finalName = corrected.length >= 3 ? corrected.toUpperCase() : b.businessName;

  const run = async (approve: boolean) => {
    const res = await adminIdentityApi.reviewBusiness(b.id, approve, (draft.reason ?? "").trim(), corrected || undefined);
    if (!res.ok) throw new Error(res.error || "The decision wasn't saved. Try again.");
    await onDecided(approve ? `${finalName} is now a verified business.` : `${b.businessName} was rejected.`);
  };

  return (
    <div className="space-y-6">
      <Heading
        name={b.businessName}
        sub={userEmail}
        onLookup={userEmail ? () => onLookup(userEmail) : undefined}
        tags={
          <Tag>
            {BUSINESS_PREFIX[b.businessType] ?? ""} {b.registrationNumber}
          </Tag>
        }
      />

      <Callout tone="warning" title="Why it needs a person">
        {b.note || "CAC couldn't confirm this business automatically."}
      </Callout>

      <Callout tone="info" title="How to check">
        Look the number up on the{" "}
        <a
          href="https://search.cac.gov.ng"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium underline decoration-ink/30 underline-offset-4 hover:decoration-ink"
        >
          CAC public search
        </a>
        . Approve only if the business is active and the seller&apos;s verified name is its proprietor, a director or a
        trustee.
      </Callout>

      <Block title="Names">
        <NameCompare
          left={{ label: "Seller's verified name", value: legalName }}
          right={{ label: "People CAC lists", value: b.people && b.people.length > 0 ? b.people.join(", ") : undefined }}
        />
      </Block>

      <Block title="Who they are">
        <PersonFacts userId={b.userId} email={userEmail} extra={[{ label: "Sent in", value: fmtDateTime(b.createdAt) }]} />
      </Block>

      <Block title="Your decision">
        <Field
          label="Registered name on CAC"
          hint={`Only if it isn't "${b.businessName}". Business bank accounts are matched against it.`}
          optional
        >
          <Input value={draft.name ?? ""} onChange={(e) => onDraft({ name: e.target.value })} autoComplete="off" />
        </Field>
        <ReasonedDecision
          label="Reason"
          placeholder="e.g. CAC search shows them as proprietor, status active"
          draft={draft}
          onDraft={onDraft}
          run={run}
          approve={{
            title: `Approve ${finalName}?`,
            description: `It's marked as a verified business under the name ${finalName}. The seller can then be paid into a bank account in that name. We don't email them about this.`,
            confirmLabel: "Approve",
            tone: "default",
          }}
          reject={{
            title: `Reject ${b.businessName}?`,
            description: "It's marked as rejected, so the seller can't be paid into a business bank account for it. We don't email them about this.",
            confirmLabel: "Reject",
            tone: "danger",
          }}
        />
      </Block>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Payout bank accounts whose name didn't match
// ---------------------------------------------------------------------------

export function PayoutAccountDetail({ item, draft, onDraft, onDecided, onLookup }: DetailProps<PayoutAccountReviewDTO>) {
  const { account, userEmail, legalName, business } = item;
  const forBusiness = account.accountType === "business";
  const label = account.maskedDetails || account.bankName || "this account";

  const run = async (approve: boolean) => {
    const res = await adminIdentityApi.reviewPayoutAccount(account.id, approve, (draft.reason ?? "").trim());
    if (!res.ok) throw new Error(res.error || "The decision wasn't saved. Try again.");
    await onDecided(
      approve
        ? `Approved ${label} for ${userEmail}. They've been emailed.`
        : `Rejected ${label} for ${userEmail}. They've been emailed the reason.`
    );
  };

  return (
    <div className="space-y-6">
      <Heading
        name={account.accountName || label}
        sub={userEmail}
        onLookup={userEmail ? () => onLookup(userEmail) : undefined}
        tags={
          <>
            <Tag>{label}</Tag>
            <Tag>{forBusiness ? "Business account" : "Personal account"}</Tag>
          </>
        }
      />

      <Callout tone="warning" title="Why it needs a person">
        The bank&apos;s name for this account doesn&apos;t match {forBusiness ? "the seller's verified business" : "the seller's verified legal name"}.
        Payouts wait until someone decides.
      </Callout>

      <Block title="Names">
        <NameCompare
          left={{ label: "Bank's account name", value: account.accountName }}
          right={
            forBusiness && business
              ? { label: "Their business", value: business.businessName }
              : { label: "Seller's verified name", value: legalName }
          }
        />
      </Block>

      <Block title="Who they are">
        <PersonFacts
          userId={account.userId}
          email={userEmail}
          extra={[
            { label: "Verified name", value: legalName },
            {
              label: "Their business",
              value: business ? `${business.businessName} (${business.status === "verified" ? "verified" : business.status === "review" ? "waiting for review" : "rejected"})` : undefined,
            },
            { label: "Account added", value: fmtDate(account.createdAt) },
          ]}
        />
      </Block>

      <Block title="Your decision">
        <ReasonedDecision
          label="Reason"
          placeholder="e.g. Business account, CAC documents checked"
          draft={draft}
          onDraft={onDraft}
          run={run}
          approve={{
            title: `Approve ${label}?`,
            description: `Payouts can go to this account${account.accountName ? ` (${account.accountName})` : ""}. The seller is emailed that it's approved.`,
            confirmLabel: "Approve",
            tone: "default",
          }}
          reject={{
            title: `Reject ${label}?`,
            description: "Payouts can't go to this account. The seller is emailed your reason, shown below.",
            confirmLabel: "Reject",
            tone: "danger",
          }}
        />
      </Block>
    </div>
  );
}
