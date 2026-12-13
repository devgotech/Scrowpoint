"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { payoutAccountsApi, type PayoutAccountDTO } from "@/lib/api";
import { lagosDateTime } from "@/lib/lagosTime";

/**
 * Confirm a held payout account with a 6-digit code emailed to the seller, so
 * payouts to it start now instead of when the 24-hour hold ends. Sending the
 * code is a separate step, so opening the dialog never emails anything.
 *
 * Mount it with a new key each time it opens, so it starts fresh.
 */
export function ConfirmAccountDialog({
  open,
  onOpenChange,
  account,
  label,
  onConfirmed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: PayoutAccountDTO;
  /** How the account is named on the page, e.g. "GTBank ••4821". */
  label: string;
  /** Called after the account is confirmed; reloads the list. */
  onConfirmed: () => Promise<void>;
}) {
  const [sent, setSent] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const busy = sending || confirming;

  async function sendCode() {
    setError(null);
    setSending(true);
    const res = await payoutAccountsApi.sendConfirmCode(account.id);
    setSending(false);
    if (!res.ok) {
      setError(res.error || "We couldn't send a code. Please try again.");
      return;
    }
    setSent(true);
    setNotice(
      res.data?.codePreview
        ? `Email is off on this server. Your code is ${res.data.codePreview}.`
        : "We emailed a 6-digit code to your account's email address. It expires in 10 minutes."
    );
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    const digits = code.replace(/\D/g, "");
    if (digits.length !== 6) {
      setError("Enter the 6-digit code we emailed you.");
      return;
    }
    setError(null);
    setConfirming(true);
    const res = await payoutAccountsApi.confirm(account.id, digits);
    if (!res.ok) {
      setConfirming(false);
      const message = res.error || "We couldn't confirm this account. Please try again.";
      setError(message.charAt(0).toUpperCase() + message.slice(1) + (/[.!?]$/.test(message) ? "" : "."));
      return;
    }
    await onConfirmed();
    setConfirming(false);
    onOpenChange(false);
  }

  const until = lagosDateTime(account.payoutHoldUntil);

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirm {label}</DialogTitle>
          <DialogDescription className="text-sm">
            For your safety, payouts to a new bank account wait 24 hours{until ? ` (until ${until})` : ""}. If you added
            it, confirm it with a code from your email and payouts to it start now.
          </DialogDescription>
        </DialogHeader>

        {!sent ? (
          <>
            {error && (
              <p role="alert" className="text-sm text-state-error-strong">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={sendCode} loading={sending}>
                Email me a code
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={confirm} className="grid gap-5" noValidate>
            <p role="status" className="text-sm text-ink-medium">
              {notice}
            </p>
            <Field label="6-digit code" error={error ?? undefined}>
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                autoFocus
                className="tabular-nums tracking-[0.3em]"
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              />
            </Field>
            <DialogFooter>
              <Button variant="secondary" onClick={sendCode} loading={sending} disabled={confirming}>
                Send a new code
              </Button>
              <Button type="submit" loading={confirming} disabled={sending}>
                Confirm account
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
