"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Calculator, CheckCircle2, Clock, Copy, Lock, ShieldCheck, Truck } from "lucide-react";
import { escrowFeeRate, estimateEscrow } from "@/lib/escrowFees";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * EscrowFeeCalculator: what the buyer pays and the seller gets for a price,
 * using the server's fee rules (lib/escrowFees.ts). The buyer pays the
 * escrow fee and Paystack's payment fee; sellers pay nothing.
 */

export interface EscrowFeeCalculatorProps {
  initialAmount?: number;
  className?: string;
  /** Called by the main button; without it the button opens the marketplace. */
  onProceedToTrade?: (details: {
    amount: number;
    escrowFee: number;
    sellerPayout: number;
    buyerDeposit: number;
  }) => void;
}

export function EscrowFeeCalculator({
  initialAmount = 450000,
  className,
  onProceedToTrade,
}: EscrowFeeCalculatorProps) {
  const [rawAmount, setRawAmount] = useState<string>(String(initialAmount));
  const [rawDelivery, setRawDelivery] = useState<string>("0");
  const [copied, setCopied] = useState<boolean>(false);

  const amount = useMemo(() => Number(rawAmount.replace(/[^0-9]/g, "")) || 0, [rawAmount]);
  const deliveryFee = useMemo(() => Math.min(Number(rawDelivery.replace(/[^0-9]/g, "")) || 0, 100000), [rawDelivery]);
  const estimate = useMemo(() => estimateEscrow(amount, deliveryFee), [amount, deliveryFee]);
  const ratePercent = Math.round(escrowFeeRate(amount || 1) * 1000) / 10;
  const tierName =
    amount <= 150000 ? "Up to ₦150,000: 5%" : amount <= 750000 ? "₦150,001 to ₦750,000: 2.5%" : "Above ₦750,000: 1.5%";

  const formatNaira = (val: number) =>
    new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(val);

  const setPreset = (val: number) => setRawAmount(String(val));

  const handleCopySummary = () => {
    const summary = `Scrowpoint escrow estimate:
Gadget price: ${formatNaira(amount)}
Escrow fee (${ratePercent}%): ${formatNaira(estimate.escrowFee)}
Delivery fee: ${deliveryFee ? formatNaira(deliveryFee) : "None"}
Payment processing (Paystack): ${formatNaira(estimate.paymentFee)}
Buyer pays: ${formatNaira(estimate.buyerTotal)}
Seller receives: ${formatNaira(estimate.sellerReceives)}
The buyer has 48 hours to check the gadget before the payment is released.`;

    navigator.clipboard.writeText(summary);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const proceed = () =>
    onProceedToTrade?.({
      amount,
      escrowFee: estimate.escrowFee,
      sellerPayout: estimate.sellerReceives,
      buyerDeposit: estimate.buyerTotal,
    });

  return (
    <div className={cn("grid grid-cols-1 lg:grid-cols-12 gap-8 items-start", className)}>
      {/* =====================================================================
          LEFT: INPUTS & CUSTOMIZATION (7 Cols)
          ===================================================================== */}
      <div className="lg:col-span-7 space-y-6">
        <Card className="border-ink-faint bg-surface">
          <CardHeader className="pb-4 border-b border-ink-faint">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center bg-ink text-white">
                  <Calculator className="h-4 w-4" />
                </div>
                <div>
                  <CardTitle className="font-primary text-base font-bold tracking-[-0.03em] text-ink">
                    Escrow Fee Calculator
                  </CardTitle>
                  <p className="font-secondary text-xs text-ink/65">
                    An estimate: checkout shows the exact amount before you pay.
                  </p>
                </div>
              </div>
              <Badge variant="trust" className="text-caption font-mono">
                Sellers pay 0%
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="pt-6 space-y-6">
            {/* 1. Gadget Selling Price Input */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label
                  htmlFor="gadget-price-input"
                  className="label text-ink! opacity-80!"
                >
                  Agreed Gadget Price (NGN)
                </label>
                <span className="font-mono text-xs text-trust-strong font-semibold">
                  {tierName}
                </span>
              </div>

              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono font-bold text-sm text-ink/55">
                  ₦
                </span>
                <input
                  id="gadget-price-input"
                  type="text"
                  value={rawAmount ? Number(rawAmount).toLocaleString() : ""}
                  onChange={(e) => {
                    const onlyNums = e.target.value.replace(/[^0-9]/g, "");
                    setRawAmount(onlyNums);
                  }}
                  placeholder="e.g. 450,000"
                  className="h-12 w-full border border-ink/15 bg-surface pl-8 pr-4 font-mono text-lg font-bold text-ink focus:border-ink focus:ring-1 focus:ring-ink outline-none transition-colors rounded-ui"
                />
              </div>

              {/* Preset Buttons */}
              <div className="flex flex-wrap items-center gap-2 mt-3">
                <span className="text-meta font-secondary text-ink/60 mr-1">Presets:</span>
                {[85000, 250000, 450000, 850000, 1400000].map((presetVal) => (
                  <button
                    key={presetVal}
                    type="button"
                    onClick={() => setPreset(presetVal)}
                    className={cn(
                      "px-3 py-1 rounded-full border text-meta font-mono transition-all duration-200 ease-out",
                      amount === presetVal
                        ? "bg-ink text-white border-ink font-semibold"
                        : "bg-paper border-ink-faint text-ink hover:border-ink/40"
                    )}
                  >
                    ₦{(presetVal / 1000).toLocaleString()}k
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Delivery fee, when the seller charges one at checkout */}
            <div className="border border-ink-faint bg-paper p-4 space-y-3 rounded-card">
              <div className="flex items-start gap-3">
                <div className="flex h-8 w-8 items-center justify-center bg-surface border border-ink-faint text-ink mt-0.5 shrink-0 rounded-ui">
                  <Truck className="h-4 w-4" />
                </div>
                <div>
                  <label htmlFor="delivery-fee-input" className="font-primary text-xs font-bold tracking-[-0.02em] text-ink">
                    Delivery fee at checkout (optional)
                  </label>
                  <div className="font-secondary text-meta text-ink/65 leading-relaxed">
                    Sellers can charge delivery with the order. It&apos;s held in escrow with the item and paid to
                    the seller with it. Leave ₦0 if delivery is paid on collection or you&apos;re meeting in person.
                  </div>
                </div>
              </div>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono font-bold text-sm text-ink/55">₦</span>
                <input
                  id="delivery-fee-input"
                  type="text"
                  inputMode="numeric"
                  value={rawDelivery ? Number(rawDelivery).toLocaleString() : ""}
                  onChange={(e) => setRawDelivery(e.target.value.replace(/[^0-9]/g, ""))}
                  placeholder="0"
                  className="h-11 w-full border border-ink/15 bg-surface pl-8 pr-4 font-mono text-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink outline-none transition-colors rounded-ui"
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* =====================================================================
          RIGHT: LIVE LEDGER BREAKDOWN & SETTLEMENT RECEIPT (5 Cols)
          ===================================================================== */}
      <div className="lg:col-span-5 space-y-4">
        <div className="border border-ink-faint bg-surface p-6 space-y-5 rounded-card">
          {/* Header */}
          <div className="flex items-center justify-between pb-4 border-b border-ink-faint">
            <div>
              <span className="label">Estimate</span>
              <h3 className="font-primary text-base font-bold tracking-[-0.03em] text-ink mt-0.5">
                What each side pays and gets
              </h3>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-trust-strong bg-trust/15 px-2.5 py-1 border border-trust/30">
              <ShieldCheck className="h-3.5 w-3.5 text-trust" />
              <span>{ratePercent.toFixed(1)}% fee</span>
            </div>
          </div>

          {/* Breakdown Rows */}
          <div className="space-y-3 font-secondary text-xs">
            <div className="flex items-center justify-between">
              <span className="text-ink/65">Gadget price</span>
              <span className="font-mono font-bold text-ink">{formatNaira(amount)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink/65">
                Escrow fee <span className="font-mono text-caption text-ink">({ratePercent}%, paid by the buyer)</span>
              </span>
              <span className="font-mono font-medium text-ink">+{formatNaira(estimate.escrowFee)}</span>
            </div>
            {deliveryFee > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-ink/65">Delivery fee</span>
                <span className="font-mono font-medium text-ink">+{formatNaira(deliveryFee)}</span>
              </div>
            )}
            <div className="flex items-center justify-between text-meta">
              <span className="text-ink/65">Payment processing (Paystack, max ₦2,000)</span>
              <span className="font-mono text-ink">+{formatNaira(estimate.paymentFee)}</span>
            </div>
          </div>

          {/* Dual Big Result Cards */}
          <div className="pt-4 border-t border-ink-faint space-y-3">
            <div className="border border-ink-faint bg-paper p-3.5 rounded-card">
              <span className="font-secondary text-xs text-ink/65">The buyer pays</span>
              <div className="font-mono text-2xl font-bold text-ink mt-1">{formatNaira(estimate.buyerTotal)}</div>
              <div className="font-secondary text-meta text-trust-strong flex items-center gap-1 mt-1">
                <Lock className="h-3 w-3 text-trust" />
                <span>Held until they&apos;ve had 48 hours to check the gadget</span>
              </div>
            </div>

            <div className="border border-trust/30 bg-trust/10 p-3.5">
              <span className="font-secondary text-xs text-trust-strong">The seller receives</span>
              <div className="font-mono text-2xl font-bold text-trust-strong mt-1">{formatNaira(estimate.sellerReceives)}</div>
              <div className="font-secondary text-meta text-ink/65 flex items-center gap-1 mt-1">
                <Clock className="h-3 w-3 text-ink/60" />
                <span>Sent to their bank through Paystack when the payment is released</span>
              </div>
            </div>
          </div>

          {/* Action CTAs */}
          <div className="space-y-2 pt-2">
            {onProceedToTrade ? (
              <Button variant="default" size="lg" onClick={proceed} className="w-full h-11 text-xs font-semibold gap-2">
                <span>Find a gadget</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Link href="/marketplace" className="block">
                <Button variant="default" size="lg" className="w-full h-11 text-xs font-semibold gap-2">
                  <span>Find a gadget</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            )}

            <button
              type="button"
              onClick={handleCopySummary}
              className="w-full h-9 rounded-full border border-ink/15 bg-surface text-ink hover:bg-paper text-xs font-mono flex items-center justify-center gap-1.5 transition-colors"
            >
              {copied ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-trust" />
                  <span className="text-trust-strong">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-ink/60" />
                  <span>Copy this estimate</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default EscrowFeeCalculator;
