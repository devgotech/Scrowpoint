"use client";

import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { ListingConditionFields, ListingOriginField } from "@/components/seller/ListingDetailsFields";
import { conditionNote } from "@/components/listing/ListingDetails";
import { LISTING_CONDITIONS } from "@/lib/listingCategories";
import type { PostGadgetForm } from "./usePostGadget";

/** Step 2: where it's from, its condition, faults and the account lock. Nothing is pre-chosen. */
export function ConditionStep({ form }: { form: PostGadgetForm }) {
  const { category, brand, details, changeDetails, shownErrors, condition, setCondition, battery, setBattery, description, setDescription } =
    form;

  return (
    <>
      <ListingOriginField details={details} onChange={changeDetails} errors={shownErrors} idPrefix="sell" />

      <ChoiceGroup legend="Condition" error={shownErrors.condition}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {LISTING_CONDITIONS.map((item, idx) => (
            <Choice
              key={item.id}
              id={idx === 0 ? "sell-condition-mint" : undefined}
              name="sell-condition"
              value={item.id}
              checked={condition === item.id}
              onChange={() => setCondition(item.id)}
              title={item.title}
              description={conditionNote(item.description, details.faults)}
            />
          ))}
        </div>
      </ChoiceGroup>

      <ListingConditionFields
        category={category}
        brand={brand}
        details={details}
        onChange={changeDetails}
        errors={shownErrors}
        idPrefix="sell"
        battery={battery}
        onBatteryChange={setBattery}
      />

      <Field
        label="Notes for the buyer"
        hint="Anything else a buyer should know."
        error={shownErrors.notes}
        optional={condition !== "salvage"}
        id="sell-notes"
      >
        <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
    </>
  );
}
