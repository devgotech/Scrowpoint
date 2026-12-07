"use client";

import React, { useState } from "react";
import { Camera, FileImage, Upload } from "lucide-react";
import { kycApi } from "@/lib/api";
import { uploadToPresignedUrl } from "@/lib/s3";

/**
 * The fallback when Smile ID can't be used: the person uploads a photo of
 * their ID and a selfie, and a member of our team checks them (24 to 48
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
      setError("That photo is larger than 12 MB. Take it again at a lower resolution.");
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
      setError("Enter the number printed on your ID.");
      return;
    }
    if (!document || !selfie) {
      setError("Add a photo of your ID and a selfie.");
      return;
    }
    try {
      setProgress("Uploading your ID photo...");
      const doc = await uploadToPresignedUrl(document, "kyc-manual", { purpose: "identity_document" });
      setProgress("Uploading your selfie...");
      const face = await uploadToPresignedUrl(selfie, "kyc-manual", { purpose: "identity_document" });
      setProgress("Sending for review...");
      const res = await kycApi.submitManual({
        idType,
        idNumber: number,
        documentKey: doc.s3Key,
        selfieKey: face.s3Key,
      });
      if (!res.ok) throw new Error(res.error || "We couldn't send your documents. Please try again.");
      onSubmitted();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message.replace(/^Presign Request Failed: /, "")
          : "We couldn't upload your documents. Please try again."
      );
    } finally {
      setProgress(null);
    }
  };

  const busy = progress !== null;

  return (
    <form onSubmit={submit} className="space-y-4 text-left">
      <div className="space-y-1">
        <h2 className="font-primary text-base font-bold text-ink">Upload your ID for a manual check</h2>
        <p className="text-sm text-ink/70 leading-relaxed">
          A member of our team will compare your ID with your selfie, usually within 24 to 48
          hours. We&apos;ll email you the result.
        </p>
      </div>

      <label className="block space-y-1">
        <span className="text-xs font-bold text-ink">Type of ID</span>
        <select className={inputClass} value={idType} onChange={(e) => setIdType(e.target.value)} disabled={busy}>
          {Object.entries(MANUAL_ID_TYPES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>

      <label className="block space-y-1">
        <span className="text-xs font-bold text-ink">ID number</span>
        <input
          className={inputClass}
          value={idNumber}
          onChange={(e) => setIdNumber(e.target.value.toUpperCase())}
          maxLength={24}
          autoComplete="off"
          disabled={busy}
          placeholder="As printed on the ID"
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <FilePick
          label="Photo of your ID"
          hint="Whole ID in the frame, no glare"
          icon={<FileImage className="h-4 w-4" />}
          file={document}
          onChange={pick(setDocument)}
          disabled={busy}
        />
        <FilePick
          label="Selfie"
          hint="Your face clearly, no hat or glasses"
          icon={<Camera className="h-4 w-4" />}
          file={selfie}
          onChange={pick(setSelfie)}
          capture="user"
          disabled={busy}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="h-11 px-5 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors rounded-full"
        >
          Back
        </button>
        <button
          type="submit"
          disabled={busy}
          className="btn-primary h-11 px-6 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-50 text-xs font-mono uppercase tracking-wider font-bold text-white transition-colors inline-flex items-center justify-center gap-2"
        >
          <Upload className="h-4 w-4" />
          <span>{progress ?? "Send for review"}</span>
        </button>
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
    <label className="block space-y-1 border border-dashed border-ink/25 rounded-card p-3 cursor-pointer hover:border-ink">
      <span className="flex items-center gap-2 text-xs font-bold text-ink">
        {icon}
        {label}
      </span>
      <span className="block text-xs text-ink/60">{file ? file.name : hint}</span>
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
