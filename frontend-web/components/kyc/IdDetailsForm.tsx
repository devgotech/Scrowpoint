"use client";

import React, { useMemo, useState } from "react";

/**
 * Our own ID-details step, shown before Smile ID's selfie flow. The values go
 * to the Smile ID widget as `id_info` / `user_details`, so its own (unclear)
 * form is skipped. Format rules mirror Smile ID's account configuration for
 * Biometric KYC in Nigeria.
 */

export interface IdTypeRule {
  label: string;
  pattern: RegExp;
  hint: string;
  maxLength: number;
  numeric: boolean;
  needsDob: boolean;
}

// Smile ID ID types for Nigeria. Only those enabled on our account are shown
// (see SMILE_ID_ID_SELECTION on the verify page).
export const NG_ID_TYPE_RULES: Record<string, IdTypeRule> = {
  NIN_V2: { label: "National Identification Number (NIN)", pattern: /^\d{11}$/, hint: "11 digits", maxLength: 11, numeric: true, needsDob: false },
  // Smile ID's older type: 10 digits plus date of birth. Not a NIN.
  NATIONAL_ID: { label: "National ID (older format)", pattern: /^\d{10}$/, hint: "10 digits", maxLength: 10, numeric: true, needsDob: true },
  NIN_SLIP: { label: "NIN slip", pattern: /^\d{11}$/, hint: "11 digits", maxLength: 11, numeric: true, needsDob: false },
  V_NIN: { label: "Virtual NIN", pattern: /^[A-Za-z0-9]{16}$/, hint: "16 letters and numbers", maxLength: 16, numeric: false, needsDob: false },
  BVN: { label: "Bank Verification Number (BVN)", pattern: /^\d{11}$/, hint: "11 digits", maxLength: 11, numeric: true, needsDob: false },
};

export interface IdDetails {
  idType: string;
  idNumber: string;
  dob?: string; // YYYY-MM-DD
  givenNames?: string;
  lastName?: string;
}

interface Props {
  idTypes: string[];
  /** False when the token already carries the names (sandbox test identity). */
  askNames: boolean;
  defaultGivenNames?: string;
  defaultLastName?: string;
  /** Sandbox: suggested test number for the chosen ID type. */
  sandboxHint?: (idType: string) => string | undefined;
  submitting?: boolean;
  onSubmit: (details: IdDetails) => void;
  onCancel: () => void;
}

const inputClass =
  "w-full h-11 px-3 border border-ink/15 bg-surface rounded-ui text-sm text-ink focus:outline-none focus:border-ink aria-[invalid=true]:border-state-error";

function maxDob(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 16);
  return d.toISOString().slice(0, 10);
}

export function IdDetailsForm({
  idTypes,
  askNames,
  defaultGivenNames = "",
  defaultLastName = "",
  sandboxHint,
  submitting,
  onSubmit,
  onCancel,
}: Props) {
  const [idType, setIdType] = useState(idTypes[0] ?? "");
  const [idNumber, setIdNumber] = useState("");
  const [dob, setDob] = useState("");
  const [givenNames, setGivenNames] = useState(defaultGivenNames);
  const [lastName, setLastName] = useState(defaultLastName);
  // Show a field's error only after the user has left it (or tried to submit).
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  const rule = NG_ID_TYPE_RULES[idType];
  const latestDob = useMemo(() => maxDob(), []);

  const errors: Record<string, string> = {};
  if (!rule) errors.idType = "Choose an ID type.";
  else if (!rule.pattern.test(idNumber.trim())) errors.idNumber = `Enter your ${rule.label} — ${rule.hint}.`;
  if (rule?.needsDob) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) errors.dob = "Choose your date of birth.";
    else if (dob > latestDob) errors.dob = "You must be at least 16.";
  }
  if (askNames) {
    if (!givenNames.trim()) errors.givenNames = "Enter your first name(s) as on your ID.";
    if (!lastName.trim()) errors.lastName = "Enter your last name as on your ID.";
  }
  const show = (field: string) => (touched[field] ? errors[field] : undefined);
  const blur = (field: string) => () => setTouched((t) => ({ ...t, [field]: true }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (Object.keys(errors).length > 0) {
      setTouched({ idType: true, idNumber: true, dob: true, givenNames: true, lastName: true });
      return;
    }
    onSubmit({
      idType,
      idNumber: idNumber.trim(),
      dob: rule?.needsDob ? dob : undefined,
      givenNames: askNames ? givenNames.trim() : undefined,
      lastName: askNames ? lastName.trim() : undefined,
    });
  };

  const hint = sandboxHint?.(idType);

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4 text-left">
      <div>
        <h2 className="font-primary text-base font-bold text-ink">Your ID details</h2>
        <p className="font-secondary text-xs text-ink/65">
          Enter them exactly as on your ID. Next, you&apos;ll take a short selfie.
        </p>
      </div>

      {idTypes.length > 1 && (
        <label className="block space-y-1">
          <span className="text-xs font-bold text-ink">ID type</span>
          <select
            className={inputClass}
            value={idType}
            onChange={(e) => {
              setIdType(e.target.value);
              setIdNumber("");
            }}
          >
            {idTypes.map((t) => (
              <option key={t} value={t}>
                {NG_ID_TYPE_RULES[t]?.label ?? t}
              </option>
            ))}
          </select>
        </label>
      )}

      {rule && (
        <label className="block space-y-1">
          <span className="text-xs font-bold text-ink">
            {rule.label} <span className="font-normal text-ink/55">({rule.hint})</span>
          </span>
          <input
            className={inputClass}
            value={idNumber}
            onChange={(e) =>
              setIdNumber(rule.numeric ? e.target.value.replace(/\D/g, "") : e.target.value.replace(/[^A-Za-z0-9]/g, ""))
            }
            onBlur={blur("idNumber")}
            inputMode={rule.numeric ? "numeric" : "text"}
            autoComplete="off"
            maxLength={rule.maxLength}
            aria-invalid={Boolean(show("idNumber"))}
            placeholder={rule.numeric ? "0".repeat(rule.maxLength) : ""}
          />
          {show("idNumber") && <span className="block text-xs text-state-error-strong">{show("idNumber")}</span>}
          {hint && <span className="block text-xs text-ink/55">Sandbox test number: {hint}</span>}
        </label>
      )}

      {rule?.needsDob && (
        <label className="block space-y-1">
          <span className="text-xs font-bold text-ink">Date of birth</span>
          <input
            type="date"
            className={inputClass}
            value={dob}
            max={latestDob}
            min="1900-01-01"
            onChange={(e) => setDob(e.target.value)}
            onBlur={blur("dob")}
            aria-invalid={Boolean(show("dob"))}
          />
          {show("dob") && <span className="block text-xs text-state-error-strong">{show("dob")}</span>}
        </label>
      )}

      {askNames && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-bold text-ink">First name(s)</span>
            <input
              className={inputClass}
              value={givenNames}
              onChange={(e) => setGivenNames(e.target.value)}
              onBlur={blur("givenNames")}
              autoComplete="given-name"
              aria-invalid={Boolean(show("givenNames"))}
            />
            {show("givenNames") && <span className="block text-xs text-state-error-strong">{show("givenNames")}</span>}
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-ink">Last name</span>
            <input
              className={inputClass}
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              onBlur={blur("lastName")}
              autoComplete="family-name"
              aria-invalid={Boolean(show("lastName"))}
            />
            {show("lastName") && <span className="block text-xs text-state-error-strong">{show("lastName")}</span>}
          </label>
        </div>
      )}

      <div className="flex gap-3 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 h-11 rounded-full border border-ink/15 text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink"
        >
          Back
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="flex-1 h-11 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-50 text-xs font-mono uppercase tracking-wider font-bold text-white"
        >
          {submitting ? "Opening..." : "Continue to selfie"}
        </button>
      </div>
    </form>
  );
}
