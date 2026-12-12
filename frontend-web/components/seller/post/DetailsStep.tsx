"use client";

import React from "react";
import { AlertCircle, CheckCircle2, Gamepad2, Laptop, Smartphone, Tablet, Watch } from "lucide-react";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { ListingHardwareFields } from "@/components/seller/ListingDetailsFields";
import { CATEGORIES, OTHER_BRAND, type ListingCategory } from "@/lib/listingCategories";
import { cn } from "@/lib/utils";
import type { PostGadgetForm } from "./usePostGadget";

export const CATEGORY_ICONS: Record<ListingCategory, React.ComponentType<{ className?: string }>> = {
  smartphone: Smartphone,
  laptop: Laptop,
  tablet: Tablet,
  wearable: Watch,
  gaming: Gamepad2,
};

/** Step 1: what it is. The questions follow the category. */
export function DetailsStep({ form }: { form: PostGadgetForm }) {
  const {
    category,
    cat,
    changeCategory,
    brandChoice,
    setBrandChoice,
    brandOther,
    setBrandOther,
    brand,
    model,
    setModel,
    storage,
    setStorage,
    storageOptions,
    color,
    setColor,
    imei,
    setImei,
    isVerifyingImei,
    imeiVerificationResult,
    setImeiVerificationResult,
    handleVerifyImei,
    details,
    changeDetails,
    shownErrors,
  } = form;

  return (
    <>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Category</legend>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {CATEGORIES.map((item) => {
            const Icon = CATEGORY_ICONS[item.id];
            const isSelected = category === item.id;
            return (
              <label
                key={item.id}
                className={cn(
                  "flex min-h-20 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-ui border px-2 py-3 text-center text-sm transition-colors motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
                  isSelected ? "border-ink bg-ink text-surface" : "border-ink/25 bg-surface hover:border-ink/60",
                )}
              >
                <input
                  type="radio"
                  name="sell-category"
                  value={item.id}
                  checked={isSelected}
                  onChange={() => changeCategory(item.id)}
                  className="sr-only"
                />
                <Icon className="size-5" aria-hidden="true" />
                <span className="font-medium">{item.label}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <div className="space-y-3">
          <Field
            label="Brand"
            error={shownErrors.brand && brandChoice !== OTHER_BRAND ? shownErrors.brand : undefined}
            id="sell-brand"
            required
          >
            <Select value={brandChoice} onChange={(e) => setBrandChoice(e.target.value)} placeholder="Choose a brand">
              {cat.brands.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
              <option value={OTHER_BRAND}>Another brand</option>
            </Select>
          </Field>
          {brandChoice === OTHER_BRAND && (
            <Field label="Brand name" error={shownErrors.brand} id="sell-brand-other" required>
              <Input value={brandOther} onChange={(e) => setBrandOther(e.target.value)} autoComplete="off" />
            </Field>
          )}
        </div>

        <Field label="Model" hint={cat.modelExample} error={shownErrors.model} id="sell-model" required>
          <Input value={model} onChange={(e) => setModel(e.target.value)} autoComplete="off" />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <Field label="Storage" error={shownErrors.storage} id="sell-storage" required>
          <Select value={storage} onChange={(e) => setStorage(e.target.value)} placeholder="Choose a size">
            {storageOptions.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Colour" hint={cat.colorExample} optional id="sell-color">
          <Input value={color} onChange={(e) => setColor(e.target.value)} autoComplete="off" />
        </Field>
      </div>

      <div className="space-y-3 rounded-card border border-ink/10 bg-paper p-4 sm:p-5">
        <Field
          label={cat.numberLabel}
          hint={cat.numberHint}
          error={shownErrors.number}
          id="sell-number"
          required
          labelAside={
            <InfoTip label={`Why we ask for the ${cat.numberLabel.toLowerCase()}`} title="Why we ask">
              Buyers see only the last 4 characters. The buyer checks the number on the {cat.noun} when it arrives, so
              they know it&apos;s the one in the photos. We also make sure it isn&apos;t on another listing. We
              can&apos;t check whether a device is reported stolen.
            </InfoTip>
          }
        >
          {/* The input keeps its own 48px height: in the stacked (phone) layout it must not flex-shrink. */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start">
            <div className="min-w-0 sm:flex-1">
              <Input
                value={imei}
                onChange={(e) => {
                  setImei(e.target.value);
                  setImeiVerificationResult(null);
                }}
                inputMode={cat.needsImei ? "numeric" : "text"}
                error={imeiVerificationResult?.valid === false}
                aria-describedby={imeiVerificationResult ? "sell-number-check" : undefined}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="font-mono"
              />
            </div>
            <Button
              variant="secondary"
              onClick={() => void handleVerifyImei()}
              disabled={isVerifyingImei || !imei.trim()}
              loading={isVerifyingImei}
              className="h-12"
            >
              {isVerifyingImei ? "Checking" : "Check number"}
            </Button>
          </div>
        </Field>
        <div aria-live="polite">
          {imeiVerificationResult && (
            <p
              id="sell-number-check"
              className={cn(
                "flex items-start gap-1.5 text-sm",
                imeiVerificationResult.valid ? "text-trust-strong" : "text-state-error-strong",
              )}
            >
              {imeiVerificationResult.valid ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              )}
              <span>{imeiVerificationResult.message}</span>
            </p>
          )}
        </div>
      </div>

      <ListingHardwareFields
        category={category}
        brand={brand}
        details={details}
        onChange={changeDetails}
        errors={shownErrors}
        idPrefix="sell"
      />
    </>
  );
}
