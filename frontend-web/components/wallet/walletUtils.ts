import type { BusinessType, PayoutAccountDTO, PayoutDTO } from "@/lib/api";

/** Banks a seller can be paid into, with the short name we show in sentences. Matches the server's list. */
export const NIGERIAN_BANKS: { code: string; name: string; short: string }[] = [
  { code: "044", name: "Access Bank", short: "Access Bank" },
  { code: "050", name: "Ecobank Nigeria", short: "Ecobank" },
  { code: "070", name: "Fidelity Bank", short: "Fidelity" },
  { code: "011", name: "First Bank of Nigeria", short: "First Bank" },
  { code: "214", name: "First City Monument Bank (FCMB)", short: "FCMB" },
  { code: "058", name: "Guaranty Trust Bank (GTBank)", short: "GTBank" },
  { code: "090267", name: "Kuda Microfinance Bank", short: "Kuda" },
  { code: "50515", name: "Moniepoint MFB", short: "Moniepoint" },
  { code: "999992", name: "OPay", short: "Opay" },
  { code: "232", name: "Sterling Bank", short: "Sterling" },
  { code: "033", name: "United Bank for Africa (UBA)", short: "UBA" },
  { code: "035", name: "Wema Bank", short: "Wema" },
  { code: "057", name: "Zenith Bank", short: "Zenith" },
];

// CAC business types, in the words on a CAC certificate.
export const BUSINESS_TYPES: { value: BusinessType; label: string; prefix: string }[] = [
  { value: "bn", label: "Business name (BN)", prefix: "BN" },
  { value: "co", label: "Limited company (RC)", prefix: "RC" },
  { value: "it", label: "Incorporated trustees (IT)", prefix: "IT" },
];
export const businessPrefix = (type: BusinessType) => BUSINESS_TYPES.find((t) => t.value === type)?.prefix ?? "";

export const naira = (n: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(n);

export const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }) : "";

export const shortOrder = (id?: string) => (id ? `#${id.slice(0, 8).toUpperCase()}` : "");

/**
 * "GTBank ••1234". `banks` is the full list from GET /api/banks (useBanks),
 * used for banks outside the built-in 13.
 */
export function accountLabel(a: PayoutAccountDTO, banks?: { code: string; name: string }[]): string {
  const bank =
    NIGERIAN_BANKS.find((b) => b.code === a.bankCode)?.short ??
    (a.bankCode ? banks?.find((b) => b.code === a.bankCode)?.name : undefined) ??
    a.bankName ??
    a.maskedDetails.replace(/\s*•+\s*\d+\s*$/, "");
  return a.accountNumberLast4 ? `${bank} ••${a.accountNumberLast4}` : bank;
}

/** Payouts may only go to an account whose name matches, or an admin approved. */
export const isConfirmed = (a: PayoutAccountDTO) => a.nameMatchStatus === "matched" || a.nameMatchStatus === "approved";

/**
 * The account the next payout goes to, chosen the way the server does:
 * the default if its name is confirmed, otherwise the first confirmed one.
 */
export function payoutAccount(accounts: PayoutAccountDTO[]): PayoutAccountDTO | null {
  const usable = accounts.filter(isConfirmed);
  return usable.find((a) => a.isDefault) ?? usable[0] ?? null;
}

/** Where payouts go after `removing` is removed: the newest other confirmed account (as the server picks). */
export function nextDefaultAfterRemoving(accounts: PayoutAccountDTO[], removing: PayoutAccountDTO): PayoutAccountDTO | null {
  return (
    accounts
      .filter((a) => a.id !== removing.id && isConfirmed(a))
      .sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime())[0] ?? null
  );
}

export type MatchTone = "good" | "wait" | "bad";

/** What each account's name check means for the seller. */
export function matchLabel(a: PayoutAccountDTO): { label: string; tone: MatchTone } {
  const status = a.nameMatchStatus ?? "";
  const business = a.accountType === "business";
  switch (status) {
    case "matched":
      return { label: business ? "Name matches your business" : "Name matches your ID", tone: "good" };
    case "approved":
      return { label: "Approved by Scrowpoint", tone: "good" };
    case "rejected":
      return { label: "Rejected. Use an account in your name", tone: "bad" };
    default:
      return {
        label: business
          ? "Name doesn't match your business. Waiting for review"
          : "Name doesn't match your ID. Waiting for review",
        tone: "wait",
      };
  }
}

/** What each payout status means for the seller. */
export const PAYOUT_LABELS: Record<PayoutDTO["status"], { label: string; tone: string }> = {
  completed: { label: "Paid", tone: "text-trust-strong bg-trust/15 border-trust/30" },
  processing: { label: "Sending", tone: "text-ink/75 bg-surface-muted border-ink-faint" },
  pending: { label: "Sending soon", tone: "text-ink/75 bg-surface-muted border-ink-faint" },
  held: { label: "Waiting on you", tone: "text-state-warning-strong bg-state-warning/15 border-state-warning/40" },
  failed: { label: "Didn't go through", tone: "text-state-error-strong bg-state-error/10 border-state-error/30" },
};

/** A section's data: still loading, failed, or here. */
export type Loadable<T> = { state: "loading" } | { state: "error" } | { state: "ready"; data: T };
