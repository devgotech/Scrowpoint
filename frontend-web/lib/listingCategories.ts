/**
 * What the sell form asks for each kind of gadget: brands, storage sizes,
 * where to find the IMEI or serial, whether it has a battery to report, and
 * which account lock must be off before it can be sold.
 *
 * Brand and storage are free text on the server, so these lists only shape
 * the form; "Other" lets a seller type a brand that isn't listed.
 */

export type ListingCategory = "smartphone" | "laptop" | "tablet" | "wearable" | "gaming";

export interface CategoryConfig {
  id: ListingCategory;
  label: string;
  /** "phone", "laptop": used in sentences. */
  noun: string;
  brands: string[];
  storages: string[];
  modelExample: string;
  colorExample: string;
  numberLabel: string;
  numberHint: string;
  /** Phones must give a 15-digit IMEI; everything else a serial (or IMEI). */
  needsImei: boolean;
  /** Whether a battery health figure makes sense. */
  hasBattery: boolean;
  batteryHint: string;
  lockQuestion: string;
  lockYes: string;
  lockNo: string;
  lockHelp: string;
}

export const OTHER_BRAND = "__other";

export const CATEGORIES: CategoryConfig[] = [
  {
    id: "smartphone",
    label: "Phone",
    noun: "phone",
    brands: ["Apple", "Samsung", "Tecno", "Infinix", "itel", "Xiaomi", "Redmi", "Oppo", "Vivo", "Realme", "Google", "OnePlus", "Nokia", "Huawei", "Motorola"],
    storages: ["32GB", "64GB", "128GB", "256GB", "512GB", "1TB"],
    modelExample: "e.g. iPhone 13 Pro, Galaxy A54, Camon 20",
    colorExample: "e.g. Sierra Blue",
    numberLabel: "IMEI",
    numberHint: "Dial *#06# to see it. A dual-SIM phone has two; either one works.",
    needsImei: true,
    hasBattery: true,
    batteryHint: "iPhone: Settings › Battery › Battery Health. Leave it empty if your phone doesn't show it.",
    lockQuestion: "Is it signed out of iCloud or Google?",
    lockYes: "Yes, signed out",
    lockNo: "No, still signed in",
    lockHelp: "Sign out of iCloud or your Google account and reset the phone before listing it. A locked phone can't be sold on Scrowpoint.",
  },
  {
    id: "laptop",
    label: "Laptop",
    noun: "laptop",
    brands: ["Apple", "HP", "Dell", "Lenovo", "Asus", "Acer", "Microsoft", "MSI", "Samsung", "Huawei", "Razer"],
    storages: ["128GB", "256GB", "512GB", "1TB", "2TB", "4TB"],
    modelExample: "e.g. MacBook Air M2 13-inch, EliteBook 840 G8",
    colorExample: "e.g. Space Grey",
    numberLabel: "Serial number",
    numberHint: "On the sticker underneath, or in the system settings. Dell calls it the Service Tag.",
    needsImei: false,
    hasBattery: true,
    batteryHint: "Mac: System Settings › Battery › Battery Health. Leave it empty if you don't know.",
    lockQuestion: "Is it signed out of your Apple ID or Microsoft account?",
    lockYes: "Yes, signed out",
    lockNo: "No, still signed in",
    lockHelp: "Turn off Find My, sign out of your account and remove any company management before listing it. A locked laptop can't be sold on Scrowpoint.",
  },
  {
    id: "tablet",
    label: "Tablet",
    noun: "tablet",
    brands: ["Apple", "Samsung", "Lenovo", "Xiaomi", "Huawei", "Microsoft", "Amazon", "Tecno", "Oppo"],
    storages: ["32GB", "64GB", "128GB", "256GB", "512GB", "1TB", "2TB"],
    modelExample: "e.g. iPad Air 5th gen, Galaxy Tab S9",
    colorExample: "e.g. Starlight",
    numberLabel: "Serial number or IMEI",
    numberHint: "Settings › General › About on an iPad, or Settings › About tablet.",
    needsImei: false,
    hasBattery: true,
    batteryHint: "Leave it empty if your tablet doesn't show it.",
    lockQuestion: "Is it signed out of iCloud or Google?",
    lockYes: "Yes, signed out",
    lockNo: "No, still signed in",
    lockHelp: "Sign out of iCloud or your Google account and reset the tablet before listing it. A locked tablet can't be sold on Scrowpoint.",
  },
  {
    id: "wearable",
    label: "Watch",
    noun: "watch",
    brands: ["Apple", "Samsung", "Garmin", "Google", "Huawei", "Xiaomi", "Amazfit", "Fitbit", "Oraimo"],
    storages: ["4GB", "8GB", "16GB", "32GB", "64GB"],
    modelExample: "e.g. Apple Watch Series 8 45mm, Galaxy Watch 6",
    colorExample: "e.g. Midnight aluminium",
    numberLabel: "Serial number",
    numberHint: "Settings › General › About on the watch, or in its app on your phone.",
    needsImei: false,
    hasBattery: true,
    batteryHint: "Apple Watch: Settings › Battery › Battery Health. Leave it empty if you don't know.",
    lockQuestion: "Is it unpaired from your phone, with Activation Lock off?",
    lockYes: "Yes, unpaired",
    lockNo: "No, still paired",
    lockHelp: "Unpair the watch from your phone so Activation Lock turns off, then reset it. A locked watch can't be sold on Scrowpoint.",
  },
  {
    id: "gaming",
    label: "Console",
    noun: "console",
    brands: ["Sony", "Microsoft", "Nintendo", "Valve", "Asus"],
    storages: ["32GB", "64GB", "256GB", "512GB", "825GB", "1TB", "2TB"],
    modelExample: "e.g. PlayStation 5 Slim, Nintendo Switch OLED",
    colorExample: "e.g. White",
    numberLabel: "Serial number",
    numberHint: "On the sticker on the back or bottom, or in the system settings.",
    needsImei: false,
    hasBattery: false,
    batteryHint: "",
    lockQuestion: "Is your PlayStation, Xbox or Nintendo account removed from it?",
    lockYes: "Yes, removed",
    lockNo: "No, not yet",
    lockHelp: "Remove your account and reset the console before listing it, so the buyer can sign in with theirs.",
  },
];

export function categoryConfig(id: ListingCategory): CategoryConfig {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[0];
}

export function cleanDeviceNumber(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, "");
}

function luhnOk(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/**
 * What's wrong with an IMEI or serial number, in words a seller can act on,
 * or null when it has the right shape. The server repeats these checks and
 * also looks for the same number on another listing.
 */
export function deviceNumberProblem(cat: CategoryConfig, raw: string): string | null {
  const clean = cleanDeviceNumber(raw);
  if (!clean) {
    return cat.needsImei ? "Enter the IMEI. Dial *#06# to see it." : `Enter the ${cat.noun}'s ${cat.numberLabel.toLowerCase()}.`;
  }
  const isImei = /^\d{15}$/.test(clean);
  if (cat.needsImei && !isImei) {
    return "An IMEI is 15 digits. Dial *#06# and copy it exactly.";
  }
  if (isImei) {
    return luhnOk(clean) ? null : "That IMEI has a wrong digit. Check it against *#06#.";
  }
  if (!/^[A-Z0-9]{7,17}$/.test(clean)) {
    return "A serial number is 7 to 17 letters and digits. Copy it exactly as printed.";
  }
  return null;
}

export type ListingCondition = "mint" | "good" | "fair" | "salvage";

/** The condition choices, shared by the sell form and Edit listing. */
export const LISTING_CONDITIONS: { id: ListingCondition; title: string; description: string }[] = [
  { id: "mint", title: "Like new", description: "No marks you can see. Everything works." },
  { id: "good", title: "Good", description: "Light marks from normal use. Everything works." },
  { id: "fair", title: "Fair", description: "Clear scratches or dents. Everything works." },
  { id: "salvage", title: "For parts or repair", description: "Something doesn't work. Say what in the notes." },
];

/** A known category, or phones for anything older or unknown. */
export function asCategory(value: string | undefined | null): ListingCategory {
  return CATEGORIES.some((c) => c.id === value) ? (value as ListingCategory) : "smartphone";
}
