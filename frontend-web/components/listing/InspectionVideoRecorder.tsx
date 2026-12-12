"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Check, ChevronRight, Circle, RefreshCw, Square, SwitchCamera, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  INSPECTION_STEPS,
  MAX_VIDEO_SECONDS,
  MIN_VIDEO_SECONDS,
  SECONDS_PER_STEP,
  formatVideoTime,
  recorderFormat,
} from "@/lib/listingVideo";

export interface RecordedVideo {
  blob: Blob;
  fileType: "video/mp4" | "video/webm";
  durationSec: number;
}

interface Props {
  /** The listing's 4-digit code, burned into the picture. */
  code: string;
  onUse: (video: RecordedVideo) => void;
  onClose: () => void;
}

type Phase = "starting" | "ready" | "recording" | "review" | "error";

// The longest side of the recording. 720p keeps a 90-second video near 30 MB.
const MAX_SIDE = 1280;
const VIDEO_BITS = 2_500_000;

const STAMP_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * Full-screen guided recorder for a listing's inspection video. The camera
 * picture is drawn onto a canvas with a stamp ("SCROWPOINT · CODE 4821" and
 * the date), and the canvas is what gets recorded, so the stamp is part of
 * the video. Prompts on screen walk the seller through what to show; they are
 * not recorded.
 */
export default function InspectionVideoRecorder({ code, onUse, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>("starting");
  const [error, setError] = useState<string | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [elapsed, setElapsed] = useState(0);
  const [stepOffset, setStepOffset] = useState(0);
  const [recording, setRecording] = useState<RecordedVideo | null>(null);
  const [reviewUrl, setReviewUrl] = useState<string | null>(null);
  // Bumped to start the camera again after an error or a review.
  const [attempt, setAttempt] = useState(0);
  const reviewing = phase === "review";

  const cameraRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const startedAtRef = useRef(0);
  const stampRef = useRef("");

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  // Start (or switch) the camera. Ask for sound too, and fall back to video
  // only if the microphone is refused.
  useEffect(() => {
    if (reviewing) return;
    let cancelled = false;
    const video = { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } };
    navigator.mediaDevices
      .getUserMedia({ video, audio: true })
      .catch(() => navigator.mediaDevices.getUserMedia({ video, audio: false }))
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const camera = cameraRef.current;
        if (camera) {
          camera.srcObject = stream;
          void camera.play().catch(() => {});
        }
        setPhase((current) => (current === "starting" || current === "error" ? "ready" : current));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
        setError(
          denied
            ? "Scrowpoint can't use your camera. Allow camera access for this site in your browser settings, then try again."
            : "No camera was found. Open this page on a phone or a computer with a camera."
        );
        setPhase("error");
      });
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [facing, reviewing, attempt, stopCamera]);

  // Draw the camera onto the canvas with the stamp, every frame.
  useEffect(() => {
    if (phase !== "ready" && phase !== "recording") return;
    stampRef.current = `SCROWPOINT · CODE ${code} · ${STAMP_DATE.format(new Date())}`;
    let frame = 0;
    const draw = () => {
      const camera = cameraRef.current;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (camera && canvas && ctx && camera.videoWidth > 0) {
        const scale = Math.min(1, MAX_SIDE / Math.max(camera.videoWidth, camera.videoHeight));
        const width = Math.round((camera.videoWidth * scale) / 2) * 2;
        const height = Math.round((camera.videoHeight * scale) / 2) * 2;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        ctx.drawImage(camera, 0, 0, width, height);
        const size = Math.max(14, Math.round(Math.min(width, height) / 26));
        ctx.font = `700 ${size}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        const text = stampRef.current;
        const pad = Math.round(size * 0.55);
        const boxWidth = ctx.measureText(text).width + pad * 2;
        const boxHeight = size + pad * 2;
        // Bottom centre: the listing page's player controls sit in the corners.
        const x = Math.round((width - boxWidth) / 2);
        const y = height - boxHeight - pad * 2;
        // Burned into the video itself, so fixed colours: the same in every theme.
        ctx.fillStyle = "rgba(10, 10, 10, 0.72)";
        ctx.fillRect(x, y, boxWidth, boxHeight);
        ctx.fillStyle = "#FF5A1F";
        ctx.fillRect(x, y, Math.max(3, Math.round(size / 5)), boxHeight);
        ctx.fillStyle = "#FFFFFF";
        ctx.textBaseline = "middle";
        ctx.fillText(text, x + pad, y + boxHeight / 2 + 1);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [phase, code]);

  // The clock while recording; stops itself at the limit.
  useEffect(() => {
    if (phase !== "recording") return;
    const timer = window.setInterval(() => {
      const seconds = (Date.now() - startedAtRef.current) / 1000;
      setElapsed(seconds);
      if (seconds >= MAX_VIDEO_SECONDS && recorderRef.current?.state === "recording") {
        recorderRef.current.stop();
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    return () => {
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    if (!reviewUrl) return;
    return () => URL.revokeObjectURL(reviewUrl);
  }, [reviewUrl]);

  const startRecording = () => {
    const canvas = canvasRef.current;
    const format = recorderFormat();
    if (!canvas || !format || !streamRef.current) {
      setError("This browser can't record video. Use a recent Chrome or Safari.");
      setPhase("error");
      return;
    }
    const output = canvas.captureStream(30);
    streamRef.current.getAudioTracks().forEach((track) => output.addTrack(track));
    const chunks: Blob[] = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(output, { mimeType: format.mimeType, videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: 96_000 });
    } catch {
      setError("This browser can't record video. Use a recent Chrome or Safari.");
      setPhase("error");
      return;
    }
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onstop = () => {
      const durationSec = Math.min(MAX_VIDEO_SECONDS, Math.round((Date.now() - startedAtRef.current) / 1000));
      output.getVideoTracks().forEach((track) => track.stop());
      if (durationSec < MIN_VIDEO_SECONDS) {
        // Cancelled early: back to the camera.
        setElapsed(0);
        setPhase("ready");
        return;
      }
      const blob = new Blob(chunks, { type: format.fileType });
      stopCamera();
      setRecording({ blob, fileType: format.fileType, durationSec });
      setReviewUrl(URL.createObjectURL(blob));
      setPhase("review");
    };
    recorderRef.current = recorder;
    startedAtRef.current = Date.now();
    setElapsed(0);
    setStepOffset(0);
    recorder.start(1000);
    setPhase("recording");
  };

  const stopRecording = () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  const recordAgain = () => {
    setRecording(null);
    setReviewUrl(null);
    setElapsed(0);
    setError(null);
    setPhase("starting");
    setAttempt((a) => a + 1);
  };

  const close = () => {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    stopCamera();
    onClose();
  };

  const step = Math.min(INSPECTION_STEPS.length - 1, Math.floor(elapsed / SECONDS_PER_STEP) + stepOffset);
  const canFinish = elapsed >= MIN_VIDEO_SECONDS;
  const live = phase === "ready" || phase === "recording" || phase === "starting";

  // A camera screen: black in both themes (it frames a live camera), so its text and controls stay white.
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Record an inspection video"
      className="fixed inset-0 z-[80] bg-scrim text-white flex flex-col"
    >
      <div className="flex items-center justify-between px-4 h-14 shrink-0 border-b border-white/10">
        <div className="min-w-0">
          <p className="font-mono text-micro uppercase tracking-wider text-white/60">Inspection video</p>
          <p className="font-primary text-sm font-bold truncate">
            {phase === "review"
              ? "Watch it back, then use it or record again"
              : `Code ${code} and today's date are stamped on the video`}
          </p>
        </div>
        <button
          type="button"
          onClick={close}
          className="h-10 w-10 rounded-full hover:bg-white/10 flex items-center justify-center"
          aria-label="Close the recorder"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="relative flex-1 min-h-0 flex items-center justify-center bg-scrim">
        {/* The camera feeds the canvas; only the canvas is shown and recorded. */}
        <video ref={cameraRef} playsInline muted className="hidden" />
        {live && <canvas ref={canvasRef} className="max-h-full max-w-full" />}
        {phase === "starting" && (
          <p className="absolute font-mono text-xs uppercase tracking-wider text-white/70">Starting the camera…</p>
        )}
        {phase === "review" && reviewUrl && (
          <video src={reviewUrl} controls playsInline className="max-h-full max-w-full" />
        )}
        {phase === "error" && (
          <div className="max-w-sm px-6 text-center space-y-4">
            <Camera className="h-8 w-8 mx-auto text-accent-orange" />
            <p className="text-sm text-white/85 leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={recordAgain}
              className="h-10 px-5 rounded-full bg-white text-black font-primary text-sm font-bold"
            >
              Try again
            </button>
          </div>
        )}

        {phase === "recording" && (
          <div className="absolute top-3 left-3 flex items-center gap-2 bg-scrim/70 px-3 py-1.5 rounded-full font-mono text-xs">
            <span className="h-2.5 w-2.5 rounded-full bg-state-error animate-pulse" />
            <span className="tabular-nums">
              {formatVideoTime(elapsed)} / {formatVideoTime(MAX_VIDEO_SECONDS)}
            </span>
          </div>
        )}
        {phase === "ready" && (
          <button
            type="button"
            onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
            className="absolute top-3 right-3 h-10 px-3 rounded-full bg-scrim/70 hover:bg-scrim/85 flex items-center gap-2 font-mono text-micro uppercase tracking-wider"
          >
            <SwitchCamera className="h-4 w-4" />
            Switch camera
          </button>
        )}
      </div>

      {/* Prompts: what to show next. Not part of the video. */}
      {(phase === "ready" || phase === "recording") && (
        <div className="shrink-0 px-4 pt-3 pb-2 border-t border-white/10 bg-scrim">
          {phase === "ready" ? (
            <p className="text-xs text-white/75 leading-relaxed max-w-2xl">
              Film the phone you&apos;re selling with another phone or a laptop camera, in good light. Record{" "}
              {MIN_VIDEO_SECONDS} to {MAX_VIDEO_SECONDS} seconds; prompts tell you what to show. The video is public, with
              sound: don&apos;t show the IMEI, your face or your address, or say personal details.
            </p>
          ) : (
            <div className="flex items-start gap-3 max-w-2xl">
              <span className="font-mono text-micro uppercase tracking-wider text-accent-orange pt-0.5 shrink-0">
                {step + 1}/{INSPECTION_STEPS.length}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-primary text-sm font-bold">{INSPECTION_STEPS[step].title}</p>
                <p className="text-xs text-white/75 leading-relaxed">{INSPECTION_STEPS[step].text}</p>
              </div>
              {step < INSPECTION_STEPS.length - 1 && (
                <button
                  type="button"
                  onClick={() => setStepOffset((o) => o + 1)}
                  className="shrink-0 h-8 px-3 rounded-full border border-white/25 hover:bg-white/10 font-mono text-micro uppercase tracking-wider flex items-center gap-1"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="shrink-0 px-4 py-4 border-t border-white/10 flex items-center justify-center gap-3">
        {phase === "ready" && (
          <button
            type="button"
            onClick={startRecording}
            className="h-12 px-6 rounded-full bg-state-error-strong hover:bg-state-error-strong/90 font-primary font-bold text-sm flex items-center gap-2"
          >
            <Circle className="h-4 w-4 fill-current" />
            Start recording
          </button>
        )}
        {phase === "recording" && (
          <>
            <button
              type="button"
              onClick={stopRecording}
              disabled={!canFinish}
              className={cn(
                "h-12 px-6 rounded-full font-primary font-bold text-sm flex items-center gap-2 transition-colors",
                canFinish ? "bg-white text-black hover:bg-white/90" : "bg-white/15 text-white/60"
              )}
            >
              <Square className="h-4 w-4 fill-current" />
              {canFinish ? "Finish" : `Keep going (${Math.ceil(MIN_VIDEO_SECONDS - elapsed)}s)`}
            </button>
            {!canFinish && (
              <button
                type="button"
                onClick={stopRecording}
                className="h-12 px-4 rounded-full font-mono text-micro uppercase tracking-wider text-white/70 hover:text-white"
              >
                Start over
              </button>
            )}
          </>
        )}
        {phase === "review" && recording && (
          <>
            <button
              type="button"
              onClick={recordAgain}
              className="h-12 px-5 rounded-full border border-white/25 hover:bg-white/10 font-primary font-bold text-sm flex items-center gap-2"
            >
              <RefreshCw className="h-4 w-4" />
              Record again
            </button>
            <button
              type="button"
              onClick={() => onUse(recording)}
              className="h-12 px-6 rounded-full bg-accent-orange hover:bg-accent-orange/90 font-primary font-bold text-sm flex items-center gap-2"
            >
              <Check className="h-4 w-4" />
              Use this video ({formatVideoTime(recording.durationSec)})
            </button>
          </>
        )}
      </div>
    </div>
  );
}
