"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { ChevronDown } from "lucide-react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { FOCUS_RING } from "@/components/home/parts";
import { cn } from "@/lib/utils";
import { estimateEscrow } from "@/lib/escrowFees";
import {
  DELIVERY_MAX,
  PRICE_MAX,
  START_PRICE,
  backspaceOverSeparator,
  groupThousands,
  regroupInput,
  wholeNairaRows,
} from "@/lib/priceInput";
import { PRICING, naira } from "./calculatorContent";

const COPY = PRICING.calculator;

/** How long typing has to pause before the screen reader summary updates. */
const ANNOUNCE_DELAY_MS = 600;

interface Amount {
  text: string;
  value: number;
}

const amountOf = (n: number): Amount => ({ text: n > 0 ? groupThousands(n) : "", value: n });

/** A field label that also says "in naira" to screen readers. */
function LabelWithUnit({ children }: { children: string }) {
  return (
    <>
      {children}
      <span className="sr-only">{COPY.unitForScreenReaders}</span>
    </>
  );
}

/**
 * A naira amount input. Digits are regrouped as you type or paste
 * ("₦1,200,000" and "1 200 000" both work) and the caret stays after the
 * digit it followed, not at the end. Put it inside a <Field>.
 */
function AmountInput({
  amount,
  onAmount,
  large,
  className,
}: {
  amount: Amount;
  onAmount: (next: Amount) => void;
  /** The price's size: the ₦ and the digits at text-xl. */
  large?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);

  // Runs after every edit (each one makes a new amount object), including
  // edits that leave the text as it was ("a" or "," typed mid-number), where
  // React puts the old value back and the caret would otherwise jump.
  useLayoutEffect(() => {
    const input = ref.current;
    if (caret.current === null || !input || document.activeElement !== input) return;
    input.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [amount]);

  // Backspace just after a comma deletes the digit before it, rather than the
  // comma (which would regroup straight back). React's onBeforeInput doesn't
  // carry inputType, so this listens natively.
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    function onBeforeInput(event: InputEvent) {
      if (event.inputType !== "deleteContentBackward" || !input) return;
      const { selectionStart, selectionEnd, value } = input;
      if (selectionStart === null || selectionStart !== selectionEnd) return;
      const next = backspaceOverSeparator(value, selectionStart);
      if (!next) return;
      event.preventDefault();
      caret.current = next.caret;
      onAmount({ text: next.text, value: next.value });
    }
    input.addEventListener("beforeinput", onBeforeInput);
    return () => input.removeEventListener("beforeinput", onBeforeInput);
  }, [onAmount]);

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.target.value;
    const next = regroupInput(raw, event.target.selectionStart ?? raw.length);
    caret.current = next.caret;
    onAmount({ text: next.text, value: next.value });
  }

  return (
    <Input
      ref={ref}
      // ink-medium on white is above 4.5:1; Input's own leading colour (ink/50) is not.
      leading={
        <span className={cn("text-ink-medium", large && "font-primary text-xl font-semibold tracking-[-0.02em]")}>₦</span>
      }
      inputMode="numeric"
      autoComplete="off"
      value={amount.text}
      onChange={onChange}
      className={cn(large && "pl-10", className)}
    />
  );
}

/**
 * The pricing calculator: the item price, an optional delivery fee folded
 * under a disclosure, and the buyer's total and the seller's payout from
 * lib/escrowFees.ts (the same code the home page's example uses). Checkout
 * shows the server's own quote; this is an estimate.
 */
export function PriceCalculator() {
  const [price, setPrice] = useState(() => amountOf(START_PRICE));
  const [delivery, setDelivery] = useState(() => amountOf(0));
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const resultHeadingId = useId();

  const priceError = price.value > PRICE_MAX ? COPY.priceError : undefined;
  const deliveryError = delivery.value > DELIVERY_MAX ? COPY.deliveryError : undefined;
  const status: "empty" | "invalid" | "ok" =
    priceError || deliveryError ? "invalid" : price.value <= 0 ? "empty" : "ok";
  const estimate = status === "ok" ? estimateEscrow(price.value, delivery.value) : null;
  // Whole naira that add up: the true total rounded, the Paystack row takes the remainder.
  const rows = estimate ? wholeNairaRows(estimate) : null;

  const summary =
    status === "invalid"
      ? (priceError ?? deliveryError ?? "")
      : status === "empty"
        ? COPY.emptyHint
        : rows
          ? COPY.summary(rows.buyerTotal, rows.sellerReceives)
          : "";

  // One polite summary once typing settles, not one per keystroke. Nothing is
  // read on load: only a summary that differs from the last one is read.
  const [announced, setAnnounced] = useState("");
  const lastSummary = useRef(summary);
  useEffect(() => {
    if (summary === lastSummary.current) return;
    const timer = window.setTimeout(() => {
      lastSummary.current = summary;
      setAnnounced(summary);
    }, ANNOUNCE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [summary]);

  return (
    <div className="grid items-start gap-10 lg:grid-cols-2 lg:gap-20">
      <form noValidate onSubmit={(event) => event.preventDefault()} className="flex flex-col gap-6">
        <Field label={<LabelWithUnit>{COPY.priceLabel}</LabelWithUnit>} error={priceError}>
          <AmountInput
            amount={price}
            onAmount={setPrice}
            large
            className="font-primary text-xl font-semibold tabular-nums tracking-[-0.02em]"
          />
        </Field>

        <details
          open={deliveryOpen || Boolean(deliveryError)}
          onToggle={(event) => setDeliveryOpen(event.currentTarget.open)}
          className="group border-y border-ink-faint"
        >
          <summary
            className={cn(
              "flex min-h-11 cursor-pointer list-none items-center justify-between gap-6 py-3 text-left font-medium text-ink [&::-webkit-details-marker]:hidden",
              FOCUS_RING,
              "focus-visible:outline-offset-2",
            )}
          >
            {COPY.deliveryToggle}
            <ChevronDown
              aria-hidden="true"
              className="size-5 shrink-0 text-ink-medium transition-transform duration-300 group-open:rotate-180 motion-reduce:transition-none"
            />
          </summary>
          <div className="pb-5 pt-1">
            <Field label={<LabelWithUnit>{COPY.deliveryLabel}</LabelWithUnit>} hint={COPY.deliveryHint} error={deliveryError} optional>
              <AmountInput amount={delivery} onAmount={setDelivery} className="tabular-nums" />
            </Field>
          </div>
        </details>
      </form>

      <section aria-labelledby={resultHeadingId}>
        <div className="rounded-card border border-ink-faint bg-surface p-6 sm:p-10">
          <h2 id={resultHeadingId} className="font-primary text-2xl font-semibold tracking-[-0.03em] text-ink">
            {COPY.resultHeading}
          </h2>
          {estimate && rows ? (
            <dl className="mt-8">
              <ResultRow label={COPY.rows.itemPrice} value={naira(rows.itemPrice)} />
              {rows.deliveryFee > 0 && <ResultRow label={COPY.rows.delivery} value={naira(rows.deliveryFee)} />}
              <ResultRow label={COPY.rows.escrowFee(estimate.feeRate)} value={naira(rows.escrowFee)} />
              <ResultRow label={COPY.rows.paymentFee} value={naira(rows.paymentFee)} />
              <div className="mt-3 flex items-baseline justify-between gap-6 border-t border-ink pt-5">
                <dt className="font-semibold text-ink">{COPY.rows.total}</dt>
                <dd className="font-primary text-2xl font-semibold tabular-nums tracking-[-0.02em] text-ink">
                  {naira(rows.buyerTotal)}
                </dd>
              </div>
              <div className="mt-4 flex items-baseline justify-between gap-6 rounded-ui bg-surface-muted px-4 py-3">
                <dt className="text-ink">{COPY.rows.seller}</dt>
                <dd className="font-semibold tabular-nums text-ink">{naira(rows.sellerReceives)}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-8 text-ink-medium">{status === "empty" ? COPY.emptyHint : COPY.fixHint}</p>
          )}
        </div>
        <p className="mt-4 text-sm text-ink-medium">{COPY.note}</p>
      </section>

      <p aria-live="polite" className="sr-only">
        {announced}
      </p>
    </div>
  );
}

function ResultRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-2.5">
      <dt className="text-ink-medium">{label}</dt>
      <dd className="tabular-nums text-ink">{value}</dd>
    </div>
  );
}
