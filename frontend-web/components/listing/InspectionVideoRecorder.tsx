"use client";

import { LAGOS_TIME_ZONE } from "@/lib/lagosTime";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Camera, ChevronRight, Clock, EyeOff, Smartphone, SwitchCamera, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  INSPECTION_STEPS,
  MAX_VIDEO_SECONDS,
  MIN_VIDEO_SECONDS,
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

type Phase = "prepare" | "starting" | "ready" | "countdown" | "recording" | "review" | "error";

// The longest side of the recording. 720p keeps a 90-second video near 30 MB.
const MAX_SIDE = 1280;
const VIDEO_BITS = 2_500_000;
const COUNTDOWN_FROM = 3;

const STAMP_DATE = new Intl.DateTimeFormat("en-GB", { timeZone: LAGOS_TIME_ZONE, day: "numeric", month: "short", year: "numeric" });

/**
 * Full-screen guided recorder for a listing's inspection video. The camera
 * picture is drawn onto a canvas with a stamp ("SCROWPOINT · CODE 4821" and
 * the date), and the canvas is what gets recorded, so the stamp is part of
 * the video. Two short screens come first (what to know, what to show), so the
 * seller knows the whole list before the camera opens. While recording they
 * move through that list at their own pace. It is one take, with no pausing:
 * a cut would let someone swap the gadget part-way.
 */
export default function InspectionVideoRecorder({ code, onUse, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>("prepare");
  const [error, setError] = useState<string | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [elapsed, setElapsed] = useState(0);
  const [step, setStep] = useState(0);
  const [prepareStep, setPrepareStep] = useState<0 | 1>(0);
  const [countdown, setCountdown] = useState(COUNTDOWN_FROM);
  const [canSwitch, setCanSwitch] = useState(false);
  // A computer works, but a phone films better; say so there only.
  const [onComputer] = useState(() => typeof window !== "undefined" && !window.matchMedia("(pointer: coarse)").matches);
  const [recording, setRecording] = useState<RecordedVideo | null>(null);
  const [reviewUrl, setReviewUrl] = useState<string | null>(null);
  // Bumped to start the camera again after an error or a review.
  const [attempt, setAttempt] = useState(0);
  const cameraOff = phase === "review" || phase === "prepare";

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
    if (cameraOff) return;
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
        void navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => setCanSwitch(devices.filter((d) => d.kind === "videoinput").length > 1))
          .catch(() => {});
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
  }, [facing, cameraOff, attempt, stopCamera]);

  // Draw the camera onto the canvas with the stamp, every frame.
  useEffect(() => {
    if (phase !== "ready" && phase !== "countdown" && phase !== "recording") return;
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
    setStep(0);
    recorder.start(1000);
    setPhase("recording");
  };

  // Three seconds to get the gadget in view before it starts.
  const startRef = useRef(startRecording);
  useEffect(() => {
    startRef.current = startRecording;
  });
  useEffect(() => {
    if (phase !== "countdown") return;
    const timer = window.setTimeout(() => {
      if (countdown > 1) setCountdown(countdown - 1);
      else startRef.current();
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [phase, countdown]);

  const beginCountdown = () => {
    setCountdown(COUNTDOWN_FROM);
    setPhase("countdown");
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

  // Escape closes. The page behind is held still by data-scroll-lock (globals.css).
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);

  const secondsLeft = Math.max(0, Math.ceil(MAX_VIDEO_SECONDS - elapsed));
  const prepareHeadingRef = useRef<HTMLHeadingElement>(null);
  const firstPrepare = useRef(true);
  // Moving between the two opening screens reads the new heading out.
  useEffect(() => {
    if (firstPrepare.current) firstPrepare.current = false;
    else prepareHeadingRef.current?.focus();
  }, [prepareStep]);

  const canFinish = elapsed >= MIN_VIDEO_SECONDS;
  const live = phase === "ready" || phase === "countdown" || phase === "recording" || phase === "starting";

  // A camera screen: black in both themes (it frames a live camera), so its text and controls stay white.
  return (
    <div
      role="dialog"
      aria-modal="true"
      data-scroll-lock=""
      aria-label="Record a video of your gadget"
      className="fixed inset-0 z-[80] flex flex-col bg-scrim font-secondary text-white"
    >
      <div className="flex h-16 shrink-0 items-center justify-between px-3">
        <button ref={closeButtonRef} type="button" onClick={close} className={roundButton} aria-label="Close the recorder">
          <X className="size-5" aria-hidden="true" />
        </button>
        {phase === "recording" && (
          <p className="flex items-center gap-2 text-base font-semibold tabular-nums">
            <span className="size-2.5 animate-pulse rounded-full bg-state-error motion-reduce:animate-none" aria-hidden="true" />
            <span>
              {formatVideoTime(elapsed)} <span className="font-normal text-white/70">of {formatVideoTime(MAX_VIDEO_SECONDS)}</span>
            </span>
          </p>
        )}
        {phase === "review" && <p className="text-base font-semibold">Happy with it?</p>}
        {phase === "ready" && canSwitch ? (
          <button
            type="button"
            onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
            className={roundButton}
            aria-label="Switch camera"
          >
            <SwitchCamera className="size-5" aria-hidden="true" />
          </button>
        ) : (
          <span className="size-11" aria-hidden="true" />
        )}
      </div>

      {phase === "prepare" && (
        <div className="mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="flex gap-1.5" aria-hidden="true">
            {[0, 1].map((i) => (
              <span key={i} className={cn("h-1 flex-1 rounded-full", i <= prepareStep ? "bg-white" : "bg-white/25")} />
            ))}
          </div>
          <div className="my-auto py-8">
            <h2
              key={prepareStep}
              ref={prepareHeadingRef}
              tabIndex={-1}
              className="font-primary text-[2rem] font-semibold leading-tight tracking-[-0.03em] outline-none"
            >
              {prepareStep === 0 ? "Before you film" : "Four things to show"}
            </h2>
            {prepareStep === 0 ? (
              <ul className="mt-8 space-y-6 text-lg text-white/90">
                <li className="flex items-start gap-4">
                  <Clock className="mt-0.5 size-6 shrink-0" aria-hidden="true" />
                  One take, 30 to 90 seconds
                </li>
                <li className="flex items-start gap-4">
                  <Smartphone className="mt-0.5 size-6 shrink-0" aria-hidden="true" />
                  {onComputer
                    ? "A phone is easier. Sign in there and your listing will be waiting"
                    : "Film with a different device from the one you're selling"}
                </li>
                <li className="flex items-start gap-4">
                  <EyeOff className="mt-0.5 size-6 shrink-0" aria-hidden="true" />
                  Keep the IMEI, faces and addresses out. Buyers hear the sound too
                </li>
              </ul>
            ) : (
              <ol className="mt-8 space-y-5">
                {INSPECTION_STEPS.map((item, idx) => (
                  <li key={item.title} className="flex items-start gap-4">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-white/40 text-sm font-semibold tabular-nums" aria-hidden="true">
                      {idx + 1}
                    </span>
                    <span>
                      <span className="block text-lg font-semibold">{item.title}</span>
                      <span className="block text-base text-white/80">{item.text}</span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div className="flex shrink-0 gap-3">
            {prepareStep === 1 && (
              <button type="button" onClick={() => setPrepareStep(0)} className={outlineButton} aria-label="Back">
                <ArrowLeft className="size-5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => (prepareStep === 0 ? setPrepareStep(1) : setPhase("starting"))}
              className={cn(whiteButton, "flex-1")}
            >
              {prepareStep === 1 ? "Open the camera" : onComputer ? "Use this computer" : "Next"}
            </button>
          </div>
        </div>
      )}

      <div className={cn("relative flex min-h-0 flex-1 items-center justify-center", phase === "prepare" && "hidden")}>
        {/* The camera feeds the canvas; only the canvas is shown and recorded. */}
        <video ref={cameraRef} playsInline muted className="hidden" />
        {live && <canvas ref={canvasRef} className="max-h-full max-w-full" />}
        {phase === "starting" && (
          <p role="status" className="absolute text-base text-white/80">
            Starting the camera…
          </p>
        )}
        {phase === "countdown" && (
          <p role="status" className="absolute flex size-32 items-center justify-center rounded-full bg-scrim/70 font-primary text-7xl font-semibold tabular-nums">
            {countdown}
          </p>
        )}
        {phase === "review" && reviewUrl && <video src={reviewUrl} controls playsInline className="max-h-full max-w-full" />}
        {phase === "error" && (
          <div role="alert" className="max-w-sm space-y-5 px-6 text-center">
            <Camera className="mx-auto size-8 text-white/80" aria-hidden="true" />
            <p className="text-base leading-relaxed">{error}</p>
            <button type="button" onClick={recordAgain} className={whiteButton}>
              Try again
            </button>
          </div>
        )}
      </div>

      {/* What to show next. Not part of the video. */}
      {phase === "recording" && (
        <div className="mx-auto w-full max-w-lg shrink-0 px-5 pt-4">
          <div className="flex gap-1.5" aria-hidden="true">
            {INSPECTION_STEPS.map((item, idx) => (
              <span key={item.title} className={cn("h-1 flex-1 rounded-full", idx <= step ? "bg-white" : "bg-white/25")} />
            ))}
          </div>
          <div className="mt-4 flex min-h-16 items-start justify-between gap-4">
            <div aria-live="polite">
              <p className="font-primary text-2xl font-semibold tracking-[-0.02em]">{INSPECTION_STEPS[step].title}</p>
              <p className="mt-1 text-base text-white/80">{INSPECTION_STEPS[step].text}</p>
            </div>
            {step < INSPECTION_STEPS.length - 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full border border-white/50 pl-5 pr-3.5 text-base font-semibold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Next
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {(phase === "ready" || phase === "countdown") && (
        <div className="mx-auto w-full max-w-lg shrink-0 px-5 pt-4 text-center">
          <p className="font-primary text-2xl font-semibold tracking-[-0.02em]">
            {phase === "ready" ? "Get all of it in view" : "Get ready"}
          </p>
          <p className="mt-1 text-base text-white/80">First: {INSPECTION_STEPS[0].text.toLowerCase()}</p>
        </div>
      )}

      <div
        className={cn(
          "flex shrink-0 flex-col items-center gap-2 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5",
          phase === "prepare" && "hidden"
        )}
      >
        {phase === "countdown" && (
          <button type="button" onClick={() => setPhase("ready")} className={cn(outlineButton, "my-3.5")}>
            Cancel
          </button>
        )}
        {phase === "ready" && (
          <button type="button" onClick={beginCountdown} aria-label="Start recording" className={shutterButton}>
            <span className="size-14 rounded-full bg-state-error-strong" aria-hidden="true" />
          </button>
        )}
        {phase === "recording" && (
          <>
            <button
              type="button"
              onClick={() => {
                if (canFinish) stopRecording();
              }}
              aria-disabled={!canFinish}
              aria-label="Finish recording"
              aria-describedby="recorder-left"
              className={cn(shutterButton, !canFinish && "cursor-not-allowed")}
            >
              {/* The ring fills over the whole 90 seconds; the mark is the shortest allowed length. */}
              <svg viewBox="0 0 80 80" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
                <circle
                  cx="40"
                  cy="40"
                  r="37"
                  fill="none"
                  strokeWidth="5"
                  className="stroke-state-error"
                  pathLength={100}
                  strokeDasharray={`${Math.min(100, (elapsed / MAX_VIDEO_SECONDS) * 100)} 100`}
                />
                {!canFinish && (
                  <circle
                    cx="40"
                    cy="40"
                    r="37"
                    fill="none"
                    strokeWidth="5"
                    className="stroke-white"
                    pathLength={100}
                    strokeDasharray="1.5 98.5"
                    strokeDashoffset={-(MIN_VIDEO_SECONDS / MAX_VIDEO_SECONDS) * 100}
                  />
                )}
              </svg>
              <span className={cn("size-7 rounded-md", canFinish ? "bg-white" : "bg-white/35")} aria-hidden="true" />
            </button>
            <div className="flex min-h-11 flex-wrap items-center justify-center gap-x-3 text-sm">
              <p id="recorder-left" className="tabular-nums text-white/80">
                {!canFinish
                  ? `Finish any time from ${formatVideoTime(MIN_VIDEO_SECONDS)}`
                  : secondsLeft <= 10
                    ? `${secondsLeft} seconds left`
                    : "Finish when you're ready"}
              </p>
              {!canFinish && (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="min-h-11 rounded-ui px-2 font-semibold underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  Start over
                </button>
              )}
            </div>
          </>
        )}
        {phase === "review" && recording && (
          <div className="flex w-full max-w-lg gap-3">
            <button
              type="button"
              onClick={recordAgain}
              className={cn(outlineButton, "flex-1")}
            >
              Record again
            </button>
            <button type="button" onClick={() => onUse(recording)} className={cn(whiteButton, "flex-1")}>
              Use this video
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const roundButton =
  "flex size-11 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const outlineButton =
  "inline-flex h-13 items-center justify-center rounded-full border border-white/50 px-5 text-base font-semibold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-scrim";
const whiteButton =
  "h-13 rounded-full bg-white px-6 text-base font-semibold text-black hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-scrim";
const shutterButton =
  "relative flex size-20 items-center justify-center rounded-full border-[5px] border-white/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-4 focus-visible:ring-offset-scrim";
