import type { BackendListingDTO } from "@/lib/api";
import {
  LISTING_BOX_OPTIONS,
  LISTING_FAULT_OPTIONS,
  LISTING_REPAIR_OPTIONS,
  MAX_SPEC_TEXT_LENGTH,
  NOT_SURE,
  specsFor,
  type ListingOrigin,
  type SpecDef,
} from "@/lib/listingSpecs";
import { categoryConfig, type ListingCategory } from "@/lib/listingCategories";

/**
 * The questions about a listing's details (E6): what the sell form and the
 * edit form share. The tables in `listingSpecs.ts` say which questions each
 * gadget gets; this file turns the seller's answers into what the API takes,
 * says which are missing, and holds the plain wording.
 *
 * Every answer starts empty (card E2). `specs` holds only what the seller
 * answered.
 */

export interface ListingDetailsState {
  origin: ListingOrigin | "";
  faults: string[];
  repairs: string[];
  inTheBox: string[];
  /** "01" to "12", or "". */
  warrantyMonth: string;
  /** "2027", or "". */
  warrantyYear: string;
  /** Answers by spec key. */
  specs: Record<string, string>;
}

export const EMPTY_DETAILS: ListingDetailsState = {
  origin: "",
  faults: [],
  repairs: [],
  inTheBox: [],
  warrantyMonth: "",
  warrantyYear: "",
  specs: {},
};

/** The answers a saved listing already has (for the edit form, or a saved draft). */
export function detailsFromListing(listing: BackendListingDTO): ListingDetailsState {
  const warranty = /^(\d{4})-(\d{2})$/.exec(listing.warrantyUntil ?? "");
  return {
    origin: listing.origin ?? "",
    faults: [...(listing.faults ?? [])],
    repairs: [...(listing.repairs ?? [])],
    inTheBox: [...(listing.inTheBox ?? [])],
    warrantyMonth: warranty ? warranty[2] : "",
    warrantyYear: warranty ? warranty[1] : "",
    specs: { ...(listing.specs ?? {}) },
  };
}

export function isApple(brand: string): boolean {
  return brand.trim().toLowerCase() === "apple";
}

/** Whether a question is asked for this brand. */
export function isAsked(def: SpecDef, brand: string): boolean {
  if (def.key === "partsMessage") return isApple(brand);
  return true;
}

/** Whether an answer is needed to publish (the same rule as the server's table). */
export function isRequired(def: SpecDef, brand: string): boolean {
  if (!def.required) return false;
  if (def.appliesTo === "apple") return isApple(brand);
  if (def.appliesTo === "not_apple") return !isApple(brand);
  return true;
}

/** Facts about what the gadget is: asked on step 1 (or the Details section). */
const HARDWARE_KEYS = new Set([
  "ram", "sim", "processor", "storageType", "screenSizeInches", "graphics", "os", "year",
  "connectivity", "sizeMm", "edition", "controllers", "cables",
]);
/** What comes with the gadget: grouped with "what's in the box". */
const INCLUDED_KEYS = new Set(["chargerIncluded", "pencilIncluded", "keyboardIncluded", "bandIncluded"]);
/** Asked in their own places. */
const SPECIAL_KEYS = new Set(["accountLock", "batteryHealth", "networkLockedTo"]);

export function hardwareSpecs(category: string, brand: string): SpecDef[] {
  return specsFor(category).filter((d) => HARDWARE_KEYS.has(d.key) && isAsked(d, brand));
}

export function includedSpecs(category: string, brand: string): SpecDef[] {
  return specsFor(category).filter((d) => INCLUDED_KEYS.has(d.key) && isAsked(d, brand));
}

/** The condition questions, in the table's order, without the specially placed ones. */
export function conditionSpecs(category: string, brand: string): SpecDef[] {
  return specsFor(category).filter(
    (d) => !HARDWARE_KEYS.has(d.key) && !INCLUDED_KEYS.has(d.key) && !SPECIAL_KEYS.has(d.key) && isAsked(d, brand)
  );
}

/** The question for a key, if the category asks it. */
export function specDef(category: string, key: string): SpecDef | undefined {
  return specsFor(category).find((d) => d.key === key);
}

/** Faults that make sense for each kind of gadget. */
export function faultOptionsFor(category: string): readonly string[] {
  const not = (...gone: string[]) => LISTING_FAULT_OPTIONS.filter((o) => !gone.includes(o));
  switch (category) {
    case "laptop":
      return not("sim_or_signal_issue", "face_or_touch_id_issue", "back_glass_cracked");
    case "wearable":
      return not("keyboard_issue", "hinge_issue", "face_or_touch_id_issue", "back_glass_cracked");
    case "gaming":
      return not("screen_cracked", "screen_marks_or_dead_pixels", "back_glass_cracked", "battery_drains_fast", "camera_issue", "sim_or_signal_issue", "face_or_touch_id_issue", "keyboard_issue", "hinge_issue");
    default:
      return not("keyboard_issue", "hinge_issue");
  }
}

export function repairOptionsFor(category: string): readonly string[] {
  if (category === "gaming") return ["none", "other"];
  if (category === "laptop") return LISTING_REPAIR_OPTIONS.filter((o) => o !== "back_glass");
  return LISTING_REPAIR_OPTIONS;
}

export function boxOptionsFor(category: string): readonly string[] {
  // The laptop's charger and the console's cables are their own questions.
  if (category === "laptop") return LISTING_BOX_OPTIONS.filter((o) => o !== "charger");
  if (category === "gaming") return LISTING_BOX_OPTIONS.filter((o) => o !== "cable");
  return LISTING_BOX_OPTIONS;
}

/** Ticks or unticks a choice in a list where "none" stands alone. */
export function toggleChoice(list: string[], value: string, on: boolean): string[] {
  if (!on) return list.filter((v) => v !== value);
  if (value === "none") return ["none"];
  return [...list.filter((v) => v !== "none"), value];
}

/** Ticks or unticks a choice in a plain list. */
export function toggleItem(list: string[], value: string, on: boolean): string[] {
  return on ? (list.includes(value) ? list : [...list, value]) : list.filter((v) => v !== value);
}

function answerIsValid(def: SpecDef, value: string): boolean {
  if (value === NOT_SURE) return def.kind === "enum" ? Boolean(def.notSure) || def.values.includes(NOT_SURE) : def.kind === "number" && Boolean(def.notSure);
  if (def.kind === "enum") return def.values.includes(value);
  if (def.kind === "text") return value.length <= MAX_SPEC_TEXT_LENGTH && !/[\r\n\t<>]/.test(value);
  const pattern = def.decimal ? /^\d{1,6}(\.\d)?$/ : /^\d{1,6}$/;
  if (!pattern.test(value)) return false;
  const n = Number(value);
  return n >= def.min && n <= def.max;
}

/** What a seller has to change when they move to another kind of gadget. */
export function detailsForCategory(details: ListingDetailsState, next: ListingCategory): ListingDetailsState {
  const specs: Record<string, string> = {};
  for (const def of specsFor(next)) {
    const value = details.specs[def.key];
    // The account question reads differently for each gadget: ask it again.
    if (value && def.key !== "accountLock" && answerIsValid(def, value)) specs[def.key] = value;
  }
  const keep = (list: string[], allowed: readonly string[]) => list.filter((v) => allowed.includes(v));
  return {
    ...details,
    specs,
    faults: keep(details.faults, faultOptionsFor(next)),
    repairs: keep(details.repairs, repairOptionsFor(next)),
    inTheBox: keep(details.inTheBox, boxOptionsFor(next)),
  };
}

/** The warranty as the API takes it ("2027-03"), or "" for none. */
export function warrantyValue(details: ListingDetailsState): string {
  return details.warrantyMonth && details.warrantyYear ? `${details.warrantyYear}-${details.warrantyMonth}` : "";
}

/**
 * Everything the form collects, as the API takes it. Questions not asked of
 * this gadget (an iPhone's parts message on a Samsung) are left out, as is
 * anything unanswered.
 */
export function detailsPayload(category: string, brand: string, details: ListingDetailsState, battery: string) {
  const specs: Record<string, string> = {};
  for (const def of specsFor(category)) {
    if (!isAsked(def, brand)) continue;
    const value = (details.specs[def.key] ?? "").trim();
    if (!value) continue;
    // A battery percentage is the listing's own field; "not shown" is the only answer kept here.
    if (def.key === "batteryHealth" && battery.trim()) continue;
    if (def.key === "networkLockedTo" && details.specs.network !== "locked") continue;
    if (answerIsValid(def, value)) specs[def.key] = value;
  }
  return {
    ...(details.origin ? { origin: details.origin } : {}),
    faults: details.faults.filter((v) => faultOptionsFor(category).includes(v)),
    repairs: details.repairs.filter((v) => repairOptionsFor(category).includes(v)),
    inTheBox: details.inTheBox.filter((v) => boxOptionsFor(category).includes(v)),
    warrantyUntil: warrantyValue(details),
    specs,
  };
}

/** Errors by field. Keys: "origin", "battery", "lock", "faults", "repairs", "warranty", and "spec.<key>". */
export type DetailErrors = Partial<Record<string, string>>;

export function detailFieldId(prefix: string, key: string): string {
  return key.startsWith("spec.") ? `${prefix}-spec-${key.slice(5)}` : `${prefix}-${key}`;
}

function missingMessage(def: SpecDef): string {
  const label = QUESTIONS[def.key]?.short ?? def.label;
  if (def.kind === "enum") return `Choose the ${label}.`;
  if (def.kind === "text") return `Enter the ${label}.`;
  return def.notSure ? `Enter the ${label}, or tick "Not sure".` : `Enter the ${label}.`;
}

/** What is missing or wrong in an answer, or nothing. `requireAnswers` is false when editing. */
function specProblem(def: SpecDef, brand: string, value: string | undefined, requireAnswers: boolean): string | undefined {
  const v = (value ?? "").trim();
  if (!v) return requireAnswers && isRequired(def, brand) ? missingMessage(def) : undefined;
  if (answerIsValid(def, v)) return undefined;
  if (def.kind === "number") {
    const label = QUESTIONS[def.key]?.short ?? def.label;
    return `Enter the ${label} as a number from ${def.min} to ${def.max}${def.decimal ? " (one decimal place at most)" : ""}.`;
  }
  return `Check the ${QUESTIONS[def.key]?.short ?? def.label}.`;
}

/** Step 1: the hardware questions. */
export function hardwareErrors(category: string, brand: string, details: ListingDetailsState, requireAnswers: boolean): DetailErrors {
  const e: DetailErrors = {};
  for (const def of hardwareSpecs(category, brand)) {
    const problem = specProblem(def, brand, details.specs[def.key], requireAnswers);
    if (problem) e[`spec.${def.key}`] = problem;
  }
  return e;
}

/** Step 2 (except the condition and notes, which the page owns). In display order. */
export function conditionErrors(
  category: string,
  brand: string,
  details: ListingDetailsState,
  battery: string,
  requireAnswers: boolean
): DetailErrors {
  const cat = categoryConfig(category as ListingCategory);
  const e: DetailErrors = {};
  if (requireAnswers && !details.origin) e.origin = "Choose where it's from.";

  const batteryText = battery.trim();
  const batteryNumber = cat.hasBattery && batteryText ? Number(batteryText) : null;
  const batterySpec = specDef(category, "batteryHealth");
  if (batteryNumber !== null && (!Number.isInteger(batteryNumber) || batteryNumber < 1 || batteryNumber > 100)) {
    e.battery = "Enter a whole number from 1 to 100.";
  } else if (requireAnswers && batterySpec && batteryNumber === null && details.specs.batteryHealth !== NOT_SURE) {
    e.battery = `Enter the battery health, or tick "Not shown on this ${cat.noun}".`;
  }

  for (const def of conditionSpecs(category, brand)) {
    const problem = specProblem(def, brand, details.specs[def.key], requireAnswers);
    if (problem) e[`spec.${def.key}`] = problem;
  }
  const networkLockedTo = specDef(category, "networkLockedTo");
  if (networkLockedTo && details.specs.network === "locked") {
    const problem = specProblem(networkLockedTo, brand, details.specs.networkLockedTo, false);
    if (problem) e["spec.networkLockedTo"] = problem;
  }

  const lock = details.specs.accountLock;
  if (!lock) {
    if (requireAnswers) e.lock = "Answer this so buyers know they can use it.";
  } else if (lock === "locked") {
    e.lock = cat.lockHelp;
  }

  for (const def of includedSpecs(category, brand)) {
    const problem = specProblem(def, brand, details.specs[def.key], requireAnswers);
    if (problem) e[`spec.${def.key}`] = problem;
  }
  if (requireAnswers && details.faults.length === 0) e.faults = 'Choose the faults it has, or "No faults".';
  if (requireAnswers && details.repairs.length === 0) e.repairs = 'Choose any repairs it has had, or "None".';
  if (Boolean(details.warrantyMonth) !== Boolean(details.warrantyYear)) {
    e.warranty = "Choose both the month and the year, or leave both empty.";
  }
  return e;
}

/** How the questions read. `short` completes "Enter the ..." and "Choose the ...". */
export interface Question {
  label: string;
  short?: string;
  hint?: string;
  unit?: string;
  placeholder?: string;
  /** A hint for one type of gadget, used instead of `hint` (where to find RAM differs). */
  hintFor?: Partial<Record<string, string>>;
}

export const QUESTIONS: Record<string, Question> = {
  ram: {
    label: "RAM",
    short: "RAM",
    unit: "GB",
    hintFor: {
      smartphone: "Settings › About phone.",
      tablet: "Settings › About tablet.",
      laptop: "Windows: Settings › System › About. Mac: Apple menu › About This Mac.",
    },
  },
  sim: { label: "SIM", short: "SIM type" },
  processor: { label: "Processor", short: "processor", placeholder: "e.g. Intel Core i5, Apple M2" },
  storageType: { label: "Storage type", short: "storage type" },
  screenSizeInches: { label: "Screen size", short: "screen size", unit: "inches", hint: "e.g. 13.3 or 15.6" },
  graphics: { label: "Graphics", short: "graphics", placeholder: "e.g. Intel Iris Xe, RTX 3050" },
  os: { label: "Operating system", short: "operating system" },
  year: { label: "Year it was made", short: "year", hint: "e.g. 2021" },
  connectivity: { label: "Connectivity", short: "connectivity" },
  sizeMm: { label: "Case size", short: "case size", unit: "mm", hint: "e.g. 41 or 45" },
  edition: { label: "Edition", short: "edition", placeholder: "e.g. Disc edition, Digital edition" },
  controllers: { label: "Controllers included", short: "number of controllers" },
  cables: { label: "Cables included", short: "cables answer" },
  screen: { label: "Screen", short: "screen condition" },
  biometrics: { label: "Face ID, Touch ID or fingerprint", short: "Face ID or fingerprint answer" },
  network: { label: "Network lock", short: "network lock answer" },
  networkLockedTo: { label: "Which network is it locked to?", short: "network", placeholder: "e.g. MTN, Airtel" },
  partsMessage: {
    label: "Which parts show an “unknown part” message?",
    short: "parts message answer",
    hint: "Settings › General › About, or Settings › Battery. It appears after a screen, battery or camera swap.",
  },
  keyboard: { label: "Keyboard", short: "keyboard condition" },
  keyboardLayout: { label: "Keyboard layout", short: "keyboard layout" },
  batteryCycles: {
    label: "Battery cycle count",
    short: "battery cycle count",
    hint: "Mac: System Information › Power. Windows: run powercfg /batteryreport.",
  },
  batteryHours: { label: "Battery life", short: "battery life", unit: "hours", hint: "About how long it lasts on a charge." },
  onlineBan: { label: "Is it banned from playing online?", short: "online ban answer" },
  chargerIncluded: { label: "Charger included", short: "charger answer" },
  pencilIncluded: { label: "Pencil included", short: "pencil answer" },
  keyboardIncluded: { label: "Keyboard included", short: "keyboard answer" },
  bandIncluded: { label: "Watch band included", short: "band answer" },
};

export const OPTION_LABELS: Record<string, string> = {
  not_sure: "Not sure",
  yes: "Yes",
  no: "No",
};

/** Answer labels that belong to one question (the same word can mean different things elsewhere). */
export const SPEC_OPTION_LABELS: Record<string, Record<string, string>> = {
  sim: { single: "Single SIM", dual: "Dual SIM", esim: "eSIM" },
  storageType: { ssd: "SSD", hdd: "HDD", ssd_and_hdd: "SSD and HDD" },
  os: { macos: "macOS", windows: "Windows", linux: "Linux", chromeos: "ChromeOS", none: "None installed" },
  connectivity: {
    wifi_only: "Wi-Fi only",
    wifi_and_cellular: "Wi-Fi and cellular",
    gps: "GPS only",
    gps_and_cellular: "GPS and cellular",
  },
  cables: { all: "All of them", some: "Some", none: "None" },
  screen: { no_marks: "No marks", light_scratches: "Light scratches", cracked: "Cracked", replaced: "Replaced" },
  biometrics: {
    works: "Works",
    not_working: "Doesn't work",
    not_on_this_phone: "Not on this phone",
    not_on_this_tablet: "Not on this tablet",
  },
  network: { unlocked: "Unlocked", locked: "Locked to one network" },
  partsMessage: {
    none: "None",
    screen: "Screen",
    battery: "Battery",
    camera: "Camera",
    several: "More than one",
  },
  keyboard: { all_keys_work: "All keys work", some_keys_faulty: "Some keys don't work" },
  keyboardLayout: { us: "US", uk: "UK", other: "Other" },
  onlineBan: { no: "No", yes: "Yes" },
};

export function optionLabel(key: string, value: string): string {
  return SPEC_OPTION_LABELS[key]?.[value] ?? OPTION_LABELS[value] ?? value;
}

export const ORIGIN_CHOICES: { id: ListingOrigin; title: string; description: string }[] = [
  { id: "new_sealed", title: "New, sealed", description: "Still in the maker's seal" },
  { id: "open_box", title: "Open box", description: "Opened, but never or hardly used" },
  { id: "foreign_used", title: "Foreign used (tokunbo)", description: "Used abroad, then brought in" },
  { id: "nigerian_used", title: "Nigerian used", description: "Bought and used in Nigeria" },
];

export const FAULT_LABELS: Record<string, string> = {
  none: "No faults",
  screen_cracked: "Cracked screen",
  screen_marks_or_dead_pixels: "Screen marks or dead pixels",
  back_glass_cracked: "Cracked back glass",
  body_dents: "Dents or a bent body",
  battery_drains_fast: "Battery drains fast",
  camera_issue: "Camera problem",
  speaker_or_mic_issue: "Speaker or microphone problem",
  charging_port_issue: "Charging port problem",
  buttons_issue: "Button problem",
  wifi_or_bluetooth_issue: "Wi-Fi or Bluetooth problem",
  sim_or_signal_issue: "SIM or signal problem",
  face_or_touch_id_issue: "Face ID or Touch ID problem",
  keyboard_issue: "Keyboard problem",
  hinge_issue: "Hinge problem",
  overheating: "Overheats",
  other: "Something else (say what in the notes)",
};

export const REPAIR_LABELS: Record<string, string> = {
  none: "None, never repaired",
  screen: "Screen replaced",
  battery: "Battery replaced",
  back_glass: "Back glass replaced",
  other: "Something else (say what in the notes)",
};

export const BOX_LABELS: Record<string, string> = {
  box: "Original box",
  charger: "Charger",
  cable: "Cable",
  receipt: "Receipt",
  case: "Case",
  other: "Something else",
};

export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Years a warranty can end in: this year and the next five, plus a saved one outside that. */
export function warrantyYears(saved: string): string[] {
  const now = new Date().getFullYear();
  const years = Array.from({ length: 6 }, (_, i) => String(now + i));
  return saved && !years.includes(saved) ? [saved, ...years] : years;
}
