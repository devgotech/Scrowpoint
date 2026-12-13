import type { ReactNode } from "react";
import { AuthCard, AuthHeading, FormAlert, FormNotice } from "@/components/auth/AuthCard";
import { Button } from "@/components/ui/button";
import { ContinueOnPhonePanel } from "@/components/kyc/ContinueOnPhonePanel";
import { VERIFY_COPY } from "@/components/kyc/verifyContent";
import type { SandboxOutcomeDTO } from "@/lib/api";

const COPY = VERIFY_COPY.start;

export interface VerifyStartProps {
  isPhoneHandoff: boolean;
  sdkReady: boolean;
  submitting: boolean;
  error: string | null;
  /** The check couldn't start or stopped: offer the manual upload. */
  canUpload: boolean;
  /** A calm note shown above the intro or the open step (e.g. the automatic check is off). */
  notice?: string | null;
  /** An open step (ID details, or the manual upload) replaces the intro. */
  step: ReactNode | null;
  /** Staging only: test results the check can be told to return. */
  testOutcomes: SandboxOutcomeDTO[];
  testOutcome: string;
  onTestOutcome: (key: string) => void;
  onStart: () => void;
  onUpload: () => void;
}

/** "Verify your ID": one line, one button, then the quieter ways in. */
export function VerifyStart({
  isPhoneHandoff,
  sdkReady,
  submitting,
  error,
  canUpload,
  notice,
  step,
  testOutcomes,
  testOutcome,
  onTestOutcome,
  onStart,
  onUpload,
}: VerifyStartProps) {
  // The Smile ID script is still loading. If it fails, the upload is offered
  // instead (canUpload), so the button stops looking busy.
  const preparing = !sdkReady && !canUpload;
  if (step) {
    return (
      <AuthCard>
        <AuthHeading title={COPY.title} />
        {notice && <FormNotice>{notice}</FormNotice>}
        {step}
      </AuthCard>
    );
  }

  const chosen = testOutcomes.find((o) => o.key === testOutcome);

  return (
    <AuthCard>
      <AuthHeading title={COPY.title} description={COPY.lead} />

      {testOutcomes.length > 0 && (
        <label className="flex flex-col gap-1.5 rounded-ui border border-dashed border-state-warning/60 bg-state-warning/10 p-3">
          <span className="font-secondary text-sm font-semibold text-ink">{COPY.test.label}</span>
          <select
            className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-2 text-sm text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            value={testOutcome}
            onChange={(e) => onTestOutcome(e.target.value)}
          >
            {testOutcomes.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label} ({o.name})
              </option>
            ))}
          </select>
          {chosen && <span className="font-secondary text-sm text-ink-medium">{COPY.test.note(chosen.result)}</span>}
        </label>
      )}

      {notice && <FormNotice>{notice}</FormNotice>}
      {error && <FormAlert>{error}</FormAlert>}

      <div className="flex flex-col gap-3">
        <Button size="lg" block loading={submitting || preparing} disabled={!sdkReady} onClick={onStart}>
          {submitting ? COPY.actionBusy : preparing ? COPY.actionPreparing : COPY.action}
        </Button>
        <p className="font-secondary text-sm text-ink-medium">{COPY.provider}</p>
      </div>

      {canUpload && (
        <div className="flex flex-col gap-3 border-t border-ink-faint pt-5">
          <p className="font-secondary text-sm text-ink">{COPY.upload.body}</p>
          <Button variant="secondary" block onClick={onUpload}>
            {COPY.upload.action}
          </Button>
        </div>
      )}

      {!isPhoneHandoff && (
        <div className="border-t border-ink-faint pt-5">
          <ContinueOnPhonePanel />
        </div>
      )}
    </AuthCard>
  );
}
