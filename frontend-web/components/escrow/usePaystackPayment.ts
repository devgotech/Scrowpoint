"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ordersApi, paymentsApi, type BackendOrderDTO } from "@/lib/api";

/**
 * Paying for an unpaid order: open Paystack, ask Paystack about a payment it
 * hasn't told us about yet, and cancel an order the buyer no longer wants.
 * Paystack sends the buyer back with ?payment=complete; that is checked
 * straight away rather than waiting for its webhook.
 */
export function usePaystackPayment(
  orderId: string,
  { onChanged, onOrder }: { onChanged: () => void; onOrder: (order: BackendOrderDTO) => void }
) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnedFromPaystack = searchParams.get("payment") === "complete";
  const [step, setStep] = useState<"idle" | "checking" | "redirecting" | "cancelling">(
    returnedFromPaystack ? "checking" : "idle"
  );
  const [note, setNote] = useState<string | null>(null);

  // Sets state only after Paystack answers, so the return effect can call it.
  const verify = async (attempts: number) => {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const res = await paymentsApi.verifyPaystack({ order_id: orderId });
      if (res.ok) {
        setStep("idle");
        onChanged();
        return;
      }
      if (res.status !== 409) {
        setStep("idle");
        setNote(res.error || "We couldn't reach Paystack to check your payment. Try again.");
        return;
      }
      // Card payments confirm in seconds; transfers can take a little longer.
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 4000));
    }
    setStep("idle");
    setNote(
      "Paystack hasn't confirmed a payment yet. A bank transfer can take a few minutes, so check again shortly. If you didn't finish paying, pay now."
    );
  };

  useEffect(() => {
    if (!orderId || !returnedFromPaystack) return;
    router.replace(`/escrow/${encodeURIComponent(orderId)}`, { scroll: false });
    // After this render, so no state is set inside the effect itself.
    void Promise.resolve().then(() => verify(4));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, returnedFromPaystack]);

  const check = () => {
    setStep("checking");
    setNote(null);
    void verify(1);
  };

  const pay = async () => {
    setStep("redirecting");
    setNote(null);
    const res = await paymentsApi.initializePaystack({ order_id: orderId });
    if (!res.ok || !res.data?.authorization_url) {
      setStep("idle");
      if (res.status === 409) onChanged();
      setNote(
        res.status !== 409
          ? res.error || "We couldn't open Paystack. Nothing has been charged; try again."
          : res.error?.includes("cancelled")
          ? "This order was cancelled, so it can't be paid. Go back to the gadget to start a new order."
          : res.error?.includes("already been paid")
          ? "This order has already been paid."
          : "This checkout has expired. Go back to the gadget and start a new checkout."
      );
      return;
    }
    window.location.assign(res.data.authorization_url);
  };

  /**
   * Drops an unpaid order and puts the listing back on sale. The server asks
   * Paystack first, so a payment on its way funds the order instead of being
   * lost. Throws with a message the confirm dialog shows.
   */
  const cancel = async () => {
    setStep("cancelling");
    setNote(null);
    const res = await ordersApi.cancel(orderId);
    setStep("idle");
    if (res.ok && res.data) {
      onOrder(res.data);
      return;
    }
    // 409: it was paid after all (now funded) or has already ended.
    if (res.status === 409) onChanged();
    throw new Error(res.error || "We couldn't cancel this order. Try again.");
  };

  return { step, note, pay, check, cancel };
}
