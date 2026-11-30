"use client";

import React, { useEffect, useState } from "react";
import { Check, Lock, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { authApi, type AuthUserDTO } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";
import { EmailChangePanel } from "@/components/settings/EmailChangePanel";

/**
 * ProfileDetailsForm (Settings & Profile)
 *
 * Loads and saves the profile through the backend. Name rules:
 * - Not verified (or rejected): editable, so sign-up typos can be fixed.
 * - In manual review: locked while a compliance officer checks it.
 * - Verified: the official name from the ID record (via Smile ID), locked.
 *   Changing it needs re-verification, which support can request.
 * Email is the sign-in identity, so it isn't editable here.
 */

export interface ProfileDetailsFormProps {
  className?: string;
}

const inputClass =
  "w-full h-11 px-3 border border-ink/15 bg-surface text-xs font-secondary text-ink focus:border-ink focus:ring-1 focus:ring-ink outline-none rounded-ui";
const lockedClass =
  "w-full h-11 px-3 border border-ink-faint bg-paper text-xs font-secondary text-ink/70 cursor-not-allowed outline-none rounded-ui";

type NameLock = "editable" | "in_review" | "verified";

function nameLockFor(profile: AuthUserDTO): NameLock {
  const status = (profile.kycStatus || "").toLowerCase();
  if (status === "approved") return "verified";
  if (status === "manual_review_required") return "in_review";
  return "editable";
}

export function ProfileDetailsForm({ className }: ProfileDetailsFormProps) {
  const { refreshUser } = useAuth();
  const [profile, setProfile] = useState<AuthUserDTO | null>(null);
  const [name, setName] = useState("");
  const [storeName, setStoreName] = useState("");
  const [phone, setPhone] = useState("");
  const [location, setLocation] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [changingEmail, setChangingEmail] = useState(false);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);

  const applyProfile = (p: AuthUserDTO) => {
    setProfile(p);
    setName(p.name ?? p.full_name ?? "");
    setStoreName(p.storeName ?? "");
    setPhone(p.phone ?? "");
    setLocation(p.location ?? "");
  };

  useEffect(() => {
    let cancelled = false;
    void authApi.getMe().then((res) => {
      if (cancelled) return;
      if (res.ok && res.data) applyProfile(res.data);
      else setLoadError("Couldn't load your profile. Refresh to try again.");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const lock = profile ? nameLockFor(profile) : "editable";
  const verifiedName = profile?.legalName;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaveError(null);
    if (lock === "editable" && !name.trim()) {
      setSaveError("Enter your full name.");
      return;
    }
    setIsSaving(true);
    const res = await authApi.updateProfile({
      // Only send the name when it may change; the backend enforces this too.
      ...(lock === "editable" ? { name: name.trim() } : {}),
      storeName: storeName.trim(),
      phone: phone.trim(),
      location: location.trim(),
    });
    setIsSaving(false);
    if (!res.ok || !res.data) {
      setSaveError(res.error || "Couldn't save your profile. Please try again.");
      return;
    }
    applyProfile(res.data);
    void refreshUser();
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const nameHelp =
    lock === "verified"
      ? verifiedName
        ? "From your verified ID record (via Smile ID). Locked."
        : "Locked after identity verification."
      : lock === "in_review"
        ? "Locked while your verification is being reviewed."
        : "Use your name exactly as on your NIN or BVN. It's checked when you verify your identity.";

  return (
    <form
      onSubmit={handleSubmit}
      className={cn("border border-ink-faint bg-surface p-6 space-y-6 rounded-card", className)}
    >
      <div className="pb-4 border-b border-ink-faint">
        <h3 className="font-primary text-base font-bold text-ink tracking-[-0.03em]">
          Profile & Store Identity
        </h3>
        <p className="font-secondary text-xs text-ink/65 mt-1">
          {lock === "verified"
            ? "Your legal name comes from your verified ID and can't be edited."
            : "Your legal name is confirmed against your ID when you verify your identity."}
        </p>
      </div>

      {loadError && (
        <p role="alert" className="text-sm text-state-error-strong">
          {loadError}
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Legal name */}
        <div>
          <label htmlFor="profile-legal-name" className="label block mb-1.5">
            Legal Name {lock !== "editable" && <Lock className="inline h-3 w-3 ml-0.5 -mt-0.5" aria-hidden="true" />}
          </label>
          {lock === "editable" ? (
            <input
              id="profile-legal-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              disabled={!profile}
              className={inputClass}
            />
          ) : (
            <input id="profile-legal-name" type="text" value={verifiedName || name} readOnly className={lockedClass} />
          )}
          <p className="font-secondary text-meta text-ink/60 mt-1">
            {nameHelp}
            {lock === "verified" &&
              " Name changed? Message support with the chat button and we'll set up re-verification."}
          </p>
        </div>

        {/* Store name */}
        <div>
          <label htmlFor="profile-store-name" className="label block mb-1.5">
            Marketplace Merchant Name
          </label>
          <input
            id="profile-store-name"
            type="text"
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            maxLength={60}
            placeholder="e.g. Seun's Gadgets"
            disabled={!profile}
            className={inputClass}
          />
          <p className="font-secondary text-meta text-ink/60 mt-1">
            Shown publicly on your gadget listings. Optional.
          </p>
        </div>

        {/* Email (sign-in identity) */}
        <div>
          <label htmlFor="profile-email" className="label block mb-1.5">
            Sign-in Email <Lock className="inline h-3 w-3 ml-0.5 -mt-0.5" aria-hidden="true" />
          </label>
          <div className="flex gap-2">
            <input id="profile-email" type="email" value={profile?.email ?? ""} readOnly className={lockedClass} />
            {!changingEmail && (
              <button
                type="button"
                disabled={!profile}
                onClick={() => {
                  setEmailNotice(null);
                  setChangingEmail(true);
                }}
                className="shrink-0 h-11 px-4 rounded-ui border border-ink/15 hover:border-ink text-xs font-semibold text-ink"
              >
                Change
              </button>
            )}
          </div>
          <p className="font-secondary text-meta text-ink/60 mt-1">
            {emailNotice ?? "Used to sign in and for notifications."}
          </p>
          {changingEmail && profile && (
            <EmailChangePanel
              currentEmail={profile.email}
              onCancel={() => setChangingEmail(false)}
              onChanged={(updated) => {
                applyProfile(updated);
                setChangingEmail(false);
                setEmailNotice(`Your sign-in email is now ${updated.email}.`);
                void refreshUser();
              }}
            />
          )}
        </div>

        {/* Phone */}
        <div>
          <label htmlFor="profile-phone" className="label block mb-1.5">
            Phone Number
          </label>
          <input
            id="profile-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            autoComplete="tel"
            placeholder="+234 803 000 0000"
            disabled={!profile}
            className={inputClass}
          />
        </div>

        {/* Location */}
        <div className="sm:col-span-2">
          <label htmlFor="profile-location" className="label block mb-1.5">
            Pickup & Dispatch City
          </label>
          <input
            id="profile-location"
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Lagos — Ikeja"
            disabled={!profile}
            className={inputClass}
          />
        </div>
      </div>

      {saveError && (
        <p role="alert" className="text-sm text-state-error-strong">
          {saveError}
        </p>
      )}

      <div className="pt-2 flex justify-end">
        <Button
          type="submit"
          variant="default"
          size="sm"
          disabled={!profile || isSaving}
          className="h-10 px-5 rounded-full text-xs font-semibold gap-1.5"
        >
          {saved ? (
            <>
              <Check className="h-4 w-4 text-trust" />
              <span>Saved</span>
            </>
          ) : (
            <>
              <Save className="h-4 w-4" />
              <span>{isSaving ? "Saving..." : "Update Profile"}</span>
            </>
          )}
        </Button>
      </div>
    </form>
  );
}

export default ProfileDetailsForm;
