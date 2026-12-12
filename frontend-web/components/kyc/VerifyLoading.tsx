import { AuthCard, AuthHeading } from "@/components/auth/AuthCard";
import { Button } from "@/components/ui/button";
import { VERIFY_COPY } from "@/components/kyc/verifyContent";

const COPY = VERIFY_COPY.loading;

/**
 * Before the first status reply: the heading and quiet placeholders, so a
 * fresh account never flashes "We're checking your ID" and a verified one
 * never flashes the start form. If the reply doesn't come, says so plainly.
 */
export function VerifyLoading({ unreachable, onRetry }: { unreachable: boolean; onRetry: () => void }) {
  return (
    <AuthCard>
      <AuthHeading title={COPY.title} />
      {unreachable ? (
        <div className="flex flex-col gap-4">
          <p className="font-secondary text-base text-ink">{COPY.unreachable}</p>
          <Button variant="secondary" block onClick={onRetry}>
            {COPY.retry}
          </Button>
        </div>
      ) : (
        <div aria-busy="true" className="flex flex-col gap-3">
          <span className="sr-only">{COPY.label}</span>
          <div aria-hidden="true" className="h-4 w-full rounded-ui bg-surface-muted motion-safe:animate-pulse" />
          <div aria-hidden="true" className="h-4 w-2/3 rounded-ui bg-surface-muted motion-safe:animate-pulse" />
          <div aria-hidden="true" className="mt-3 h-13 w-full rounded-control bg-surface-muted motion-safe:animate-pulse" />
        </div>
      )}
    </AuthCard>
  );
}
