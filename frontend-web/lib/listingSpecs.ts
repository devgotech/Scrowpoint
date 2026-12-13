/**
 * The details a seller gives about a gadget (E6, context_docs/18_listing_details.md):
 * where it's from, faults, repairs, what's in the box, and a few answers per
 * type of gadget ("specs").
 *
 * KEEP IN STEP WITH core-backend/internal/services/listing_specs.go: the two
 * tables must list the same keys, values, limits and required flags. The
 * server is the one that checks; this file lets the forms offer the same
 * choices. Categories are the sell form's ids (see listingCategories.ts).
 *
 * Storage, battery percentage, IMEI or serial, colour and condition have their
 * own listing fields and are not repeated here.
 */

export const NOT_SURE = "not_sure";

export const LISTING_ORIGINS = ["new_sealed", "open_box", "foreign_used", "nigerian_used"] as const;
export type ListingOrigin = (typeof LISTING_ORIGINS)[number];

/** "none" means no faults and can't be combined with the others. */
export const LISTING_FAULT_OPTIONS = [
  "none", "screen_cracked", "screen_marks_or_dead_pixels", "back_glass_cracked", "body_dents",
  "battery_drains_fast", "camera_issue", "speaker_or_mic_issue", "charging_port_issue",
  "buttons_issue", "wifi_or_bluetooth_issue", "sim_or_signal_issue", "face_or_touch_id_issue",
  "keyboard_issue", "hinge_issue", "overheating", "other",
] as const;

/** "none" means never repaired and can't be combined with the others. */
export const LISTING_REPAIR_OPTIONS = ["none", "screen", "battery", "back_glass", "other"] as const;

export const LISTING_BOX_OPTIONS = ["box", "charger", "cable", "receipt", "case", "other"] as const;

/** Limits the server enforces. */
export const MAX_SPEC_TEXT_LENGTH = 60;
export const MAX_SPEC_KEYS = 20;
export const MAX_LIST_ITEMS = 12;

export type SpecDef =
  | { key: string; label: string; kind: "enum"; values: readonly string[]; notSure?: boolean; required?: boolean; appliesTo?: SpecAppliesTo }
  | { key: string; label: string; kind: "number"; min: number; max: number; decimal?: boolean; notSure?: boolean; required?: boolean; appliesTo?: SpecAppliesTo }
  | { key: string; label: string; kind: "text"; required?: boolean; appliesTo?: SpecAppliesTo };

/** "apple" or "not_apple": required only for those brands. */
export type SpecAppliesTo = "apple" | "not_apple";

const YES_NO = ["yes", "no"] as const;
const SCREEN = ["no_marks", "light_scratches", "cracked", "replaced"] as const;

/** The battery percentage is the listing's own batteryHealth field; "not_sure" here means the gadget shows no figure. */
const BATTERY_HEALTH: SpecDef = {
  key: "batteryHealth", label: "battery health", kind: "enum", values: [NOT_SURE], required: true,
};

/** Category id (as on the sell form) to its questions. */
export const LISTING_SPECS: Record<string, SpecDef[]> = {
  smartphone: [
    { key: "ram", label: "RAM", kind: "number", min: 1, max: 64, notSure: true, required: true, appliesTo: "not_apple" },
    { key: "screen", label: "screen", kind: "enum", values: SCREEN, required: true },
    { key: "biometrics", label: "Face ID, Touch ID or fingerprint", kind: "enum", values: ["works", "not_working", "not_on_this_phone"], required: true },
    { key: "accountLock", label: "iCloud or Google account lock", kind: "enum", values: ["signed_out", "locked"], required: true },
    { key: "network", label: "network lock", kind: "enum", values: ["unlocked", "locked"], notSure: true, required: true },
    { key: "networkLockedTo", label: "network it is locked to", kind: "text" },
    { key: "sim", label: "SIM", kind: "enum", values: ["single", "dual", "esim"] },
    { key: "partsMessage", label: "iPhone parts message", kind: "enum", values: ["none", "screen", "battery", "camera", "several"], notSure: true, required: true, appliesTo: "apple" },
    BATTERY_HEALTH,
  ],
  laptop: [
    { key: "processor", label: "processor", kind: "text", required: true },
    { key: "ram", label: "RAM", kind: "number", min: 2, max: 128, required: true },
    { key: "storageType", label: "storage type", kind: "enum", values: ["ssd", "hdd", "ssd_and_hdd"], notSure: true, required: true },
    { key: "screenSizeInches", label: "screen size", kind: "number", min: 7, max: 25, decimal: true, required: true },
    { key: "graphics", label: "graphics", kind: "text" },
    { key: "batteryCycles", label: "battery cycle count", kind: "number", min: 0, max: 5000, notSure: true, required: true },
    { key: "batteryHours", label: "battery hours", kind: "number", min: 0, max: 30, decimal: true, notSure: true },
    { key: "keyboard", label: "keyboard", kind: "enum", values: ["all_keys_work", "some_keys_faulty"], required: true },
    { key: "keyboardLayout", label: "keyboard layout", kind: "enum", values: ["us", "uk", "other"], notSure: true },
    { key: "chargerIncluded", label: "charger included", kind: "enum", values: YES_NO, required: true },
    { key: "os", label: "operating system", kind: "enum", values: ["macos", "windows", "linux", "chromeos", "none"], required: true },
    { key: "accountLock", label: "Apple ID or activation lock", kind: "enum", values: ["signed_out", "not_applicable", "locked"], required: true },
    { key: "year", label: "year", kind: "number", min: 1990, max: 2035, notSure: true },
  ],
  tablet: [
    { key: "ram", label: "RAM", kind: "number", min: 1, max: 64, notSure: true, required: true, appliesTo: "not_apple" },
    { key: "screen", label: "screen", kind: "enum", values: SCREEN, required: true },
    { key: "biometrics", label: "Face ID, Touch ID or fingerprint", kind: "enum", values: ["works", "not_working", "not_on_this_tablet"], required: true },
    { key: "accountLock", label: "iCloud or Google account lock", kind: "enum", values: ["signed_out", "locked"], required: true },
    { key: "connectivity", label: "Wi-Fi or cellular", kind: "enum", values: ["wifi_only", "wifi_and_cellular"], required: true },
    { key: "network", label: "network lock", kind: "enum", values: ["unlocked", "locked"], notSure: true },
    { key: "networkLockedTo", label: "network it is locked to", kind: "text" },
    { key: "pencilIncluded", label: "pencil included", kind: "enum", values: YES_NO },
    { key: "keyboardIncluded", label: "keyboard included", kind: "enum", values: YES_NO },
    BATTERY_HEALTH,
  ],
  wearable: [
    { key: "sizeMm", label: "case size in mm", kind: "number", min: 20, max: 60, required: true },
    { key: "connectivity", label: "GPS or cellular", kind: "enum", values: ["gps", "gps_and_cellular"], required: true },
    { key: "bandIncluded", label: "band included", kind: "enum", values: YES_NO, required: true },
    { key: "accountLock", label: "paired to the owner's phone (activation lock)", kind: "enum", values: ["signed_out", "locked"], required: true },
    { key: "screen", label: "screen", kind: "enum", values: SCREEN },
    BATTERY_HEALTH,
  ],
  gaming: [
    { key: "edition", label: "model and edition", kind: "text", required: true },
    { key: "controllers", label: "controllers included", kind: "number", min: 0, max: 8, required: true },
    { key: "accountLock", label: "account removed", kind: "enum", values: ["signed_out", "locked"], required: true },
    { key: "onlineBan", label: "banned from playing online", kind: "enum", values: ["no", "yes"], notSure: true, required: true },
    { key: "cables", label: "cables included", kind: "enum", values: ["all", "some", "none"], required: true },
  ],
};

/** The questions for a category; empty for one with none. */
export function specsFor(category: string): SpecDef[] {
  return LISTING_SPECS[category] ?? [];
}
