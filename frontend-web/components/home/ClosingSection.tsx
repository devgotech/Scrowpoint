import { CtaPair } from "./CtaPair";
import { HomeSection, SectionHeading } from "./parts";
import { CLOSE_LEAD, HEADINGS } from "./homeContent";

/** The closing call to action: both ways in again. */
export function ClosingSection() {
  return (
    <HomeSection id="close" className="py-28 text-center sm:py-40">
      <SectionHeading id="close" lead={CLOSE_LEAD} className="mx-auto max-w-4xl leading-[1.02] tracking-[-0.045em] sm:text-6xl">
        {HEADINGS.close}
      </SectionHeading>
      <CtaPair className="mt-12 sm:justify-center" />
    </HomeSection>
  );
}
