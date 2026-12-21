"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/providers/AuthContext";
import type { EscrowState } from "@/components/EscrowTrackerStepper";
import type { EscrowDisplayState } from "@/components/EscrowStatusBar";
import { ordersApi, paymentsApi, type BackendOrderDTO, type DeviceCheckDTO, type ParkDeliveryDTO } from "@/lib/api";

/** Who is looking at the room: a party to the order, or staff reading it. */
export type EscrowViewer = "buyer" | "seller" | "staff";

/** Admin, senior mediator, mediator and support. */
export function isStaffRole(role: string | null | undefined): boolean {
  return role === "admin" || role === "senior_mediator" || role === "mediator" || role === "support";
}

/** Maps the API's escrow state to the room's stage. */
export function escrowStateOf(raw: string): EscrowState {
  switch (raw.toLowerCase()) {
    case "funds_held":
    case "funded":
      return "funds_held";
    case "cancel_pending":
      return "cancel_pending";
    case "in_transit":
    case "shipped":
      return "in_transit";
    case "inspection_period":
    case "delivered":
      return "inspection_period";
    case "disputed":
      return "disputed";
    case "completed":
    case "settled":
    case "released_manual":
      return "completed";
    case "refunded":
      return "refunded";
    case "cancelled":
      return "cancelled";
    default:
      return "pending_payment";
  }
}

/** The status island's name for a stage. */
export function statusBarStateOf(state: EscrowState): EscrowDisplayState {
  switch (state) {
    case "disputed":
      return "DISPUTED";
    case "funds_held":
    case "cancel_pending":
      return "FUNDS_HELD";
    case "in_transit":
      return "IN_TRANSIT";
    case "pending_payment":
      return "PENDING_PAYMENT";
    case "cancelled":
      return "CANCELLED";
    case "completed":
    case "released_manual":
      return "COMPLETED";
    case "refunded":
      return "REFUNDED";
    default:
      return "INSPECTION_PERIOD";
  }
}

export interface Shipment {
  waybill: string;
  courier: string;
  park: ParkDeliveryDTO | null;
}

/**
 * Loads an order for the escrow room and keeps it current: its stage, the
 * shipment, whether the viewer is the seller, and (for a settled order the
 * viewer sold) what happened to their payout.
 */
export function useEscrowOrder(orderId: string) {
  const { userId, role } = useAuth();
  const [order, setOrder] = useState<BackendOrderDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [state, setState] = useState<EscrowState>("pending_payment");
  const [shipment, setShipment] = useState<Shipment>({ waybill: "", courier: "", park: null });
  const [version, setVersion] = useState(0);

  const orderRef = useRef<BackendOrderDTO | null>(null);

  const applyOrder = useCallback((next: BackendOrderDTO) => {
    orderRef.current = next;
    setOrder(next);
    // A loaded order shows only its own tracking (none until it ships).
    setShipment({
      waybill: next.trackingNumber || next.tracking_number || "",
      courier: next.trackingCarrier || next.courier_name || "",
      park: next.park ?? null,
    });
    setState(escrowStateOf(next.escrowState || next.status || ""));
  }, []);

  /** Apply a step's result, keeping the listing from the first load. */
  const mergeOrder = useCallback(
    (next: BackendOrderDTO) => {
      const current = orderRef.current;
      applyOrder({ ...current, ...next, listing: next.listing ?? current?.listing } as BackendOrderDTO);
    },
    [applyOrder]
  );

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!orderId) return;
    let mounted = true;
    ordersApi.getById(orderId).then((res) => {
      if (!mounted) return;
      if (!res.ok || !res.data) {
        setLoadError(res.error || "We couldn't load this order.");
        return;
      }
      setLoadError(null);
      applyOrder(res.data);
    });
    return () => {
      mounted = false;
    };
  }, [orderId, version, applyOrder]);

  const sellerId = order?.listing?.sellerId ?? order?.seller_id ?? null;
  // Only the listing's seller ships; the buyer sees the buyer's side. Someone
  // who is neither, and is staff, reads the room without any actions. Anyone
  // else keeps the buyer's side (the server won't have sent them the order).
  const isSeller = Boolean(userId && sellerId && userId === sellerId);
  const buyerId = order?.buyerId ?? order?.buyer_id ?? null;
  const isBuyer = Boolean(userId && buyerId && userId === buyerId);
  const viewer: EscrowViewer = isSeller ? "seller" : isBuyer ? "buyer" : isStaffRole(role) ? "staff" : "buyer";

  // Once settled, say what really happened to the seller's money: the payout
  // may still be waiting for a bank account, or on its way.
  const settled = state === "completed" || state === "released_manual";
  const [payoutNote, setPayoutNote] = useState<string | undefined>(undefined);
  const [addBankNeeded, setAddBankNeeded] = useState(false);
  useEffect(() => {
    if (!settled || !isSeller || !orderId) return;
    let mounted = true;
    paymentsApi.listPayouts().then((res) => {
      if (!mounted || !res.ok || !Array.isArray(res.data)) return;
      const payout = res.data.find((p) => p.orderId === orderId);
      if (!payout) {
        setPayoutNote("Your payout is being prepared.");
        return;
      }
      // The server's reason starts with what to do ("Add a bank account...").
      setAddBankNeeded((payout.status === "held" || payout.status === "failed") && /^Add /.test(payout.failureReason ?? ""));
      const to = payout.account ? ` to ${payout.account}` : " to your bank account";
      switch (payout.status) {
        case "completed":
          setPayoutNote(`Your payout was sent${to}.`);
          break;
        case "processing":
          setPayoutNote(`Your payout is on its way${to}.`);
          break;
        case "held":
        case "failed":
          setPayoutNote(`Your payout hasn't been sent. ${payout.failureReason || "See your wallet for what to do."}`);
          break;
        default:
          setPayoutNote(`Your payout will be sent${to} shortly.`);
      }
    });
    return () => {
      mounted = false;
    };
  }, [settled, isSeller, orderId, version]);

  return {
    order,
    loadError,
    state,
    setState,
    shipment,
    setShipment,
    applyOrder,
    mergeOrder,
    reload,
    version,
    isSeller,
    viewer,
    userId,
    payoutNote: settled && isSeller ? payoutNote : undefined,
    addBankNeeded: settled && isSeller && addBankNeeded,
  };
}

/** The device check (IMEI, packing photos, dispute), reloaded with the order. */
export function useDeviceCheck(orderId: string, refreshKey: string) {
  const [check, setCheck] = useState<DeviceCheckDTO | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!orderId) return;
    let mounted = true;
    ordersApi.deviceCheck(orderId).then((res) => {
      if (mounted) setCheck(res.ok && res.data ? res.data : null);
    });
    return () => {
      mounted = false;
    };
  }, [orderId, refreshKey, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { check, reload };
}

/** The time now, updated every `ms` (for countdowns). */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}
