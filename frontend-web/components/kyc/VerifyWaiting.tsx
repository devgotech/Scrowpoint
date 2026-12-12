import { AuthCard, AuthHeading } from "@/components/auth/AuthCard";
import { VERIFY_COPY } from "@/components/kyc/verifyContent";

const COPY = VERIFY_COPY.waiting;

/**
 * The check is with Smile ID or with our team. No spinner and no refresh
 * button: the page polls by itself and stops once there's a result.
 */
export function VerifyWaiting({ inReview }: { inReview: boolean }) {
  return (
    <AuthCard>
      <AuthHeading title={COPY.title} description={inReview ? COPY.bodyInReview : COPY.body} />
      <p className="font-secondary text-base text-ink">{COPY.leave}</p>
      <p className="rounded-ui border border-ink-faint bg-paper px-3 py-2.5 font-secondary text-sm text-ink-medium">
        {COPY.locked}
      </p>
    </AuthCard>
  );
}
