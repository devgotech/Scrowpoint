import { HomeSection, SectionHeading } from "@/components/home/parts";
import { FEE_TABLE } from "./pricingContent";

/**
 * The escrow fee bands (lib/escrowFees.ts ESCROW_FEE_BANDS, labelled as the
 * home page labels them), that sellers pay no fee, and Paystack's fee.
 */
export function FeeTable() {
  return (
    <HomeSection id="fees">
      <div className="grid items-start gap-12 lg:grid-cols-2 lg:gap-20">
        <div>
          <SectionHeading id="fees">{FEE_TABLE.heading}</SectionHeading>
          <p className="mt-6 max-w-md text-base leading-relaxed text-ink-medium sm:text-lg">{FEE_TABLE.intro}</p>
        </div>

        <div>
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-ink">
                <th scope="col" className="pb-3 text-sm font-medium text-ink-medium">
                  {FEE_TABLE.columns.price}
                </th>
                <th scope="col" className="pb-3 text-right text-sm font-medium text-ink-medium">
                  {FEE_TABLE.columns.rate}
                </th>
              </tr>
            </thead>
            <tbody>
              {FEE_TABLE.bands.map((band) => (
                <tr key={band.label} className="border-b border-ink-faint">
                  <th scope="row" className="py-4 font-normal text-ink">
                    {band.label}
                  </th>
                  <td className="py-4 text-right font-primary text-xl font-semibold tabular-nums tracking-[-0.02em] text-ink">
                    {band.rate}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-8 rounded-ui bg-surface-muted px-5 py-4">
            <h3 className="font-semibold text-ink">{FEE_TABLE.sellers.title}</h3>
            <p className="mt-1 leading-relaxed text-ink-medium">{FEE_TABLE.sellers.body}</p>
          </div>

          <div className="mt-6 px-5">
            <h3 className="font-semibold text-ink">{FEE_TABLE.paystack.title}</h3>
            <p className="mt-1 leading-relaxed text-ink-medium">{FEE_TABLE.paystack.body}</p>
          </div>
        </div>
      </div>
    </HomeSection>
  );
}
