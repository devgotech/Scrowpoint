"use client";

import React, { useEffect, useState } from "react";
import { Check, Lock, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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

  const locked = "bg-surface-muted text-ink-medium cursor-not-allowed";

  return (
    <form
      onSubmit={handleSubmit}
      aria-labelledby="profile-details-title"
      className={cn("space-y-5 rounded-card border border-ink-faint bg-surface p-5 sm:p-6", className)}
    >
      <div>
        <h3 id="profile-details-title" className="font-primary text-lg font-semibold tracking-[-0.02em]">
          Your details
        </h3>
        <p className="mt-1 text-sm text-ink-medium">
          {lock === "verified"
            ? "Your legal name comes from your verified ID and can't be edited."
            : "Your legal name is checked against your ID when you verify your identity."}
        </p>
      </div>

      {loadError && (
        <p role="alert" className="text-sm text-state-error-strong">
          {loadError}
        </p>
      )}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field
          id="profile-legal-name"
          label={
            <>
              Legal name {lock !== "editable" && <Lock className="ml-0.5 inline size-3.5 -translate-y-px" aria-label="Locked" />}
            </>
          }
          hint={`${nameHelp}${lock === "verified" ? " Name changed? Message support with the chat button and we'll set up re-verification." : ""}`}
        >
          {lock === "editable" ? (
            <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" disabled={!profile} />
          ) : (
            <Input value={verifiedName || name} readOnly className={locked} />
          )}
        </Field>

        <Field id="profile-store-name" label="Store name" optional hint="Shown on your listings instead of your name.">
          <Input
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            maxLength={60}
            placeholder="e.g. Seun's Gadgets"
            autoComplete="organization"
            disabled={!profile}
          />
        </Field>

        <div className="space-y-3">
          <Field
            id="profile-email"
            label={
              <>
                Sign-in email <Lock className="ml-0.5 inline size-3.5 -translate-y-px" aria-label="Locked" />
              </>
            }
            hint={emailNotice ?? "Used to sign in and for notifications."}
          >
            <div className="flex gap-2">
              <Input type="email" value={profile?.email ?? ""} readOnly className={locked} />
              {!changingEmail && (
                <Button
                  type="button"
                  variant="secondary"
                  className="h-12 shrink-0"
                  disabled={!profile}
                  onClick={() => {
                    setEmailNotice(null);
                    setChangingEmail(true);
                  }}
                >
                  Change
                </Button>
              )}
            </div>
          </Field>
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

        <Field id="profile-phone" label="Phone number">
          <Input
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            autoComplete="tel"
            placeholder="+234 803 000 0000"
            disabled={!profile}
          />
        </Field>

        <Field id="profile-location" label="Your city" hint="Where you send gadgets from or collect them." className="sm:col-span-2">
          <Input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Ikeja, Lagos"
            autoComplete="address-level2"
            disabled={!profile}
          />
        </Field>
      </div>

      {saveError && (
        <p role="alert" className="text-sm text-state-error-strong">
          {saveError}
        </p>
      )}

      <div className="flex items-center justify-end gap-3">
        {saved && (
          <p role="status" className="flex items-center gap-1.5 text-sm text-trust-strong">
            <Check className="size-4" aria-hidden="true" />
            Saved
          </p>
        )}
        <Button type="submit" disabled={!profile} loading={isSaving} leadingIcon={<Save aria-hidden="true" />}>
          {isSaving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

export default ProfileDetailsForm;
