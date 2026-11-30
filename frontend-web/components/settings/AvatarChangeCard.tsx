"use client";

import React, { useRef, useState } from "react";
import { Camera, Check, ChevronDown, RefreshCw, Trash2, Upload, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";

/**
 * Preset avatars: gadget icons in brand colours (public/avatars). No faces,
 * so nobody can pick an avatar that looks like a real, different person.
 */
export const PRESET_AVATARS = [
  { id: "smartphone", label: "Smartphone", url: "/avatars/smartphone.svg" },
  { id: "laptop", label: "Laptop", url: "/avatars/laptop.svg" },
  { id: "headphones", label: "Headphones", url: "/avatars/headphones.svg" },
  { id: "smartwatch", label: "Smartwatch", url: "/avatars/smartwatch.svg" },
  { id: "gamepad", label: "Game controller", url: "/avatars/gamepad.svg" },
  { id: "camera", label: "Camera", url: "/avatars/camera.svg" },
];

export interface AvatarChangeCardProps {
  className?: string;
  onAvatarUpdated?: (newUrl: string | null) => void;
}

export function AvatarChangeCard({
  className,
  onAvatarUpdated,
}: AvatarChangeCardProps) {
  const { user, setUser, isKYCVerified } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Icons are a secondary option: collapsed unless one is already in use.
  const [showIcons, setShowIcons] = useState(() =>
    PRESET_AVATARS.some((p) => p.url === user?.avatarUrl)
  );

  const currentAvatarUrl = user?.avatarUrl || null;
  const displayName = user?.name || "Merchant";

  const triggerSuccessFeedback = (msg: string) => {
    setSuccessMessage(msg);
    setErrorMessage(null);
    setTimeout(() => {
      setSuccessMessage(null);
    }, 3500);
  };

  const updateAvatar = (newUrl: string | null, message: string) => {
    if (user) {
      setUser({
        ...user,
        avatarUrl: newUrl || undefined,
      });
    }
    onAvatarUpdated?.(newUrl);
    triggerSuccessFeedback(message);
  };

  // Handle native file selection (from camera or gallery)
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      setErrorMessage("File exceeds 5MB limit. Please choose a smaller photo.");
      return;
    }

    // Validate image MIME type
    if (!file.type.startsWith("image/")) {
      setErrorMessage("Invalid format. Please select an image (JPG, PNG, WEBP).");
      return;
    }

    setIsUploading(true);
    setErrorMessage(null);

    const reader = new FileReader();
    reader.onload = (uploadEvent) => {
      const dataUrl = uploadEvent.target?.result as string;
      setIsUploading(false);
      updateAvatar(dataUrl, "Avatar updated successfully from your device.");
    };
    reader.onerror = () => {
      setIsUploading(false);
      setErrorMessage("Could not read image file. Please try another.");
    };

    reader.readAsDataURL(file);

    // Reset input value so re-uploading the same file still triggers onChange
    e.target.value = "";
  };

  const handleSelectPreset = (presetUrl: string) => {
    updateAvatar(presetUrl, "Avatar icon selected.");
  };

  const handleRemovePhoto = () => {
    updateAvatar(null, "Avatar photo removed. Reverted to cryptographic initials.");
  };

  return (
    <div
      className={cn(
        "border border-ink-faint bg-surface p-5 sm:p-6 space-y-6 transition-all duration-200 rounded-card",
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-ink-faint">
        <div>
          <h3 className="font-primary text-base font-bold text-ink tracking-[-0.03em] flex items-center gap-2">
            <User className="h-4 w-4 text-ink" />
            <span>Profile Photo & Avatar</span>
          </h3>
          <p className="font-secondary text-xs text-ink/65 mt-0.5">
            Your avatar represents your verified store on gadget listings, escrow rooms, and buyer chats.
          </p>
        </div>

        {isKYCVerified && (
          <span className="self-start sm:self-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-trust/10 text-trust-strong text-xs font-mono font-medium">
            <Check className="h-3 w-3 text-trust" />
            <span>Verified Merchant Photo</span>
          </span>
        )}
      </div>

      {/* Main Avatar Controls: Responsive Layout */}
      <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
        {/* Avatar Display with Camera Button Overlay */}
        <div className="relative group shrink-0">
          <div
            className={cn(
              "relative rounded-full p-1 transition-all duration-200",
              isKYCVerified
                ? "ring-2 ring-trust ring-offset-2 ring-offset-white"
                : "ring-2 ring-ink/15"
            )}
          >
            <UserAvatar
              name={displayName}
              src={currentAvatarUrl}
              size="xl"
              className="h-24 w-24 sm:h-28 sm:w-28 text-xl font-bold rounded-full shadow-xs object-cover"
            />

            {/* Quick Upload Action Button floating on bottom-right of avatar */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Upload new avatar photo"
              title="Upload new avatar"
              disabled={isUploading}
              className="absolute bottom-1 right-1 flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-ink text-white shadow-md hover:bg-accent-orange transition-colors duration-200 ease-out focus:outline-none focus:ring-2 focus:ring-ink focus:ring-offset-2 cursor-pointer"
            >
              {isUploading ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Camera className="h-4 w-4" />
              )}
            </button>
          </div>

          {/* Hidden File Input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={handleFileChange}
            className="hidden"
            id="avatar-file-upload-input"
          />
        </div>

        {/* Text & Primary Actions */}
        <div className="flex-1 text-center sm:text-left space-y-3 w-full">
          <div>
            <h4 className="font-primary text-sm font-bold text-ink">
              {displayName}
            </h4>
            <p className="font-secondary text-xs text-ink/65 leading-relaxed mt-0.5">
              PNG, JPG, or WEBP. Max file size: 5MB. Recommended dimension: 400×400px.
            </p>
          </div>

          {/* Action Buttons: Responsive Grid / Wrap */}
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 pt-1">
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="gap-2 text-xs font-semibold h-9 px-4 rounded-full"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{isUploading ? "Reading Image..." : "Upload New Photo"}</span>
            </Button>

            {currentAvatarUrl && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleRemovePhoto}
                className="gap-1.5 text-xs text-state-error-strong hover:text-state-error-dark hover:bg-state-error/10 border-ink/15 h-9 px-3.5 rounded-full"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove Photo</span>
              </Button>
            )}
          </div>

          {/* Inline Feedback Messages */}
          {successMessage && (
            <div className="flex items-center gap-2 p-2.5 bg-trust/10 border border-trust/20 text-trust-strong text-xs font-secondary animate-in fade-in duration-200">
              <Check className="h-4 w-4 shrink-0 text-trust" />
              <span>{successMessage}</span>
            </div>
          )}

          {errorMessage && (
            <div className="flex items-center gap-2 p-2.5 bg-state-error/10 border border-state-error/20 text-state-error-strong text-xs font-secondary animate-in fade-in duration-200">
              <span>{errorMessage}</span>
            </div>
          )}
        </div>
      </div>

      {/* Alternative: a gadget icon instead of a photo (collapsed by default) */}
      <div className="pt-4 border-t border-ink-faint space-y-3">
        <button
          type="button"
          onClick={() => setShowIcons((v) => !v)}
          aria-expanded={showIcons}
          aria-controls="avatar-icon-options"
          className="flex items-center gap-1.5 text-xs font-semibold text-ink/75 hover:text-ink"
        >
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showIcons && "rotate-180")} />
          <span>{showIcons ? "Hide icons" : "Don't want to use a photo? Use an icon instead"}</span>
        </button>

        {showIcons && (
        <div id="avatar-icon-options" className="grid grid-cols-6 gap-2 max-w-sm">
          {PRESET_AVATARS.map((preset) => {
            const isSelected = currentAvatarUrl === preset.url;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.url)}
                title={preset.label}
                aria-label={`Select ${preset.label}`}
                className={cn(
                  "group relative aspect-square overflow-hidden border-2 transition-all duration-200 ease-out focus:outline-none focus:ring-2 focus:ring-ink focus:ring-offset-1 p-0.5 bg-paper cursor-pointer rounded-full",
                  isSelected
                    ? "border-ink"
                    : "border-ink-faint hover:border-ink/40"
                )}
              >
                <img
                  src={preset.url}
                  alt={preset.label}
                  className="h-full w-full object-cover rounded-full"
                  loading="lazy"
                />

                {isSelected && (
                  <div className="absolute inset-0 bg-ink/40 flex items-center justify-center text-white">
                    <Check className="h-5 w-5 drop-shadow-md stroke-[3]" />
                  </div>
                )}
              </button>
            );
          })}
        </div>
        )}
      </div>
    </div>
  );
}

export default AvatarChangeCard;
