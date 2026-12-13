import Link from "next/link";
import { HomeSection, LINK_LABEL, SectionHeading, STANDALONE_LINK } from "./parts";
import { FEE_BANDS, FEE_EXAMPLE, HEADINGS } from "./homeContent";

/** Fees: the three bands and one worked example (lib/escrowFees.ts), linking to /pricing. */
export function FeesSection() {
  return (
    <HomeSection id="fees">
      <div className="grid items-start gap-12 lg:grid-cols-2 lg:gap-20">
        <div>
          <SectionHeading id="fees">{HEADINGS.fees}</SectionHeading>
          <p className="mt-6 max-w-md text-base leading-relaxed text-ink-medium sm:text-lg">{FEE_EXAMPLE.intro}</p>
          <dl className="mt-10 border-t border-ink-faint">
            {FEE_BANDS.map((band) => (
              <div key={band.label} className="flex items-baseline justify-between gap-6 border-b border-ink-faint py-4">
                <dt className="text-ink-medium">{band.label}</dt>
                <dd className="font-primary text-xl font-semibold tabular-nums tracking-[-0.02em] text-ink">{band.rate}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6">
            <Link href={FEE_EXAMPLE.more.href} className={STANDALONE_LINK}>
              <span className={LINK_LABEL}>{FEE_EXAMPLE.more.label}</span>
            </Link>
          </p>
        </div>

        <div className="rounded-card border border-ink-faint bg-surface p-6 sm:p-10">
          <h3 className="font-primary text-2xl font-semibold tracking-[-0.03em] text-ink">{FEE_EXAMPLE.heading}</h3>
          <dl className="mt-8">
            {FEE_EXAMPLE.rows.map((row) => (
              <div key={row.label} className="flex items-baseline justify-between gap-6 py-2.5">
                <dt className="text-ink-medium">{row.label}</dt>
                <dd className="tabular-nums text-ink">{row.value}</dd>
              </div>
            ))}
            <div className="mt-3 flex items-baseline justify-between gap-6 border-t border-ink pt-5">
              <dt className="font-semibold text-ink">{FEE_EXAMPLE.total.label}</dt>
              <dd className="font-primary text-2xl font-semibold tabular-nums tracking-[-0.02em] text-ink">
                {FEE_EXAMPLE.total.value}
              </dd>
            </div>
            <div className="mt-4 flex items-baseline justify-between gap-6 rounded-ui bg-surface-muted px-4 py-3">
              <dt className="text-ink">{FEE_EXAMPLE.seller.label}</dt>
              <dd className="font-semibold tabular-nums text-ink">{FEE_EXAMPLE.seller.value}</dd>
            </div>
          </dl>
        </div>
      </div>
    </HomeSection>
  );
}
