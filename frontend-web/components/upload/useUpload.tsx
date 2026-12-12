"use client";

import React, { useId, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { newUploadId } from "./uploadCore";

/** The focus ring every add button and tile uses. */
export const uploadFocusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2";

/** File types for files with no type (some HEIC photos and videos on Windows). */
const EXTENSION_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

/** Whether a file fits an input's accept list (MIME types, type/* and .ext). */
export function matchesAccept(file: File, accept: string): boolean {
  const tokens = accept
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const type = (file.type || EXTENSION_TYPES[extension] || "").toLowerCase();
  return tokens.some((token) => {
    if (token.startsWith(".")) return token.slice(1) === extension;
    if (token.endsWith("/*")) return type.startsWith(token.slice(0, -1));
    return token === type;
  });
}

/** The quiet line under a field (when it's full, or not ready yet). */
function UploadNote({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="text-sm text-ink-medium">
      {children}
    </p>
  );
}

/**
 * The add button every upload field shares: one hidden file input behind
 * one button, which is also a drop target. Each place draws the button its
 * own way by spreading `buttonProps` on it, and renders `notes` near it.
 *
 * When the field is full, or not ready yet, the button stays rendered and
 * focusable (aria-disabled, not disabled), so keyboard focus isn't dropped
 * to the page; `notes` says why, and is linked to the button.
 */
export function useAddButton({
  onFiles,
  onRefused,
  accept,
  multiple = true,
  full = false,
  fullNote,
  disabledReason,
  describedBy = [],
}: {
  onFiles: (files: File[]) => void;
  /** Dropped files that don't fit `accept` (the picker already filters its own). */
  onRefused?: (files: File[]) => void;
  accept: string;
  multiple?: boolean;
  /** The field holds the most it can. */
  full?: boolean;
  /** Says why the button is off when the field is full (needed when `full` can be true). */
  fullNote?: React.ReactNode;
  /** Set while the field isn't ready yet; says why the button is off. */
  disabledReason?: string;
  /** Ids of hints and errors to link to the button (falsy ones are skipped). */
  describedBy?: (string | false | null | undefined)[];
}) {
  const fullNoteId = useId();
  const reasonId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const notReady = Boolean(disabledReason);
  const blocked = full || notReady;

  const stop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const inputProps = {
    ref: inputRef,
    type: "file" as const,
    accept,
    multiple,
    tabIndex: -1,
    "aria-hidden": true as const,
    className: "hidden",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = "";
      if (files.length) onFiles(files);
    },
  };

  const ids = [...describedBy, notReady ? reasonId : null, !notReady && full ? fullNoteId : null]
    .filter(Boolean)
    .join(" ");
  const buttonProps = {
    ref: buttonRef,
    type: "button" as const,
    "aria-disabled": blocked || undefined,
    // A button has no aria-invalid (jsx-a11y role-supports-aria-props); errors are linked instead.
    "aria-describedby": ids || undefined,
    onClick: () => {
      if (!blocked) inputRef.current?.click();
    },
    onDragOver: (e: React.DragEvent) => {
      stop(e);
      if (!blocked) setIsDragOver(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      stop(e);
      setIsDragOver(false);
    },
    onDrop: (e: React.DragEvent) => {
      stop(e);
      setIsDragOver(false);
      if (blocked) return;
      const dropped = Array.from(e.dataTransfer.files ?? []);
      const fitting = dropped.filter((file) => matchesAccept(file, accept));
      const refused = dropped.filter((file) => !matchesAccept(file, accept));
      const files = multiple ? fitting : fitting.slice(0, 1);
      if (files.length) onFiles(files);
      // After onFiles, which clears the field's old message first.
      if (refused.length) onRefused?.(refused);
    },
  };

  const notes = notReady ? (
    <UploadNote id={reasonId}>{disabledReason}</UploadNote>
  ) : full ? (
    <UploadNote id={fullNoteId}>{fullNote}</UploadNote>
  ) : null;

  return {
    inputProps,
    buttonProps,
    isDragOver,
    /** The line saying why the button is off; render it near the button. */
    notes,
    /** Put focus back on the add button (e.g. after the row holding a remove button goes away). */
    focus: () => buttonRef.current?.focus(),
  };
}

export interface QueuedUpload<R> {
  id: string;
  file: File;
  status: "uploading" | "success" | "error";
  progress: number;
  result?: R;
}

/**
 * Uploads picked files one at a time (on mobile data, parallel uploads only
 * slow each other down), with progress for each. Batches picked while
 * another is still going wait their turn. `check` can refuse a file before
 * it goes up; `onFailed` can return a message to show for a failure.
 * onBusyChange(true) fires when the first upload starts and (false) only
 * when none are left. With keepFinished, finished and failed uploads stay in
 * `items` until removed; without it, each one leaves the list when done.
 */
export function useUploadQueue<R>({
  upload,
  check,
  onUploaded,
  onBatchDone,
  onFailed,
  onBusyChange,
  keepFinished = false,
}: {
  upload: (file: File, onProgress: (progress: number) => void) => Promise<R>;
  check?: (file: File) => Promise<string | null>;
  onUploaded?: (result: R) => void;
  onBatchDone?: (results: R[]) => void;
  onFailed?: (file: File, err: unknown) => string | void;
  onBusyChange?: (busy: boolean) => void;
  keepFinished?: boolean;
}) {
  const problemId = useId();
  const [items, setItems] = useState<QueuedUpload<R>[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);

  const update = (id: string, patch: Partial<QueuedUpload<R>>) =>
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  const drop = (id: string) => setItems((prev) => prev.filter((item) => item.id !== id));

  const settleOne = () => {
    pendingRef.current -= 1;
    if (pendingRef.current === 0) onBusyChange?.(false);
  };

  // A throwing caller callback must not turn a finished upload into a failed
  // one, stop the rest of the batch or leave the queue busy: log it and go on.
  const safely = <T,>(callback: () => T): T | undefined => {
    try {
      return callback();
    } catch (err: unknown) {
      console.error("Upload callback failed", err);
      return undefined;
    }
  };

  const runBatch = async (batch: QueuedUpload<R>[]) => {
    const done: R[] = [];
    for (const item of batch) {
      try {
        let result: R;
        try {
          result = await upload(item.file, (progress) => update(item.id, { progress }));
        } catch (err: unknown) {
          if (keepFinished) update(item.id, { status: "error" });
          else drop(item.id);
          const message = safely(() => onFailed?.(item.file, err));
          if (message) setProblem(message);
          continue;
        }
        if (keepFinished) update(item.id, { status: "success", result });
        else drop(item.id);
        done.push(result);
        safely(() => onUploaded?.(result));
      } finally {
        settleOne();
      }
    }
    if (done.length > 0) safely(() => onBatchDone?.(done));
  };

  /** Checks and queues files the caller has already allowed (room is the caller's call). */
  const add = async (files: File[]) => {
    const accepted: QueuedUpload<R>[] = [];
    for (const file of files) {
      const refusal = check ? await check(file) : null;
      if (refusal) {
        setProblem(refusal);
        continue;
      }
      accepted.push({ id: newUploadId(), file, status: "uploading", progress: 0 });
    }
    if (accepted.length === 0) return;
    setItems((prev) => [...prev, ...accepted]);
    if (pendingRef.current === 0) onBusyChange?.(true);
    pendingRef.current += accepted.length;
    const next = chainRef.current.then(() => runBatch(accepted));
    chainRef.current = next.catch(() => undefined);
    await next;
  };

  /** Takes an upload off the list; returns it so its result can be dropped too. */
  const remove = (id: string) => {
    const removed = items.find((item) => item.id === id);
    drop(id);
    return removed;
  };

  return { items, add, remove, problem, setProblem, problemId };
}

/** A field's upload problem, announced and linked to its add button by id. */
export function UploadAlert({ id, message }: { id: string; message: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="flex items-start gap-1.5 text-sm text-state-error-strong">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}
