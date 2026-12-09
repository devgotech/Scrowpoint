"use client";

import { FormEvent, useState } from "react";
import { adminApi, DEFAULT_RULING_LIMIT, type InvitableStaffRole } from "@/lib/api";
import { Button } from "@/components/ui/button";

const ROLE_OPTIONS: { value: InvitableStaffRole; label: string; description: string }[] = [
  {
    value: "mediator",
    label: "Mediator",
    description:
      "Decides the dispute cases assigned to them, up to their ruling limit; a senior mediator approves rulings above it. No access to accounts, identity checks or support.",
  },
  {
    value: "senior_mediator",
    label: "Senior mediator",
    description:
      "Everything a mediator does, with no ruling limit, plus: sees the whole queue, assigns cases, takes escalated and flagged cases, approves big rulings and decides appeals of them.",
  },
  {
    value: "support",
    label: "Support agent",
    description: "Reads and answers customer support tickets. No access to disputes, accounts, identity checks or payouts.",
  },
];

/**
 * Admin-only: invite a mediator or a support agent with a one-time link.
 * onInvited lets the page refresh the staff list so the pending invitation
 * shows straight away.
 */
export function MediatorInvitationPanel({ onInvited }: { onInvited?: () => void } = {}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InvitableStaffRole>("mediator");
  const [inviteUrl, setInviteUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [limit, setLimit] = useState(String(DEFAULT_RULING_LIMIT));
  const limitValue = Number(limit.replace(/[^0-9.]/g, "")) || 0;
  const selected = ROLE_OPTIONS.find((option) => option.value === role) ?? ROLE_OPTIONS[0];

  const createInvitation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setInviteUrl("");
    setIsSubmitting(true);

    const result = await adminApi.createMediatorInvitation({
      email,
      role,
      ...(role === "mediator" ? { rulingLimit: limitValue } : {}),
    });
    setIsSubmitting(false);
    if (!result.ok || !result.data) {
      setError(result.error || "Unable to create the invitation.");
      return;
    }

    const url = new URL("/mediator-invite", window.location.origin);
    url.searchParams.set("token", result.data.token);
    setInviteUrl(url.toString());
    setEmail("");
    const invitedAs = ROLE_OPTIONS.find((option) => option.value === result.data!.role)?.label ?? "staff member";
    if (result.data.emailed) {
      setMessage(`We've emailed a one-time ${invitedAs.toLowerCase()} invitation to ${result.data.email}. It expires in 24 hours.`);
    } else {
      setMessage(
        `One-time ${invitedAs.toLowerCase()} invitation created for ${result.data.email}, but it couldn't be emailed${
          result.data.emailError ? ` (${result.data.emailError})` : ""
        }. Copy the link below and send it to them.`
      );
    }
    onInvited?.();
  };

  const copyInvitation = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setMessage("Invitation link copied. Share it directly with the person you invited.");
    } catch (copyError) {
      console.error("Unable to copy the invitation link.", copyError);
      setError("Could not copy the link. Select and copy it manually.");
    }
  };

  return (
    <section className="border border-ink-faint bg-surface p-5 space-y-4 rounded-card">
      <div>
        <h2 className="font-primary text-base font-bold tracking-[-0.03em]">
          Invite staff
        </h2>
        <p className="mt-1 text-xs text-ink/65">
          Each person gets their own account. We email them a single-use link that expires after 24 hours; you can also
          copy it below.
        </p>
      </div>

      <form onSubmit={createInvitation} className="space-y-3">
        <fieldset className="flex flex-wrap gap-2">
          <legend className="sr-only">Role</legend>
          {ROLE_OPTIONS.map((option) => (
            <label
              key={option.value}
              className={`cursor-pointer border px-3 py-1.5 text-xs font-semibold rounded-full ${
                role === option.value ? "border-ink bg-ink text-white" : "border-ink/20 text-ink hover:border-ink"
              }`}
            >
              <input
                type="radio"
                name="staff-role"
                value={option.value}
                checked={role === option.value}
                onChange={() => setRole(option.value)}
                className="sr-only"
              />
              {option.label}
            </label>
          ))}
        </fieldset>
        <p className="text-xs text-ink/65">{selected.description}</p>
        {role === "mediator" && (
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-ink">Ruling limit (item price, ₦)</span>
            <input
              inputMode="numeric"
              value={limit}
              onChange={(event) => setLimit(event.target.value)}
              className="w-48 border border-ink/20 px-3 py-2 text-sm outline-none focus:border-accent-orange"
            />
            <span className="block text-meta text-ink/55">
              Cases above this need a senior mediator to approve the ruling. You can change it later.
            </span>
          </label>
        )}
        <div className="flex flex-col sm:flex-row gap-3">
          <label className="sr-only" htmlFor="staff-invite-email">
            Email of the person to invite
          </label>
          <input
            id="staff-invite-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder={role === "support" ? "agent@example.com" : "mediator@example.com"}
            className="min-w-0 flex-1 border border-ink/20 px-3 py-2 text-sm outline-none focus:border-accent-orange"
          />
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Creating…" : `Invite ${selected.label.toLowerCase()}`}
          </Button>
        </div>
      </form>

      {message && <p role="status" className="text-xs text-trust-strong">{message}</p>}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}

      {inviteUrl && (
        <div className="flex flex-col sm:flex-row gap-2">
          <label className="sr-only" htmlFor="staff-invite-link">
            One-time invitation link
          </label>
          <input
            id="staff-invite-link"
            readOnly
            value={inviteUrl}
            className="min-w-0 flex-1 border border-ink/20 bg-paper px-3 py-2 text-xs rounded-card"
          />
          <Button type="button" variant="outline" onClick={copyInvitation}>
            Copy link
          </Button>
        </div>
      )}
    </section>
  );
}
