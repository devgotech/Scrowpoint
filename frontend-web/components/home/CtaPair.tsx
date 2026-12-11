import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { HERO } from "./homeContent";
import { PRESS_STEP } from "./parts";

/**
 * The page's two ways in, for buyers and sellers, used in the hero and the
 * closing section. Same size and width so neither side reads as secondary;
 * full width and stacked on a phone. ButtonLink brings the focus ring; the
 * buttons step up on hover and press down on click (PRESS_STEP).
 */
export function CtaPair({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col gap-3 sm:flex-row", className)}>
      <ButtonLink href={HERO.browse.href} size="lg" className={cn("sm:min-w-52", PRESS_STEP)}>
        {HERO.browse.label}
      </ButtonLink>
      <ButtonLink href={HERO.sell.href} size="lg" variant="secondary" className={cn("sm:min-w-52", PRESS_STEP)}>
        {HERO.sell.label}
      </ButtonLink>
    </div>
  );
}
