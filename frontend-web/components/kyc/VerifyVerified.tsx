import { ArrowRight } from "lucide-react";
import { AuthCard, AuthHeading } from "@/components/auth/AuthCard";
import { Button } from "@/components/ui/button";
import { VERIFY_COPY } from "@/components/kyc/verifyContent";

const COPY = VERIFY_COPY.verified;

/** Where the button goes: the page they came from, posting a gadget, or the marketplace. */
export type VerifiedNext = "next" | "seller" | "other";

/**
 * Done. Until the account has loaded (`ready`), only the heading shows, so a
 * seller never flashes the marketplace button. On a phone opened from the QR code there's nowhere to go: the person
 * carries on at their computer, so no button and no redirect.
 */
export function VerifyVerified({
  isPhoneHandoff,
  ready,
  next,
  onContinue,
}: {
  isPhoneHandoff: boolean;
  ready: boolean;
  next: VerifiedNext;
  onContinue: () => void;
}) {
  if (isPhoneHandoff) {
    return (
      <AuthCard>
        <AuthHeading title={COPY.title} description={COPY.phoneDone} />
      </AuthCard>
    );
  }
  if (!ready) {
    return (
      <AuthCard>
        <AuthHeading title={COPY.title} />
      </AuthCard>
    );
  }
  const label = next === "next" ? COPY.toNext : next === "seller" ? COPY.toPost : COPY.toMarket;
  return (
    <AuthCard>
      <AuthHeading title={COPY.title} description={next === "seller" ? COPY.seller : COPY.other} />
      <Button size="lg" block trailingIcon={<ArrowRight aria-hidden="true" />} onClick={onContinue}>
        {label}
      </Button>
    </AuthCard>
  );
}
