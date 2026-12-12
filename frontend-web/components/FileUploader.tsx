"use client";

import React, { useId, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Film, Loader2, Trash2 } from "lucide-react";
import { uploadToPresignedUrl, type UploadResult } from "@/lib/s3";
import { cn } from "@/lib/utils";

/**
 * One video field: a single button (also a drop target) and a single file
 * input. On a phone the system picker offers to record or choose a clip, so
 * there's no separate camera input. Each video is checked here (type, size,
 * length) and then uploaded straight to private storage.
 */

export interface UploadedFileState {
  id: string;
  file: File;
  result?: UploadResult;
  status: "uploading" | "success" | "error";
  error?: string;
  progress?: number;
}

export interface FileUploaderProps {
  /** Used as the upload's reference (e.g. the order ID). */
  referenceId?: string;
  /** Accepted MIME types. */
  accept?: string;
  /** Largest video, in MB. */
  maxVideoSizeMB?: number;
  /** Longest video, in seconds. */
  maxVideoDurationSeconds?: number;
  /** Allow picking several at once. Default true. */
  multiple?: boolean;
  /** Most videos in the field. Default 5. */
  maxFiles?: number;
  /** The button's text, e.g. "Add a video". */
  title?: string;
  /** One line under it: formats and limits. */
  description?: string;
  /** Id of an error shown for this field elsewhere in the form. */
  errorId?: string;
  /** Called with the videos that uploaded, once a batch finishes. */
  onUploadComplete?: (results: UploadResult[]) => void;
  /** Called when uploading starts and when it ends. */
  onUploadStateChange?: (uploading: boolean) => void;
  onError?: (err: Error) => void;
  /** Told when an uploaded video is removed, so its key can be dropped too. */
  onRemove?: (result: UploadResult) => void;
  className?: string;
}

/**
 * A same-origin blob: URL for a picked video file. Only blob: URLs that the
 * browser itself created are ever handed to a media element, never a URL
 * built from file data (no javascript:, data: or remote URLs).
 */
function videoBlobUrl(file: File): string | null {
  if (!file.type.startsWith("video/")) return null;
  const objectUrl = URL.createObjectURL(file);
  let parsed: URL;
  try {
    parsed = new URL(objectUrl);
  } catch {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
  if (parsed.protocol !== "blob:" || !objectUrl.startsWith(`blob:${window.location.origin}/`)) {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
  return objectUrl;
}

function readVideoDuration(file: File): Promise<number> {
  const objectUrl = videoBlobUrl(file);
  if (!objectUrl) {
    return Promise.reject(new Error("Only video files can be uploaded here."));
  }
  const video = document.createElement("video");
  video.preload = "metadata";
  video.src = objectUrl;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      video.removeAttribute("src");
      video.load();
    };
    video.onloadedmetadata = () => {
      const duration = video.duration;
      cleanup();
      if (Number.isFinite(duration) && duration > 0) {
        resolve(duration);
      } else {
        reject(new Error("Video duration metadata is unavailable."));
      }
    };
    video.onerror = () => {
      cleanup();
      reject(new Error("Video metadata could not be read."));
    };
  });
}

export function FileUploader({
  referenceId = "upload-ref-default",
  accept = "video/mp4,video/quicktime,video/webm",
  maxVideoSizeMB = 100,
  maxVideoDurationSeconds = 60,
  multiple = true,
  maxFiles = 5,
  title = "Add a video",
  description = "MP4, MOV or WebM, up to 60 seconds.",
  errorId,
  onUploadComplete,
  onUploadStateChange,
  onError,
  onRemove,
  className,
}: FileUploaderProps) {
  const descriptionId = useId();
  const problemId = useId();
  const fullNoteId = useId();
  const [files, setFiles] = useState<UploadedFileState[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  const maxVideoSizeBytes = maxVideoSizeMB * 1024 * 1024;
  const full = files.length >= maxFiles;

  const update = (id: string, patch: Partial<UploadedFileState>) =>
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));

  const handleFilesSelected = async (picked: FileList | File[]) => {
    setProblem(null);
    const fileArray = Array.from(picked);

    if (files.length + fileArray.length > maxFiles) {
      setProblem(maxFiles === 1 ? "You can add one video." : `You can add up to ${maxFiles} videos.`);
      return;
    }

    const accepted: UploadedFileState[] = [];
    for (const file of fileArray) {
      if (!file.type.startsWith("video/")) {
        setProblem(`${file.name} isn't a video. Add photos and screenshots in the photo box.`);
        continue;
      }
      if (file.size > maxVideoSizeBytes) {
        setProblem(`${file.name} is bigger than ${maxVideoSizeMB} MB. Record a shorter clip and try again.`);
        continue;
      }
      try {
        const duration = await readVideoDuration(file);
        if (duration > maxVideoDurationSeconds) {
          setProblem(
            `${file.name} is ${Math.ceil(duration)} seconds long. Videos can be ${maxVideoDurationSeconds} seconds at most.`
          );
          continue;
        }
      } catch {
        setProblem(`We couldn't read ${file.name}. Try an MP4 or MOV video.`);
        continue;
      }
      accepted.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        status: "uploading",
        progress: 0,
      });
    }

    if (accepted.length === 0) return;
    setFiles((prev) => [...prev, ...accepted]);

    const completed: UploadResult[] = [];
    onUploadStateChange?.(true);
    try {
      // One at a time: on mobile data, parallel uploads only slow each other down.
      for (const item of accepted) {
        try {
          const result = await uploadToPresignedUrl(item.file, referenceId, {
            onProgress: (progress) => update(item.id, { progress }),
          });
          update(item.id, { status: "success", result });
          completed.push(result);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : "The video couldn't be uploaded.";
          update(item.id, { status: "error", error: "Didn't upload" });
          onError?.(err instanceof Error ? err : new Error(message));
        }
      }
      if (completed.length > 0) onUploadComplete?.(completed);
    } finally {
      onUploadStateChange?.(false);
    }
  };

  const removeFile = (id: string) => {
    const removed = files.find((f) => f.id === id)?.result;
    if (removed) onRemove?.(removed);
    setFiles((prev) => prev.filter((f) => f.id !== id));
    // The remove button goes away with its row; put focus back on the add button.
    addRef.current?.focus();
  };

  const stop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className={cn("w-full space-y-2", className)}>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Stays rendered and focusable when full (aria-disabled, not disabled), so keyboard focus isn't dropped to the page. */}
      <button
        ref={addRef}
        type="button"
        aria-disabled={full || undefined}
        onClick={() => {
          if (!full) inputRef.current?.click();
        }}
        onDragOver={(e) => {
          stop(e);
          setIsDragOver(true);
        }}
        onDragLeave={(e) => {
          stop(e);
          setIsDragOver(false);
        }}
        onDrop={(e) => {
          stop(e);
          setIsDragOver(false);
          if (!full && e.dataTransfer.files?.length) void handleFilesSelected(e.dataTransfer.files);
        }}
        // A button has no aria-invalid (jsx-a11y role-supports-aria-props); the error is linked instead.
        aria-describedby={[descriptionId, full ? fullNoteId : null, problem ? problemId : null, errorId].filter(Boolean).join(" ")}
        className={cn(
          "flex min-h-14 w-full items-center gap-3 rounded-ui border border-dashed px-4 py-3 text-left transition-colors duration-200 ease-out aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
          isDragOver ? "border-ink bg-paper" : "border-ink/40 bg-surface [&:not([aria-disabled])]:hover:border-ink [&:not([aria-disabled])]:hover:bg-paper"
        )}
      >
        <Film className="size-5 shrink-0 text-ink-medium" aria-hidden="true" />
        <span className="flex flex-col">
          <span className="text-sm font-medium text-ink">{title}</span>
          <span id={descriptionId} className="text-sm text-ink-medium">
            {description}
          </span>
        </span>
      </button>

      {full && (
        <p id={fullNoteId} className="text-sm text-ink-medium">
          You&apos;ve added the most videos you can. Remove one to add another.
        </p>
      )}

      {problem && (
        <p id={problemId} role="alert" className="flex items-start gap-1.5 text-sm text-state-error-strong">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{problem}</span>
        </p>
      )}

      {files.length > 0 && (
        <ul className="space-y-2" aria-label="Your videos">
          {files.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-ui border border-ink-faint bg-surface p-3"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <Film className="size-5 shrink-0 text-ink-medium" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{item.file.name}</p>
                  <p className="flex items-center gap-1.5 text-sm text-ink-medium tabular-nums" aria-live="polite">
                    {item.status === "uploading" && (
                      <>
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        <span>Uploading {item.progress ?? 0}%</span>
                      </>
                    )}
                    {item.status === "success" && (
                      <>
                        <CheckCircle2 className="size-3.5 text-trust-strong" aria-hidden="true" />
                        <span>Uploaded · {(item.file.size / (1024 * 1024)).toFixed(1)} MB</span>
                      </>
                    )}
                    {item.status === "error" && (
                      <span className="text-state-error-strong">{item.error ?? "Didn't upload"}</span>
                    )}
                  </p>
                </div>
              </div>
              {item.status !== "uploading" && (
                <button
                  type="button"
                  onClick={() => removeFile(item.id)}
                  aria-label={`Remove ${item.file.name}`}
                  className="flex size-11 shrink-0 items-center justify-center rounded-ui text-ink-medium transition-colors duration-200 ease-out hover:bg-state-error/10 hover:text-state-error-strong"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default FileUploader;
