import React from "react";
import type { ListingCategory } from "@/lib/listingCategories";
import type { PhotoSlotKind } from "./usePostGadget";

/** What each guided photo asks for: a heading and one line of advice. */
export function shotCopy(
  category: ListingCategory,
  kind: PhotoSlotKind,
  /** The condition is "for parts": it may not switch on. */
  forParts: boolean,
): { title: string; tip: string } {
  switch (kind) {
    case "front":
      return {
        title: category === "laptop" ? "The front, lid open" : "The front",
        tip: "Get all of it in, in good light. This is your cover photo.",
      };
    case "back":
      return { title: "The back", tip: "Get all of it in, with any scratches or dents." };
    case "screen":
      return forParts
        ? { title: "The screen", tip: "Switch it on if you can. If it won't, photograph the dark screen." }
        : { title: "The screen, switched on", tip: "Turn the brightness up and show the whole screen." };
    case "ports":
      return { title: "The ports", tip: "Get close to the charging port and any others." };
    case "strap":
      return { title: "The strap and sensor", tip: "Turn it over so the sensor and strap both show." };
    case "number":
    case "about":
    case "sticker": {
      if (forParts) {
        return {
          title: category === "smartphone" ? "The IMEI" : "The serial number",
          tip: `If it won't switch on, photograph the number on its ${category === "smartphone" ? "SIM tray, back or box" : "sticker or box"}.`,
        };
      }
      if (category === "smartphone") return { title: "The IMEI screen", tip: "Dial *#06# and photograph the number that appears." };
      if (category === "tablet") return { title: "The serial number or IMEI", tip: "Open Settings, then About, and photograph the number." };
      if (category === "wearable") return { title: "The serial number", tip: "Open Settings, then About, and photograph the number." };
      return { title: "The serial number", tip: "Photograph the sticker on the bottom or back, close enough to read." };
    }
  }
}

const line = { fill: "none", stroke: "currentColor", strokeWidth: 2.25, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function Body({ category }: { category: ListingCategory }) {
  switch (category) {
    case "laptop":
      return (
        <>
          <rect x="34" y="34" width="92" height="64" rx="5" />
          <path d="M20 108h120l-5 10H25z" />
        </>
      );
    case "tablet":
      return <rect x="34" y="22" width="92" height="116" rx="9" />;
    case "wearable":
      return (
        <>
          <rect x="54" y="50" width="52" height="60" rx="15" />
          <path d="M62 50l4-30h28l4 30M62 110l4 30h28l4-30" />
        </>
      );
    case "gaming":
      return <rect x="24" y="52" width="112" height="56" rx="9" />;
    default:
      return <rect x="48" y="16" width="64" height="128" rx="13" />;
  }
}

/** The middle of each device's screen. */
const CENTRE: Record<ListingCategory, number> = { smartphone: 80, laptop: 66, tablet: 80, wearable: 80, gaming: 80 };

function Marks({ category, kind }: { category: ListingCategory; kind: PhotoSlotKind }) {
  const cy = CENTRE[category];
  if (kind === "front") {
    if (category === "smartphone") return <path d="M72 27h16M70 135h20" />;
    if (category === "laptop") return <path d="M70 112h20" />;
    if (category === "tablet") return <path d="M70 130h20" />;
    if (category === "wearable") return <path d="M80 80V66M80 80l9 6" />;
    return <path d="M40 80h34M112 80h8" />;
  }
  if (kind === "back") {
    if (category === "laptop") return <circle cx="80" cy="66" r="7" />;
    if (category === "wearable") return <circle cx="80" cy="80" r="13" />;
    if (category === "gaming") return <path d="M40 72h14v10H40zM64 72h14v10H64zM92 70h28M92 78h28M92 86h28" />;
    const x = category === "tablet" ? 44 : 57;
    const y = category === "tablet" ? 32 : 26;
    return (
      <>
        <rect x={x} y={y} width="26" height="26" rx="8" />
        <circle cx={x + 9} cy={y + 9} r="3.5" />
        <circle cx={x + 17} cy={y + 17} r="3.5" />
      </>
    );
  }
  if (kind === "screen") {
    return (
      <>
        <circle cx="80" cy={cy} r="8" />
        <path
          d={`M80 ${cy - 17}v-4M80 ${cy + 17}v4M63 ${cy}h-4M97 ${cy}h4M68 ${cy - 12}l-3-3M92 ${cy + 12}l3 3M92 ${cy - 12}l3-3M68 ${cy + 12}l-3 3`}
        />
      </>
    );
  }
  // The IMEI or serial: a small barcode.
  return <path d={`M62 ${cy - 9}v18M68 ${cy - 9}v18M73 ${cy - 9}v18M81 ${cy - 9}v18M86 ${cy - 9}v18M93 ${cy - 9}v18M98 ${cy - 9}v18`} />;
}

/** A line drawing of what the photo should show. */
export function ShotFigure({ category, kind, className }: { category: ListingCategory; kind: PhotoSlotKind; className?: string }) {
  return (
    <svg viewBox="0 0 160 160" className={className} aria-hidden="true" {...line}>
      {kind === "ports" ? (
        <>
          <rect x="14" y="60" width="132" height="40" rx={category === "laptop" || category === "gaming" ? 8 : 20} />
          <rect x="66" y="74" width="28" height="12" rx="6" />
          <path d="M36 80h.01M44 80h.01M52 80h.01M108 80h.01M116 80h.01M124 80h.01" strokeWidth="4" />
        </>
      ) : kind === "strap" ? (
        <>
          <Body category="wearable" />
          <circle cx="80" cy="80" r="14" />
          <path d="M80 26h.01M80 34h.01M80 126h.01M80 134h.01" strokeWidth="4" />
        </>
      ) : (
        <>
          <Body category={category} />
          <Marks category={category} kind={kind} />
        </>
      )}
    </svg>
  );
}
