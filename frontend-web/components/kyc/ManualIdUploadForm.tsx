"use client";

import React, { useState } from "react";
import { Camera, FileImage, Upload } from "lucide-react";
import { kycApi } from "@/lib/api";
import { uploadToPresignedUrl } from "@/lib/s3";
import { Button } from "@/components/ui/button";
import { VERIFY_COPY } from "@/components/kyc/verifyContent";

const COPY = VERIFY_COPY.manual;

/**
 * The fallback when Smile ID can't be used: the person uploads a photo of
 * their ID and a selfie, and a member of our team checks them (within 48
 * hours). The photos go to private storage; staff see them through 5-minute
 * links.
 */

// Must match services.ManualIDTypes in the backend.
export const MANUAL_ID_TYPES: Record<string, string> = {
  NIN_SLIP: "NIN slip or card",
  DRIVERS_LICENSE: "Driver's licence",
  PASSPORT: "International passport",
  VOTER_ID: "Voter's card",
};

const ACCEPTED = "image/jpeg,image/png,image/webp,image/heic,image/heif";
const MAX_BYTES = 12 * 1024 * 1024;

const inputClass =
  "w-full h-11 px-3 border border-ink/15 bg-surface rounded-ui text-sm text-ink focus:outline-none focus:border-ink";

interface Props {
  onSubmitted: () => void;
  onCancel: () => void;
}

export function ManualIdUploadForm({ onSubmitted, onCancel }: Props) {
  const [idType, setIdType] = useState("NIN_SLIP");
  const [idNumber, setIdNumber] = useState("");
  const [document, setDocument] = useState<File | null>(null);
  const [selfie, setSelfie] = useState<File | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = (set: (f: File | null) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setError(null);
    if (file && file.size > MAX_BYTES) {
      setError(COPY.tooLarge);
      e.target.value = "";
      set(null);
      return;
    }
    set(file);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const number = idNumber.replace(/\s+/g, "");
    if (number.length < 6) {
      setError(COPY.needNumber);
      return;
    }
    if (!document || !selfie) {
      setError(COPY.needPhotos);
      return;
    }
    try {
      setProgress(COPY.uploadingId);
      const doc = await uploadToPresignedUrl(document, "kyc-manual", { purpose: "identity_document" });
      setProgress(COPY.uploadingSelfie);
      const face = await uploadToPresignedUrl(selfie, "kyc-manual", { purpose: "identity_document" });
      setProgress(COPY.sending);
      const res = await kycApi.submitManual({
        idType,
        idNumber: number,
        documentKey: doc.s3Key,
        selfieKey: face.s3Key,
      });
      if (!res.ok) throw new Error("manual");
      onSubmitted();
    } catch {
      // The upload's or the API's own wording is never shown.
      setError(COPY.failed);
    } finally {
      setProgress(null);
    }
  };

  const busy = progress !== null;

  return (
    <form onSubmit={submit} className="space-y-4 text-left">
      <div className="flex flex-col gap-1">
        <h2 className="font-primary text-base font-semibold text-ink">{COPY.title}</h2>
        <p className="text-sm text-ink-medium leading-relaxed">{COPY.lead}</p>
      </div>

      <label className="block space-y-1">
        <span className="text-sm font-semibold text-ink">{COPY.idType}</span>
        <select className={inputClass} value={idType} onChange={(e) => setIdType(e.target.value)} disabled={busy}>
          {Object.entries(MANUAL_ID_TYPES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-semibold text-ink">{COPY.idNumber}</span>
        <input
          className={inputClass}
          value={idNumber}
          onChange={(e) => setIdNumber(e.target.value.toUpperCase())}
          maxLength={24}
          autoComplete="off"
          disabled={busy}
          placeholder={COPY.idNumberPlaceholder}
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <FilePick
          label={COPY.idPhoto}
          hint={COPY.idPhotoHint}
          icon={<FileImage className="h-4 w-4" />}
          file={document}
          onChange={pick(setDocument)}
          disabled={busy}
        />
        <FilePick
          label={COPY.selfie}
          hint={COPY.selfieHint}
          icon={<Camera className="h-4 w-4" />}
          file={selfie}
          onChange={pick(setSelfie)}
          capture="user"
          disabled={busy}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-state-error-strong">
          {error}
        </p>
      )}

      <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          {COPY.back}
        </Button>
        <Button type="submit" loading={busy} leadingIcon={<Upload aria-hidden="true" />}>
          {progress ?? COPY.submit}
        </Button>
      </div>
    </form>
  );
}

function FilePick({
  label,
  hint,
  icon,
  file,
  onChange,
  capture,
  disabled,
}: {
  label: string;
  hint: string;
  icon: React.ReactNode;
  file: File | null;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  capture?: "user" | "environment";
  disabled?: boolean;
}) {
  return (
    <label className="block min-h-11 space-y-1 border border-dashed border-ink/25 rounded-card p-3 cursor-pointer hover:border-ink has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink">
      <span className="flex items-center gap-2 text-sm font-semibold text-ink">
        {icon}
        {label}
      </span>
      <span className="block text-sm text-ink-medium">{file ? file.name : hint}</span>
      <input
        type="file"
        accept={ACCEPTED}
        capture={capture}
        onChange={onChange}
        disabled={disabled}
        className="sr-only"
      />
    </label>
  );
}
