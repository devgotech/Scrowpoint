import { REPORT_CATEGORIES, type AdminReportDTO, type ReportAction } from "@/lib/api";

/** Words for the reports queue and its detail pane. */

export const CATEGORY_LABELS = Object.fromEntries(REPORT_CATEGORIES.map((c) => [c.value, c.label])) as Record<string, string>;

export const OUTCOME_LABELS: Record<string, string> = {
  dismissed: "Dismissed",
  listing_removed: "Listing taken down",
  user_suspended: "Account suspended",
  resolved: "Resolved",
  review_hidden: "Review hidden",
};

export const TARGET_LABELS: Record<string, string> = { listing: "Listing", user: "Account", review: "Review" };

export const LISTING_STATUS: Record<string, string> = {
  live: "On sale",
  locked: "In an open order",
  sold: "Sold",
  removed: "Off the marketplace",
  draft: "Draft",
};

/** What each action does, shown before the admin confirms. */
export const ACTIONS: Record<ReportAction, { label: string; confirm: (r: AdminReportDTO) => string }> = {
  dismiss: {
    label: "Dismiss",
    confirm: () => "Dismiss this report? The reporter is told it was reviewed.",
  },
  resolve: {
    label: "Mark resolved",
    confirm: () => "Mark this report resolved without taking anything down? The reporter is told it was reviewed.",
  },
  remove_listing: {
    label: "Take down listing",
    confirm: (r) =>
      `Take down "${r.targetName}"? It leaves the marketplace for good and ${r.targetUserName || "the seller"} is emailed your notes as the reason. Every open report on this listing closes.`,
  },
  hide_review: {
    label: "Hide review",
    confirm: (r) =>
      `Hide the comment on ${r.targetUserName || "the buyer"}'s review (and the seller's answer)? Its stars still count towards the seller's rating. Every open report on this review closes.`,
  },
  suspend_user: {
    label: "Suspend account",
    confirm: (r) =>
      r.targetUserSuspended
        ? `${r.targetUserName || "This account"} is already suspended. Close every open report about them?`
        : `Suspend ${r.targetUserName || "this account"}? They're signed out at once, their listings leave the marketplace, and they're emailed your notes as the reason. Every open report about them closes.`,
  },
};
