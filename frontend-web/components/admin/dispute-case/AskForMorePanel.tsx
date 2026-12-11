"use client";

import React, { useId, useState } from "react";
import { ChevronDown, MessageSquarePlus } from "lucide-react";
import {
  adminApi,
  EVIDENCE_REQUEST_MAX_LENGTH,
  EVIDENCE_REQUEST_MIN_LENGTH,
  type EvidenceRequestDTO,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatWhen } from "./caseFormat";

const STATE_LABEL: Record<EvidenceRequestDTO["state"], string> = {
  open: "Waiting for an answer",
  fulfilled: "Answered",
  lapsed: "No answer in time",
};

/**
 * The mediator's "ask for more": what has been asked of each side and where it
 * stands, and a small form to ask the buyer or the seller for one named item.
 * The side has 24 hours to add it in the escrow room; one request per side can
 * be open at a time. The form stays folded away until "Ask for more" is pressed.
 */
export function AskForMorePanel({
  caseId,
  requests,
  canAsk,
  onDone,
}: {
  caseId: string;
  requests: EvidenceRequestDTO[];
  /** The case is with a mediator and not yet ruled on. */
  canAsk: boolean;
  onDone: () => void | Promise<void>;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [party, setParty] = useState<"buyer" | "seller" | "">("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const waiting = (side: "buyer" | "seller") => requests.some((r) => r.party === side && r.state === "open");
  const length = text.trim().length;
  const valid = party !== "" && !waiting(party) && length >= EVIDENCE_REQUEST_MIN_LENGTH && length <= EVIDENCE_REQUEST_MAX_LENGTH;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || !party) return;
    setBusy(true);
    setError(null);
    const res = await adminApi.askForMore(caseId, { party, request: text.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Couldn't send the request.");
      return;
    }
    setText("");
    setParty("");
    setOpen(false);
    await onDone();
  };

  if (!canAsk && requests.length === 0) return null;

  return (
    <div className="space-y-3">
      {requests.length > 0 && (
        <ul className="space-y-2" aria-label="Requests for more evidence">
          {requests.map((r) => (
            <li key={r.id} className="rounded-ui border border-ink-faint bg-paper px-4 py-3 text-sm leading-relaxed text-ink">
              <p className="font-semibold">
                Asked the {r.party}: <span className="font-normal">&ldquo;{r.request}&rdquo;</span>
              </p>
              <p className="text-ink-medium tabular-nums">
                {formatWhen(r.createdAt)} · {STATE_LABEL[r.state]}
                {r.state === "open" ? `, due ${formatWhen(r.dueAt)}` : r.state === "fulfilled" ? ` ${formatWhen(r.fulfilledAt)}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}

      {canAsk && (
        <>
          <Button
            variant="secondary"
            block
            aria-expanded={open}
            aria-controls={`${uid}-form`}
            onClick={() => setOpen((v) => !v)}
            leadingIcon={<MessageSquarePlus aria-hidden="true" />}
            trailingIcon={<ChevronDown aria-hidden="true" className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} />}
          >
            Ask for more
          </Button>
          <form id={`${uid}-form`} onSubmit={send} hidden={!open} className="space-y-3 rounded-ui border border-ink-faint p-4">
            <p className="text-sm leading-relaxed text-ink-medium">
              Ask one side for one named item. They&apos;re emailed and have 24 hours to add photos or a video in the escrow room.
              If nothing comes, you decide with what&apos;s there.
            </p>
            <ChoiceGroup legend="Who to ask">
              {(["buyer", "seller"] as const).map((side) => (
                <Choice
                  key={side}
                  name={`${uid}-party`}
                  value={side}
                  checked={party === side}
                  onChange={() => setParty(side)}
                  disabled={waiting(side)}
                  title={side === "buyer" ? "The buyer" : "The seller"}
                  description={waiting(side) ? "Already has a request waiting for an answer." : undefined}
                />
              ))}
            </ChoiceGroup>
            <Field
              label="What do you need?"
              hint="For example: A screenshot of Settings > Battery > Battery Health."
              error={
                length > EVIDENCE_REQUEST_MAX_LENGTH ? `Keep it under ${EVIDENCE_REQUEST_MAX_LENGTH} characters.` : undefined
              }
            >
              <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            {error && (
              <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
                {error}
              </p>
            )}
            <Button type="submit" block disabled={!valid} loading={busy}>
              Send the request
            </Button>
          </form>
        </>
      )}
    </div>
  );
}
