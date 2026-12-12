"use client";

import { useId, useState } from "react";
import { Camera, Check, ChevronDown, RefreshCw, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/components/providers/AuthContext";
import { authApi } from "@/lib/api";
import { prepareProfilePhoto } from "@/lib/listingPhotos";
import { uploadErrorText } from "@/lib/uploadErrors";
import { cn } from "@/lib/utils";
import { uploadPhoto } from "@/components/upload/uploadCore";
import { useAddButton, useUploadQueue } from "@/components/upload/useUpload";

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
  // Saving to the account (after an upload, or picking an icon or removing).
  const [isSaving, setIsSaving] = useState(false);
  const errorId = useId();
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Icons are a secondary option: collapsed unless one is already in use.
  const [showIcons, setShowIcons] = useState(() =>
    PRESET_AVATARS.some((p) => p.url === user?.avatarUrl)
  );

  const currentAvatarUrl = user?.avatarUrl || null;
  const displayName = user?.name || "Your account";

  const triggerSuccessFeedback = (msg: string) => {
    setSuccessMessage(msg);
    setErrorMessage(null);
    setTimeout(() => {
      setSuccessMessage(null);
    }, 3500);
  };

  // Saves on the server first, so the picture only changes here once it has
  // changed everywhere (listings, escrow rooms, chats).
  const saveAvatar = async (newUrl: string, message: string) => {
    setErrorMessage(null);
    const res = await authApi.updateAvatar(newUrl);
    if (!res.ok) {
      setErrorMessage(res.error || "Your picture couldn't be saved. Please try again.");
      return false;
    }
    if (user) {
      setUser({ ...user, avatarUrl: res.data?.avatarUrl || undefined });
    }
    onAvatarUpdated?.(newUrl || null);
    triggerSuccessFeedback(message);
    return true;
  };

  // A photo from the camera or gallery: cropped square, cleaned of location
  // data and uploaded (shared upload core), then saved.
  const photoQueue = useUploadQueue({
    upload: (file, onProgress) => uploadPhoto(file, user?.id ?? "", "profile_photo", onProgress, prepareProfilePhoto),
    onUploaded: ({ result }) => {
      if (!result.fileUrl) {
        setErrorMessage("The photo was uploaded but couldn't be shown. Please try again.");
        return;
      }
      setIsSaving(true);
      void saveAvatar(result.fileUrl, "Your photo is saved.").finally(() => setIsSaving(false));
    },
    onFailed: (_file, err) => {
      setErrorMessage(uploadErrorText(err, "photo", "The photo couldn't be uploaded. Please try again."));
    },
  });
  const progress = photoQueue.items.length > 0 ? photoQueue.items[0].progress : null;
  const isUploading = isSaving || progress !== null;

  const addPhoto = useAddButton({
    onFiles: (files) => {
      if (!user) return;
      setErrorMessage(null);
      void photoQueue.add(files.slice(0, 1));
    },
    onRefused: (refused) => setErrorMessage(`"${refused[0].name}" isn't a photo. Use a JPEG or PNG photo.`),
    accept: "image/png,image/jpeg,image/webp,image/heic,image/heif",
    multiple: false,
    disabledReason: isUploading ? (progress !== null ? "Uploading your photo…" : "Saving…") : undefined,
    describedBy: [errorMessage && errorId],
  });

  const handleSelectPreset = async (presetUrl: string) => {
    if (isUploading) return;
    setIsSaving(true);
    await saveAvatar(presetUrl, "Icon saved.");
    setIsSaving(false);
  };

  const handleRemovePhoto = async () => {
    if (isUploading) return;
    setIsSaving(true);
    await saveAvatar("", "Picture removed. Your initials show instead.");
    setIsSaving(false);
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
          <h3 className="font-primary text-lg font-semibold tracking-[-0.02em]">Profile photo</h3>
          <p className="mt-1 text-sm text-ink-medium">
            Shown on your listings, in escrow rooms and in trade chats.
          </p>
        </div>

        {isKYCVerified && (
          <span className="self-start sm:self-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-trust/10 text-trust-strong text-xs font-mono font-medium">
            <Check className="h-3 w-3 text-trust" />
            <span>ID verified</span>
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
            {/* A shortcut to the same picker as "Upload new photo" (kept out of the tab order: that button is the one). */}
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              onClick={() => addPhoto.buttonProps.onClick()}
              title="Upload new photo"
              disabled={isUploading}
              className="absolute bottom-1 right-1 flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-ink text-surface shadow-md hover:bg-ink/85 transition-colors duration-200 ease-out focus:outline-none focus:ring-2 focus:ring-ink focus:ring-offset-2 cursor-pointer"
            >
              {isUploading ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Camera className="h-4 w-4" />
              )}
            </button>
          </div>

          {/* Hidden File Input */}
          <input {...addPhoto.inputProps} id="avatar-file-upload-input" />
        </div>

        {/* Text & Primary Actions */}
        <div className="flex-1 text-center sm:text-left space-y-3 w-full">
          <div>
            <h4 className="font-primary text-sm font-bold text-ink">
              {displayName}
            </h4>
            <p className="text-sm text-ink-medium mt-0.5">
              A JPEG or PNG photo, at least 200×200 pixels. We crop it square and remove its
              location data before anyone sees it.
            </p>
          </div>

          {/* Action Buttons: Responsive Grid / Wrap */}
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 pt-1">
            <Button
              {...addPhoto.buttonProps}
              variant="default"
              size="sm"
              className="gap-2 text-sm font-semibold h-11 px-5 rounded-full aria-disabled:opacity-60 aria-disabled:cursor-not-allowed"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>
                {progress !== null ? `Uploading… ${progress}%` : isUploading ? "Saving…" : "Upload new photo"}
              </span>
            </Button>

            {currentAvatarUrl && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleRemovePhoto()}
                disabled={isUploading}
                className="gap-1.5 text-sm text-state-error-strong hover:text-state-error-dark hover:bg-state-error/10 border-ink/15 h-11 px-4 rounded-full"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove photo</span>
              </Button>
            )}
          </div>

          {/* Inline Feedback Messages */}
          {successMessage && (
            <div className="flex items-center gap-2 p-2.5 bg-trust/10 border border-trust/20 text-trust-strong text-sm animate-in fade-in duration-200">
              <Check className="h-4 w-4 shrink-0 text-trust" />
              <span>{successMessage}</span>
            </div>
          )}

          <div className="sr-only">{addPhoto.notes}</div>

          {errorMessage && (
            <div id={errorId} role="alert" className="flex items-center gap-2 p-2.5 bg-state-error/10 border border-state-error/20 text-state-error-strong text-sm animate-in fade-in duration-200">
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
          className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-ink/75 hover:text-ink"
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
                onClick={() => void handleSelectPreset(preset.url)}
                disabled={isUploading}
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

                {/* Over a photo: a dark scrim and a white tick in both themes. */}
                {isSelected && (
                  <div className="absolute inset-0 bg-scrim/40 flex items-center justify-center text-white">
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
