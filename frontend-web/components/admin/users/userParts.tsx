import type { AdminUserSummaryDTO } from "@/lib/api";
import { pillClass, type PillTone } from "@/components/admin/list/format";

export const KYC_LABELS: Record<string, string> = {
  approved: "ID verified",
  pending: "ID check pending",
  manual_review_required: "ID in review",
  rejected: "ID rejected",
};

const KYC_SHORT: Record<string, { label: string; tone: PillTone }> = {
  approved: { label: "Verified", tone: "good" },
  pending: { label: "Pending", tone: "muted" },
  manual_review_required: { label: "In review", tone: "warn" },
  rejected: { label: "Rejected", tone: "bad" },
};

export const ROLE_LABELS: Record<string, string> = { buyer: "Buyer", seller: "Seller" };

export const roleLabel = (role: string) => ROLE_LABELS[role] ?? role;

/** The ID column: a pill once a check exists, plain words before. */
export function IdBadge({ status }: { status: string }) {
  const kyc = KYC_SHORT[status];
  if (!kyc) return <span className="text-ink/65">Not verified</span>;
  return <span className={pillClass(kyc.tone)}>{kyc.label}</span>;
}

export function StatusBadge({ user }: { user: AdminUserSummaryDTO }) {
  return user.isSuspended ? <span className={pillClass("bad")}>Suspended</span> : <span className="text-ink/65">Active</span>;
}

/** Role, ID and status together, for cards and the detail pane. */
export function UserBadges({ user }: { user: AdminUserSummaryDTO }) {
  return (
    <>
      <span className={pillClass("neutral")}>{roleLabel(user.role)}</span>
      {user.kycStatus === "approved" && <span className={pillClass("good")}>ID verified</span>}
      {user.isSuspended && <span className={pillClass("bad")}>Suspended</span>}
    </>
  );
}
