import { RotateCcw } from "lucide-react";
import { AuthCard, AuthHeading } from "@/components/auth/AuthCard";
import { Button } from "@/components/ui/button";
import { VERIFY_COPY } from "@/components/kyc/verifyContent";

const COPY = VERIFY_COPY.failed;

/**
 * The check said no. The provider's reason isn't shown (it's vendor text);
 * three tips cover what usually goes wrong, then one way forward.
 */
export function VerifyFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <AuthCard>
      <AuthHeading title={COPY.title} description={COPY.lead} />
      <ul className="flex list-disc flex-col gap-2 pl-5 font-secondary text-base text-ink marker:text-ink-medium">
        {COPY.tips.map((tip) => (
          <li key={tip}>{tip}</li>
        ))}
      </ul>
      <Button size="lg" block leadingIcon={<RotateCcw aria-hidden="true" />} onClick={onRetry}>
        {COPY.action}
      </Button>
    </AuthCard>
  );
}
