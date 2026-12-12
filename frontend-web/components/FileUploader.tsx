"use client";

import { useId } from "react";
import { CheckCircle2, Film, Loader2, Trash2 } from "lucide-react";
import { uploadToPresignedUrl, type UploadResult } from "@/lib/s3";
import { cn } from "@/lib/utils";
import { checkVideoFile } from "@/components/upload/uploadCore";
import { UploadAlert, uploadFocusRing, useAddButton, useUploadQueue } from "@/components/upload/useUpload";

/**
 * One video field: a single button (also a drop target) and a single file
 * input. On a phone the system picker offers to record or choose a clip, so
 * there's no separate camera input. Each video is checked (type, size,
 * length) and then uploaded straight to private storage. The button, checks
 * and upload queue are shared with the photo pickers (components/upload).
 */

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

  const queue = useUploadQueue<UploadResult>({
    keepFinished: true,
    check: (file) => checkVideoFile(file, { maxSizeMB: maxVideoSizeMB, maxSeconds: maxVideoDurationSeconds }),
    upload: (file, onProgress) => uploadToPresignedUrl(file, referenceId, { onProgress }),
    onBatchDone: onUploadComplete,
    onBusyChange: onUploadStateChange,
    onFailed: (_file, err) => {
      onError?.(err instanceof Error ? err : new Error("The video couldn't be uploaded."));
    },
  });
  const files = queue.items;
  const full = files.length >= maxFiles;

  const handleFilesSelected = (picked: File[]) => {
    queue.setProblem(null);
    if (files.length + picked.length > maxFiles) {
      queue.setProblem(maxFiles === 1 ? "You can add one video." : `You can add up to ${maxFiles} videos.`);
      return;
    }
    void queue.add(picked);
  };

  const add = useAddButton({
    onFiles: handleFilesSelected,
    onRefused: (refused) =>
      queue.setProblem(`${refused[0].name} isn't a video. Add photos and screenshots in the photo box.`),
    accept,
    multiple,
    full,
    fullNote: "You've added the most videos you can. Remove one to add another.",
    describedBy: [descriptionId, queue.problem && queue.problemId, errorId],
  });

  const removeFile = (id: string) => {
    const removed = queue.remove(id)?.result;
    if (removed) onRemove?.(removed);
    // The remove button goes away with its row; put focus back on the add button.
    add.focus();
  };

  return (
    <div className={cn("w-full space-y-2", className)}>
      <input {...add.inputProps} />

      <button
        {...add.buttonProps}
        className={cn(
          "flex min-h-14 w-full items-center gap-3 rounded-ui border border-dashed px-4 py-3 text-left transition-colors duration-200 ease-out aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
          add.isDragOver ? "border-ink bg-paper" : "border-ink/40 bg-surface [&:not([aria-disabled])]:hover:border-ink [&:not([aria-disabled])]:hover:bg-paper",
          uploadFocusRing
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

      {add.notes}

      <UploadAlert id={queue.problemId} message={queue.problem} />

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
                        <span>Uploading {item.progress}%</span>
                      </>
                    )}
                    {item.status === "success" && (
                      <>
                        <CheckCircle2 className="size-3.5 text-trust-strong" aria-hidden="true" />
                        <span>Uploaded · {(item.file.size / (1024 * 1024)).toFixed(1)} MB</span>
                      </>
                    )}
                    {item.status === "error" && (
                      <span className="text-state-error-strong">Didn&apos;t upload</span>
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
