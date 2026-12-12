"use client";

import React from "react";
import { AlertCircle } from "lucide-react";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { categoryConfig, type ListingCategory } from "@/lib/listingCategories";
import { MAX_SPEC_TEXT_LENGTH, NOT_SURE, type ListingOrigin, type SpecDef } from "@/lib/listingSpecs";
import {
  BOX_LABELS,
  FAULT_LABELS,
  MONTHS,
  ORIGIN_CHOICES,
  QUESTIONS,
  REPAIR_LABELS,
  boxOptionsFor,
  conditionSpecs,
  detailFieldId,
  faultOptionsFor,
  hardwareSpecs,
  includedSpecs,
  isRequired,
  optionLabel,
  repairOptionsFor,
  specDef,
  toggleChoice,
  toggleItem,
  warrantyYears,
  type DetailErrors,
  type ListingDetailsState,
} from "@/lib/listingDetailsForm";

/**
 * The questions about a listing's details (E6), shared by the sell form and
 * the edit form so they ask the same things. Which questions appear follows
 * the type of gadget (see `lib/listingSpecs.ts`). Nothing is pre-filled here:
 * the parent decides what the answers start as.
 *
 * `idPrefix` makes the control ids unique per page; `errors` is keyed as in
 * `lib/listingDetailsForm.ts`, and `detailFieldId` finds the control to focus.
 */

interface CommonProps {
  category: ListingCategory;
  /** The brand, because some questions are only for Apple. */
  brand: string;
  details: ListingDetailsState;
  onChange: (patch: Partial<ListingDetailsState>) => void;
  errors: DetailErrors;
  idPrefix: string;
}

/** Sets one answer; an empty value removes it. */
function setSpec(props: CommonProps, key: string, value: string) {
  const specs = { ...props.details.specs };
  if (value) specs[key] = value;
  else delete specs[key];
  props.onChange({ specs });
}

function Radios({
  legend,
  name,
  firstId,
  options,
  value,
  onSelect,
  error,
  hint,
  optional,
  columns = "sm:grid-cols-2",
  wrap = false,
}: {
  legend: string;
  name: string;
  firstId: string;
  options: { id: string; title: string; description?: string }[];
  value: string;
  onSelect: (id: string) => void;
  error?: string;
  hint?: string;
  optional?: boolean;
  columns?: string;
  /** Short answers ("Dual SIM") sit side by side at their own width and wrap, instead of squeezing into equal columns. */
  wrap?: boolean;
}) {
  return (
    <ChoiceGroup legend={legend} error={error} hint={hint} optional={optional}>
      <div className={wrap ? "flex flex-wrap gap-2 [&>label]:whitespace-nowrap" : `grid grid-cols-1 gap-2 ${columns}`}>
        {options.map((option, index) => (
          <Choice
            key={option.id}
            id={index === 0 ? firstId : undefined}
            name={name}
            value={option.id}
            checked={value === option.id}
            onChange={() => onSelect(option.id)}
            title={option.title}
            description={option.description}
          />
        ))}
      </div>
    </ChoiceGroup>
  );
}

/** One question from the table, drawn as the right kind of control. */
function SpecQuestion({ def, ...props }: CommonProps & { def: SpecDef }) {
  const { details, errors, idPrefix } = props;
  const q = QUESTIONS[def.key] ?? { label: def.label };
  const hint = q.hintFor?.[props.category] ?? q.hint;
  const required = isRequired(def, props.brand);
  const value = details.specs[def.key] ?? "";
  const error = errors[`spec.${def.key}`];
  const id = detailFieldId(idPrefix, `spec.${def.key}`);

  if (def.kind === "enum") {
    const values = [...def.values, ...(def.notSure && !def.values.includes(NOT_SURE) ? [NOT_SURE] : [])];
    const options = values.map((v) => ({ id: v, title: optionLabel(def.key, v) }));
    // A short list is shown as choices; a long one as a menu.
    if (options.length <= 4) {
      return (
        <Radios
          legend={q.label}
          name={`${idPrefix}-${def.key}`}
          firstId={id}
          options={options}
          value={value}
          onSelect={(v) => setSpec(props, def.key, v)}
          error={error}
          hint={hint}
          optional={!required}
          wrap
        />
      );
    }
    return (
      <Field label={q.label} hint={hint} error={error} optional={!required} required={required} id={id}>
        <Select value={value} onChange={(e) => setSpec(props, def.key, e.target.value)} placeholder="Choose one">
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title}
            </option>
          ))}
        </Select>
      </Field>
    );
  }

  if (def.kind === "number") {
    const isNotSure = value === NOT_SURE;
    return (
      <div className="flex flex-col gap-2">
        <Field label={q.label} hint={hint} error={error} optional={!required} required={required} id={id}>
          <div className="relative max-w-48">
            <Input
              inputMode={def.decimal ? "decimal" : "numeric"}
              autoComplete="off"
              value={isNotSure ? "" : value}
              disabled={isNotSure}
              onChange={(e) => setSpec(props, def.key, e.target.value.trim())}
              className={q.unit ? "pr-16" : undefined}
            />
            {q.unit && (
              <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-ink-medium" aria-hidden="true">
                {q.unit}
              </span>
            )}
          </div>
        </Field>
        {def.notSure && (
          <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2">
            <input
              type="checkbox"
              checked={isNotSure}
              onChange={(e) => setSpec(props, def.key, e.target.checked ? NOT_SURE : "")}
              className="size-4.5 cursor-pointer accent-ink"
            />
            Not sure
          </label>
        )}
      </div>
    );
  }

  return (
    <Field label={q.label} hint={hint} error={error} optional={!required} required={required} id={id}>
      <Input
        value={value}
        maxLength={MAX_SPEC_TEXT_LENGTH}
        placeholder={q.placeholder}
        autoComplete="off"
        onChange={(e) => setSpec(props, def.key, e.target.value)}
      />
    </Field>
  );
}

function SpecGrid({ defs, ...props }: CommonProps & { defs: SpecDef[] }) {
  return (
    <>
      {defs.map((def) => (
        <SpecQuestion key={def.key} def={def} {...props} />
      ))}
    </>
  );
}

/** "Where is it from?" (every gadget). */
export function ListingOriginField({ details, onChange, errors, idPrefix }: Pick<CommonProps, "details" | "onChange" | "errors" | "idPrefix">) {
  return (
    <Radios
      legend="Where is it from?"
      name={`${idPrefix}-origin`}
      firstId={detailFieldId(idPrefix, "origin")}
      options={ORIGIN_CHOICES}
      value={details.origin}
      onSelect={(id) => onChange({ origin: id as ListingOrigin })}
      error={errors.origin}
    />
  );
}

/** What the gadget is: processor, RAM, screen size, edition and so on, by type. */
export function ListingHardwareFields(props: CommonProps) {
  const defs = hardwareSpecs(props.category, props.brand);
  if (defs.length === 0) return null;
  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
      <SpecGrid defs={defs} {...props} />
    </div>
  );
}

function BatteryField(props: CommonProps & { battery: string; onBatteryChange: (value: string) => void }) {
  const { category, details, errors, idPrefix, battery, onBatteryChange } = props;
  const cat = categoryConfig(category);
  const asked = specDef(category, "batteryHealth");
  if (!cat.hasBattery) return null;
  const notShown = details.specs.batteryHealth === NOT_SURE;
  const id = detailFieldId(idPrefix, "battery");
  return (
    <div className="flex flex-col gap-2">
      <Field label="Battery health" hint={cat.batteryHint} error={errors.battery} optional={!asked} required={Boolean(asked)} id={id}>
        <div className="relative max-w-40">
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            value={battery}
            disabled={notShown}
            onChange={(e) => {
              onBatteryChange(e.target.value);
              // A figure and "not shown" can't both be true.
              if (e.target.value && notShown) setSpec(props, "batteryHealth", "");
            }}
            className="pr-10"
          />
          <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-ink-medium" aria-hidden="true">
            %
          </span>
        </div>
      </Field>
      {asked && (
        <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2">
          <input
            type="checkbox"
            checked={notShown}
            onChange={(e) => {
              setSpec(props, "batteryHealth", e.target.checked ? NOT_SURE : "");
              if (e.target.checked) onBatteryChange("");
            }}
            className="size-4.5 cursor-pointer accent-ink"
          />
          Not shown on this {cat.noun}
        </label>
      )}
    </div>
  );
}

function AccountLockField(props: CommonProps) {
  const { category, details, errors, idPrefix } = props;
  const cat = categoryConfig(category);
  const lock = details.specs.accountLock ?? "";
  const options = [
    { id: "signed_out", title: cat.lockYes },
    { id: "locked", title: cat.lockNo },
    ...(specDef(category, "accountLock")?.kind === "enum" &&
    (specDef(category, "accountLock") as Extract<SpecDef, { kind: "enum" }>).values.includes("not_applicable")
      ? [{ id: "not_applicable", title: "Doesn't apply, there's no account on it" }]
      : []),
  ];
  return (
    <ChoiceGroup legend={cat.lockQuestion} error={errors.lock}>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {options.map((option, index) => (
          <Choice
            key={option.id}
            id={index === 0 ? detailFieldId(idPrefix, "lock") : undefined}
            name={`${idPrefix}-lock`}
            value={option.id}
            checked={lock === option.id}
            onChange={() => setSpec(props, "accountLock", option.id)}
            title={option.title}
          />
        ))}
      </div>
      {lock === "locked" && !errors.lock && (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-state-error-strong">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{cat.lockHelp}</span>
        </p>
      )}
    </ChoiceGroup>
  );
}

function Checklist({
  legend,
  hint,
  name,
  firstId,
  options,
  labels,
  selected,
  onToggle,
  error,
  optional,
}: {
  legend: string;
  hint?: string;
  name: string;
  firstId: string;
  options: readonly string[];
  labels: Record<string, string>;
  selected: string[];
  onToggle: (value: string, on: boolean) => void;
  error?: string;
  optional?: boolean;
}) {
  return (
    <ChoiceGroup legend={legend} hint={hint} error={error} optional={optional}>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {options.map((option, index) => (
          <Choice
            key={option}
            id={index === 0 ? firstId : undefined}
            type="checkbox"
            name={name}
            value={option}
            checked={selected.includes(option)}
            onChange={(value, on) => onToggle(value, on)}
            title={labels[option] ?? option}
          />
        ))}
      </div>
    </ChoiceGroup>
  );
}

/**
 * The condition questions after the overall condition: screen, biometrics,
 * battery, network, the account lock, faults, repairs, what's in the box and
 * the warranty.
 */
export function ListingConditionFields(props: CommonProps & { battery: string; onBatteryChange: (value: string) => void }) {
  const { category, brand, details, onChange, errors, idPrefix } = props;
  const conditionDefs = conditionSpecs(category, brand);
  const includedDefs = includedSpecs(category, brand);
  const lockedTo = specDef(category, "networkLockedTo");
  const warrantyId = detailFieldId(idPrefix, "warranty");
  const years = warrantyYears(details.warrantyYear);
  return (
    <>
      {conditionDefs.map((def) => (
        <React.Fragment key={def.key}>
          <SpecQuestion def={def} {...props} />
          {def.key === "network" && lockedTo && details.specs.network === "locked" && <SpecQuestion def={lockedTo} {...props} />}
        </React.Fragment>
      ))}

      <BatteryField {...props} />
      <AccountLockField {...props} />

      <Checklist
        legend="Faults"
        hint='Tick every fault it has, or just "No faults".'
        name={`${idPrefix}-faults`}
        firstId={detailFieldId(idPrefix, "faults")}
        options={faultOptionsFor(category)}
        labels={FAULT_LABELS}
        selected={details.faults}
        onToggle={(value, on) => onChange({ faults: toggleChoice(details.faults, value, on) })}
        error={errors.faults}
      />

      <Checklist
        legend="Repairs"
        hint="Parts that have been replaced or fixed."
        name={`${idPrefix}-repairs`}
        firstId={detailFieldId(idPrefix, "repairs")}
        options={repairOptionsFor(category)}
        labels={REPAIR_LABELS}
        selected={details.repairs}
        onToggle={(value, on) => onChange({ repairs: toggleChoice(details.repairs, value, on) })}
        error={errors.repairs}
      />

      {includedDefs.length > 0 && (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <SpecGrid defs={includedDefs} {...props} />
        </div>
      )}

      <Checklist
        legend="What comes in the box"
        name={`${idPrefix}-box`}
        firstId={detailFieldId(idPrefix, "box")}
        options={boxOptionsFor(category)}
        labels={BOX_LABELS}
        selected={details.inTheBox}
        onToggle={(value, on) => onChange({ inTheBox: toggleItem(details.inTheBox, value, on) })}
        optional
      />

      <ChoiceGroup legend="Warranty left" hint="Leave both empty if there's none." error={errors.warranty} optional>
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <Field label="Warranty ends: month" hideLabel id={warrantyId}>
            <Select
              value={details.warrantyMonth}
              onChange={(e) => onChange({ warrantyMonth: e.target.value })}
              error={Boolean(errors.warranty)}
            >
              <option value="">Month</option>
              {MONTHS.map((name, i) => (
                <option key={name} value={String(i + 1).padStart(2, "0")}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Warranty ends: year" hideLabel id={`${warrantyId}-year`}>
            <Select
              value={details.warrantyYear}
              onChange={(e) => onChange({ warrantyYear: e.target.value })}
              error={Boolean(errors.warranty)}
            >
              <option value="">Year</option>
              {years.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </ChoiceGroup>
    </>
  );
}
