"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { ordersApi, type BackendOrderDTO, type CancelRequestDTO, type CancelRequestStateDTO } from "@/lib/api";

const NOTE_MAX = 300;
const POLL_MS = 30_000;

const naira = (value: number) => `₦${Math.round(value).toLocaleString("en-NG")}`;

export interface CancelRequestPanelProps {
  orderId: string;
  role: "buyer" | "seller";
  /** Everything the buyer paid, which they get back if this ends in a cancel. */
  total: number;
  /** The other side's name, for the sentence ("Bakare Gadgets asked to cancel"). */
  otherName: string;
  /** The other side accepted and the order is now refunded. */
  onCancelled: (order: BackendOrderDTO) => void;
  /** The request ended some other way (the order moved on): reload the order. */
  onMoved: () => void;
  /**
   * Offer "Ask to cancel" (default true). False once the buyer can cancel on
   * their own after a missed ship-by deadline; an open request still shows.
   */
  allowAsk?: boolean;
}

/**
 * Mutual cancel, before the order is sent: "Ask to cancel" for either side,
 * and the pending request with Accept / Decline for the other side or
 * Withdraw for the asker. The server decides every rule; this only asks.
 */
export function CancelRequestPanel({
  orderId,
  role,
  total,
  otherName,
  onCancelled,
  onMoved,
  allowAsk = true,
}: CancelRequestPanelProps) {
  const [state, setState] = useState<CancelRequestStateDTO | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [accepting, setAccepting] = useState(false);
  const [busy, setBusy] = useState<"decline" | "withdraw" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hadOpen = useRef(false);

  const load = useCallback(async () => {
    const res = await ordersApi.cancelRequest(orderId);
    if (!res.ok || !res.data) return;
    const open = res.data.request?.status === "open";
    // A request we saw open is gone and the order can't be asked about
    // any more: it was sent, cancelled or disputed meanwhile.
    if (hadOpen.current && !open && !res.data.canAsk) onMoved();
    hadOpen.current = open;
    setState(res.data);
  }, [orderId, onMoved]);

  useEffect(() => {
    void Promise.resolve().then(load);
    const id = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const request: CancelRequestDTO | null = state?.request ?? null;
  const open = request?.status === "open" ? request : null;

  const ask = async () => {
    const words = note.trim().replace(/\s+/g, " ");
    if (words.length > NOTE_MAX) throw new Error(`Keep your note to ${NOTE_MAX} characters or fewer.`);
    const res = await ordersApi.askToCancel(orderId, words);
    if (!res.ok || !res.data) throw new Error(res.error || "The request wasn't sent. Try again.");
    setState(res.data);
    hadOpen.current = true;
    setNote("");
  };

  const accept = async () => {
    const res = await ordersApi.acceptCancel(orderId);
    if (!res.ok || !res.data) throw new Error(res.error || "The order wasn't cancelled. Reload it and try again.");
    onCancelled(res.data.order);
  };

  const answer = async (kind: "decline" | "withdraw") => {
    setBusy(kind);
    setError(null);
    const res = kind === "decline" ? await ordersApi.declineCancel(orderId) : await ordersApi.withdrawCancel(orderId);
    setBusy(null);
    if (!res.ok) {
      setError(res.error || "That didn't work. Reload the order and try again.");
      void load();
      return;
    }
    hadOpen.current = false;
    await load();
  };

  if (!state) return null;
  const canAsk = state.canAsk && allowAsk;
  // Nothing to show: no request to answer or report, and asking is off.
  if (!request && !canAsk) return null;

  const refundLine = role === "buyer" ? `You get ${naira(total)} back, including our fee.` : "The buyer is refunded in full, and you get no strike.";

  return (
    <div className="border-t border-ink/10 pt-4">
      {open ? (
        <div className="space-y-3">
          {open.mine ? (
            <>
              <p className="text-sm text-ink">
                You asked to cancel this order. We&apos;ve told {otherName}; if they don&apos;t answer, it lapses in 24 hours.
              </p>
              {open.note && <p className="text-sm text-ink-medium">Your note: &ldquo;{open.note}&rdquo;</p>}
              <Button variant="secondary" size="sm" onClick={() => void answer("withdraw")} loading={busy === "withdraw"} disabled={busy !== null}>
                Withdraw request
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm text-ink">
                {otherName} asked to cancel this order before it&apos;s sent. {refundLine}
              </p>
              {open.note && <p className="text-sm text-ink-medium">Their note: &ldquo;{open.note}&rdquo;</p>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setAccepting(true)} disabled={busy !== null}>
                  Accept
                </Button>
                <Button variant="secondary" size="sm" onClick={() => void answer("decline")} loading={busy === "decline"} disabled={busy !== null}>
                  Decline
                </Button>
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-state-error-strong">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {request && request.status === "declined" && request.mine && (
            <p className="text-sm text-ink-medium">{otherName} declined your request. The order carries on.</p>
          )}
          {request && request.status === "expired" && request.mine && (
            <p className="text-sm text-ink-medium">Your request lapsed with no answer. The order carries on.</p>
          )}
          {canAsk && (
            <>
              <p className="text-sm text-ink-medium">Changed your mind? You can both agree to cancel before it&apos;s sent.</p>
              <Button variant="secondary" size="sm" onClick={() => setAsking(true)}>
                Ask to cancel
              </Button>
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={asking}
        onOpenChange={(next) => {
          setAsking(next);
          if (!next) setNote("");
        }}
        title="Ask to cancel this order?"
        description={
          role === "buyer"
            ? `${otherName} has to agree. If they do, you get ${naira(total)} back, including our fee, and the order is cancelled. If they don't answer in 24 hours, the request lapses.`
            : `${otherName} has to agree. If they do, they get ${naira(total)} back, including our fee, with no strike for you, and your listing goes back on sale. If they don't answer in 24 hours, the request lapses.`
        }
        confirmLabel="Send request"
        cancelLabel="Not now"
        onConfirm={ask}
      >
        <Field label="Add a note (optional)" hint={`Up to ${NOTE_MAX} characters. ${otherName} sees this. Phone numbers and links are hidden.`}>
          <Textarea rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </ConfirmDialog>

      <ConfirmDialog
        open={accepting}
        onOpenChange={setAccepting}
        title="Cancel this order?"
        description={
          role === "buyer"
            ? `The order is cancelled and you get ${naira(total)} back, including our fee. It goes back to the card or account you paid with.`
            : `The order is cancelled and the buyer gets ${naira(total)} back, including our fee. There's no strike for you, and your listing goes back on sale.`
        }
        confirmLabel="Cancel order"
        cancelLabel="Keep the order"
        tone="danger"
        onConfirm={accept}
      />
    </div>
  );
}
