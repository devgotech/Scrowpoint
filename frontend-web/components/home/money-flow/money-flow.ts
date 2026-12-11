/**
 * Fig 3, "Where's your money?": the escrow bench (Fig 1) grown into the whole
 * trade, drawn once. Geometry and the pose model; no DOM.
 *
 * World units, x along the bench, y toward the front, z up.
 * Back rail: the money. A shuttle carries the buyer's coins from the buyer's
 * station, under the vault (where a lock pin holds them), to the seller's.
 * A lamp at each station, and one on the vault, lights for whoever holds it;
 * the buyer's station holds a bank card, the seller's a cash till.
 * Front rail: the goods. A phone with a price tag rides from the seller to the
 * buyer's 48-hour dial. Where it arrives, a turntable joins a short spur that
 * runs to the mediator's lamp: the branch for "something's wrong".
 *
 * One number drives everything: u, from 0 (the buyer pays) to 5 (a mediator
 * reviews). Whole numbers are the settled stills; MoneyFlow eases u toward the
 * step the reader is on.
 */
import * as k from "@/components/iso/iso-kit";
import type { Plan, Plane, Point3, SolidStyle, LineStyle } from "@/components/iso/iso-kit";
import { MONEY_FLOW, type MoneyHolder } from "../homeContent";

export const WIDTH = 800;
export const HEIGHT = 450;

const PLATE: Plan = { x: -170, y: -58, w: 340, d: 186, r: 8 };
const PLATE_H = 10;
const FOOT_H = 5;

// Money rail (back).
const MONEY_Y = -18;
const RAIL_X0 = -152;
const RAIL_X1 = 152;
const RAIL_H = 3;
const BUYER_X = -120;
const SELLER_X = 120;

// Shuttle and coins, built at x = 0 and moved along x.
const SHUTTLE: Plan = { x: -17, y: MONEY_Y - 12, w: 34, d: 24, r: 3 };
const SHUTTLE_TOP = 8;
const COIN_R = 9.5;
const COIN_H = 2.3;
const COINS = 4;
const COIN_TOP = SHUTTLE_TOP + COIN_H * COINS;

// Vault on four legs; the money rail runs underneath it.
const VAULT: Plan = { x: -34, y: -46, w: 68, d: 52, r: 3 };
const VAULT_FRONT = VAULT.y + VAULT.d;
const VAULT_RIGHT = VAULT.x + VAULT.w;
const VAULT_Z = 38;
const VAULT_H = 44;
const VAULT_TOP = VAULT_Z + VAULT_H;
const LEGS = k.corners(VAULT, 5);

// Lock pin: drawn down (resting on the coins), lifted by PIN_LIFT.
const PIN_R = 3.2;
const PIN_FOOT = COIN_TOP + 0.3;
const PIN_LIFT = 11;

// Holder lamps on posts behind each station.
const POST_Y = -44;
const POST_TOP = 24;

// Goods rail (front), the turntable where the phone arrives, and the spur.
const GOODS_Y = 44;
const GOODS_X0 = -110;
const GOODS_X1 = 152;
const CHECK_X = -78;
const TABLE_R = 24;
const SPUR_Y0 = GOODS_Y + TABLE_R + 1;
const SPUR_Y1 = 118;
const REVIEW_Y = 98;
const SELLER_PARCEL_X = 116;

// The carrier and the phone, built at (0, 0) and moved in x and y.
const CARRIER: Plan = { x: -24, y: -15, w: 48, d: 30, r: 3 };
const CARRIER_TOP = RAIL_H + 5;
const PHONE: Plan = { x: -19, y: -12.5, w: 36, d: 18, r: 3 };
const PHONE_Z = CARRIER_TOP + 1.2;
const PHONE_TOP = PHONE_Z + 2.4;
const TAG: Plan = { x: 2, y: 7.5, w: 18, d: 6.5, r: 1 };

// The buyer's 48-hour dial, beside where the phone arrives.
const DIAL: Plane = [-146, GOODS_Y];
const DIAL_R = 14;
const DIAL_Z = 14;
const DIAL_TOP = DIAL_Z + 8;
const DIAL_FROM = -0.75 * Math.PI;
const DIAL_SPAN = 1.5 * Math.PI;
export const WINDOW_HOURS = 48;
/** Where the needle rests while the buyer is checking (the still for "check"). */
export const CHECK_HOURS = 20;

// The mediator's lamp: a post behind the spur's end and an arm over it.
const STAND: Plan = { x: -142, y: REVIEW_Y - 12, w: 26, d: 24, r: 3 };
const STAND_POST: Plane = [-129, REVIEW_Y];
const ARM_Z = 36;
const HEAD_R = 8;
const HEAD_Z = ARM_Z - 13;

const LAMP: Plane = [22, -34];
const LAMP_TOP = VAULT_TOP + 5.5;

export const P = k.fitProjection(
  [
    ...k.boxCorners(PLATE, -PLATE_H - FOOT_H, 0),
    ...k.boxCorners(VAULT, VAULT_Z, LAMP_TOP + 2),
    ...k.boxCorners({ x: -142, y: REVIEW_Y - 4, w: 70, d: 8, r: 0 }, 0, ARM_Z + 6),
  ],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 57 },
);

const at = (point: Point3) => k.iso(point, P);
const S = (paths: k.SolidPaths, style?: SolidStyle) => k.solidSvg(paths, style);
const L = (d: string, style?: LineStyle) => k.lineSvg(d, style);
const D = (points: k.Flat[], style?: { size?: number; tone?: k.Tone }) => k.dotsSvg(points, style);
const onFace = (points: Point3[], closed = false) => k.pathOf(points.map(at), closed);
const byDepth = (points: Plane[]) =>
  [...points].sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));

function plate() {
  const out = [`<path class="iso-halo" d="${k.haloOf(PLATE, -PLATE_H - FOOT_H, PLATE_H, P)}"/>`];
  for (const [x, y] of byDepth(k.corners(PLATE, 24))) {
    out.push(S(k.cylinder(x, y, 7.5, -PLATE_H - FOOT_H, 1.6, P, 28), { tone: "lo" }));
    out.push(S(k.cylinder(x, y, 5.6, -PLATE_H - FOOT_H + 1.6, FOOT_H - 1.6, P, 28), { tone: "mid" }));
  }
  out.push(S(k.slabOf(PLATE, -PLATE_H, PLATE_H, P, 8, 1.6), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(PLATE, 5), 0, P), { tone: "faint" }));
  const screws = k.corners(PLATE, 11);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.3, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.55 }));

  // Ruler along the front edge, right of the spur: the bench's time line.
  const strip: Plan = { x: -40, y: PLATE.y + PLATE.d - 14, w: 190, d: 6.5, r: 1 };
  out.push(S(k.slabOf(strip, 0, 0.6, P, 3), { tone: "lo", crease: "none" }));
  const ticks = k.topTicks(strip.x + 4, strip.x + strip.w - 4, 5, 5, strip.y + 0.8, 0.6, [2, 3.8], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(D([at([strip.x + 2, strip.y + 3.2, 0.6]), at([strip.x + strip.w - 2, strip.y + 3.2, 0.6])], { size: 0.45 }));

  // Parking marks at the buyer's and seller's stations.
  for (const x of [BUYER_X, SELLER_X]) {
    const mark: Plan = { x: x - 22, y: MONEY_Y - 16, w: 44, d: 32, r: 2 };
    out.push(L(k.planOutline(mark, 0, P, 3), { tone: "faint" }));
    out.push(D(k.corners(mark, 2.5).map(([px, py]) => at([px, py, 0])), { size: 0.4, tone: "lo" }));
  }

  // Label plate on the front right: three rule lines stand for printed text.
  const label: Plan = { x: 40, y: 74, w: 44, d: 18, r: 1.5 };
  out.push(S(k.slabOf(label, 0, 0.8, P, 4), { tone: "lo", crease: "none" }));
  out.push(L(k.planOutline(k.insetPlan(label, 1.6), 0.8, P), { tone: "faint" }));
  const rules = [30, 22, 26].map((w, row) => k.lineOnTop([label.x + 5, label.y + 4.6 + row * 3.4], [label.x + 5 + w, label.y + 4.6 + row * 3.4], 0.8, P));
  out.push(L(rules.join(""), { tone: "lo", free: true }));
  out.push(D([at([label.x + 2.6, label.y + 8, 0.8]), at([label.x + label.w - 2.6, label.y + 8, 0.8])], { size: 0.4 }));

  // The turntable the phone arrives on, sunk flush in the plate.
  out.push(S(k.cylinder(CHECK_X, GOODS_Y, TABLE_R + 2, -0.6, 0.6, P, 64), { tone: "lo", crease: "none" }));
  out.push(S(k.cylinder(CHECK_X, GOODS_Y, TABLE_R, 0, 0.8, P, 64, 0.3), { tone: "mid" }));
  const table = k.radialTicks(CHECK_X, GOODS_Y, TABLE_R - 0.6, 48, 6, 0.8, [1.2, 2.6], P);
  out.push(L(table.minor, { tone: "lo" }), L(table.major, { tone: "mid" }));
  out.push(L(k.ring(CHECK_X, GOODS_Y, 3, 0.8, P, 20), { tone: "mid" }));
  return out.join("");
}

/** The soft glow round a lit lamp, shown while the pointer is over the figure. */
function glow(x: number, y: number, z: number, radius: number, who: string) {
  return `<path class="mf-glow" data-glow="${who}" d="${k.onTop(k.circleRing(x, y, radius, 32), z, P, true)}"/>`;
}

/** A holder lamp on a post: lights for whoever has the money. */
function holderPost(x: number, part: string) {
  const out: string[] = [];
  const base: Plan = { x: x - 7, y: POST_Y - 7, w: 14, d: 14, r: 2.4 };
  out.push(S(k.slabOf(base, 0, 3, P, 4, 0.5), { tone: "mid" }));
  out.push(D(k.corners(base, 2.4).map(([px, py]) => at([px, py, 3])), { size: 0.4, tone: "lo" }));
  out.push(S(k.cylinder(x, POST_Y, 2.2, 3, POST_TOP - 3, P, 20), { tone: "mid", crease: "none" }));
  out.push(L(k.sideArc(x, POST_Y, 2.2, 10, P, 12), { tone: "faint" }));
  out.push(glow(x, POST_Y, POST_TOP + 4.4, 8, part.replace("lamp-", "")));
  out.push(S(k.cylinder(x, POST_Y, 4.6, POST_TOP, 1.8, P, 28, 0.3), { tone: "mid" }));
  const lens = k.cylinder(x, POST_Y, 3.4, POST_TOP + 1.8, 2.6, P, 28);
  out.push(S(lens, { tone: "hi" }));
  out.push(`<path data-part="${part}" class="iso-state" data-state="off" d="${lens.top}"/>`);
  out.push(L(k.ring(x, POST_Y, 3.4, POST_TOP + 4.4, P, 28), { tone: "hi" }));
  return out.join("");
}

/**
 * The buyer's station: a bank card lying on a small cradle, the way the buyer
 * pays (card or bank, through Paystack).
 */
function buyerCard() {
  const out: string[] = [];
  const cradle: Plan = { x: -155, y: -56, w: 26, d: 20, r: 2.4 };
  out.push(S(k.slabOf(cradle, 0, 3, P, 4, 0.5), { tone: "mid" }));
  out.push(D(k.corners(cradle, 2.2).map(([px, py]) => at([px, py, 3])), { size: 0.4, tone: "lo" }));
  const card: Plan = { x: -152.5, y: -53.5, w: 21, d: 15, r: 1.4 };
  const top = 3 + 0.9;
  out.push(S(k.slabOf(card, 3, 0.9, P, 3), { tone: "hi", crease: "none" }));
  // Magnetic stripe across the card's far end, edge to edge, and the chip.
  out.push(`<path class="mf-stripe" d="${k.onTop(k.ringOf({ x: card.x, y: card.y + 2.2, w: card.w, d: 2.6, r: 0 }, 1), top, P, true)}"/>`);
  const chip: Plan = { x: card.x + 3, y: card.y + 6.6, w: 4.4, d: 3.4, r: 0.6 };
  out.push(S(k.slabOf(chip, top, 0.25, P, 2), { tone: "mid", crease: "none" }));
  out.push(L(k.lineOnTop([chip.x, chip.y + chip.d / 2], [chip.x + chip.w, chip.y + chip.d / 2], top + 0.25, P), { tone: "mid" }));
  // Card number and name, as rule lines standing for printed text.
  const rules = [k.lineOnTop([card.x + 3, card.y + 11.4], [card.x + 17, card.y + 11.4], top, P), k.lineOnTop([card.x + 3, card.y + 13.2], [card.x + 10, card.y + 13.2], top, P)];
  out.push(L(rules.join(""), { tone: "mid", free: true }));
  return out.join("");
}

/** The seller's station: a cash till with its drawer, coin slot and key. */
function sellerTill() {
  const out: string[] = [];
  const till: Plan = { x: 130, y: -55, w: 24, d: 19, r: 2 };
  const h = 13;
  out.push(S(k.slabOf(till, 0, h, P, 4, 0.8), { tone: "mid" }));
  // The lid seam a third of the way down, round the visible corners.
  out.push(L(k.sideSeam(till, h - 4, P, 4), { tone: "faint" }));
  // Coin slot on the lid, a closed slot.
  out.push(L(k.planOutline({ x: till.x + 6, y: till.y + 7.5, w: 12, d: 1.6, r: 0.8 }, h, P, 3), { tone: "mid" }));
  out.push(D(k.corners(till, 2.2).map(([px, py]) => at([px, py, h])), { size: 0.42, tone: "lo" }));
  // The drawer on the front face: its outline, a pull bar and the key.
  const y = till.y + till.d + 0.05;
  const rect = (x0: number, x1: number, z0: number, z1: number) => onFace([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], true);
  out.push(L(rect(till.x + 2.5, till.x + till.w - 2.5, 1.6, h - 5.4), { tone: "mid" }));
  out.push(S(k.slabOf({ x: till.x + 8, y: y, w: 8, d: 1.2, r: 0.5 }, 4.6, 1.4, P, 2), { tone: "mid", crease: "none" }));
  out.push(L(k.sideRing([till.x + till.w - 5, y + 0.05, h - 2.4], 1, "y", P, 12), { tone: "mid" }));
  return out.join("");
}

function leg([x, y]: Plane) {
  return (
    S(k.cylinder(x, y, 5.4, 0, 1.4, P, 24), { tone: "lo" }) +
    S(k.cylinder(x, y, 3, 1.4, VAULT_Z - 1.4, P, 24), { tone: "mid", crease: "none" }) +
    L(k.sideArc(x, y, 3, 9, P, 12), { tone: "faint" })
  );
}

function endStop(x: number, y0: number, depth: number, along: "x" | "y" = "x") {
  const plan: Plan = along === "x" ? { x, y: y0, w: 6, d: depth, r: 1.2 } : { x: y0, y: x, w: depth, d: 6, r: 1.2 };
  const screws: Point3[] =
    along === "x"
      ? [[x + 3, y0 + 4, 8], [x + 3, y0 + depth - 4, 8]]
      : [[y0 + 4, x + 3, 8], [y0 + depth - 4, x + 3, 8]];
  return S(k.slabOf(plan, 0, 8, P, 3, 0.5), { tone: "mid" }) + D(screws.map(at), { size: 0.45 });
}

function rails(y: number, x0: number, x1: number) {
  const out: string[] = [];
  for (const offset of [-9, 5]) {
    out.push(S(k.slabOf({ x: x0, y: y + offset, w: x1 - x0, d: 4, r: 1 }, 0, RAIL_H, P, 3, 0.4), { tone: "mid" }));
    const bolts: k.Flat[] = [];
    for (let x = x0 + 10; x < x1 - 4; x += 40) bolts.push(at([x, y + offset + 2, RAIL_H]));
    out.push(D(bolts, { size: 0.4, tone: "lo" }));
  }
  return out.join("");
}

/** The spur: two rails along y from the turntable to the mediator's lamp. */
function spur() {
  const out: string[] = [];
  for (const offset of [-9, 5]) {
    out.push(S(k.slabOf({ x: CHECK_X + offset, y: SPUR_Y0, w: 4, d: SPUR_Y1 - SPUR_Y0, r: 1 }, 0, RAIL_H, P, 3, 0.4), { tone: "mid" }));
    const bolts: k.Flat[] = [];
    for (let y = SPUR_Y0 + 8; y < SPUR_Y1 - 4; y += 20) bolts.push(at([CHECK_X + offset + 2, y, RAIL_H]));
    out.push(D(bolts, { size: 0.4, tone: "lo" }));
  }
  return out.join("");
}

function shuttle() {
  const out = [`<path class="iso-halo" d="${k.haloOf(k.insetPlan(SHUTTLE, 3), RAIL_H, 0.1, P)}" style="filter:blur(4px)"/>`];
  out.push(S(k.slabOf(SHUTTLE, RAIL_H, SHUTTLE_TOP - RAIL_H, P, 5, 0.6), { tone: "mid" }));
  out.push(D(k.corners(SHUTTLE, 3).map(([x, y]) => at([x, y, SHUTTLE_TOP])), { size: 0.42, tone: "lo" }));
  // Coin cradle ring and the stack itself (the one lit part).
  out.push(L(k.ring(0, MONEY_Y, COIN_R + 1.6, SHUTTLE_TOP, P, 40), { tone: "faint" }));
  // The coins are brass-coloured (.mf-coins in money-flow.css), so the money reads as money.
  out.push('<g class="mf-coins">');
  for (let index = 0; index < COINS; index++) {
    const z = SHUTTLE_TOP + index * COIN_H;
    out.push(S(k.cylinder(0, MONEY_Y, COIN_R - (index % 2) * 0.25, z, COIN_H - 0.15, P, 44, 0.3), { tone: "hi", lit: true, crease: "lo" }));
    out.push(L(k.knurl(0, MONEY_Y, COIN_R, z, z + COIN_H - 0.15, 46, P, 0.35), { tone: "lo" }));
  }
  out.push(L(k.ring(0, MONEY_Y, COIN_R - 2, COIN_TOP - 0.15, P, 40), { tone: "lo" }));
  out.push(L(k.ring(0, MONEY_Y, 2.4, COIN_TOP - 0.15, P, 20), { tone: "mid" }));
  out.push("</g>");
  return out.join("");
}

function pin() {
  return (
    S(k.cylinder(0, MONEY_Y, 5, PIN_FOOT, 1.6, P, 24), { tone: "mid" }) +
    S(k.cylinder(0, MONEY_Y, PIN_R, PIN_FOOT + 1.6, VAULT_Z + PIN_LIFT - PIN_FOOT, P, 24), { tone: "mid", crease: "none" }) +
    L(k.sideArc(0, MONEY_Y, PIN_R, PIN_FOOT + 6, P, 12), { tone: "faint" })
  );
}

function collar() {
  return (
    S(k.cylinder(0, MONEY_Y, 5.6, VAULT_Z - 4, 4, P, 28, 0.4), { tone: "mid" }) +
    L(k.knurl(0, MONEY_Y, 5.6, VAULT_Z - 4, VAULT_Z, 26, P), { tone: "faint" })
  );
}

function vault() {
  const out: string[] = [];
  out.push(S(k.slabOf(VAULT, VAULT_Z, VAULT_H, P, 4, 1.2), { tone: "hi", crease: "lo" }));
  out.push(L(k.planOutline(k.insetPlan(VAULT, 4), VAULT_TOP, P, 3), { tone: "faint" }));
  out.push(D(k.corners(VAULT, 2.2).map(([x, y]) => at([x, y, VAULT_TOP])), { size: 0.45 }));
  out.push(L(k.sideSeam(VAULT, VAULT_Z + 6, P, 4), { tone: "faint" }));

  // Door on the front face.
  const y = VAULT_FRONT + 0.05;
  const door = { x0: -27, x1: 19, z0: VAULT_Z + 9, z1: VAULT_TOP - 7 };
  const rect = (x0: number, x1: number, z0: number, z1: number) =>
    onFace([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], true);
  out.push(L(rect(door.x0, door.x1, door.z0, door.z1), { tone: "mid" }));
  out.push(L(rect(door.x0 + 2.2, door.x1 - 2.2, door.z0 + 2.2, door.z1 - 2.2), { tone: "faint" }));
  for (const z of [door.z0 + 4, door.z1 - 10]) {
    out.push(S(k.cylinder(door.x0 - 1.4, y + 1.2, 1.5, z, 6, P, 16), { tone: "mid" }));
  }
  // Wheel handle: rim, hub and three spokes.
  const wheel: Point3 = [-4, y + 0.4, (door.z0 + door.z1) / 2];
  out.push(L(k.sideRing(wheel, 8, "y", P, 36), { tone: "hi" }));
  out.push(L(k.sideRing(wheel, 7, "y", P, 36), { tone: "lo" }));
  out.push(L(k.sideRing(wheel, 2.2, "y", P, 16), { tone: "mid" }));
  const spokes: string[] = [];
  const knobs: k.Flat[] = [];
  for (const turn of [0.25, 0.25 + 1 / 3, 0.25 + 2 / 3]) {
    const a = turn * Math.PI * 2;
    spokes.push(k.segment([wheel[0] + Math.cos(a) * 2.2, wheel[1], wheel[2] + Math.sin(a) * 2.2], [wheel[0] + Math.cos(a) * 7, wheel[1], wheel[2] + Math.sin(a) * 7], P));
    knobs.push(at([wheel[0] + Math.cos(a) * 8, wheel[1], wheel[2] + Math.sin(a) * 8]));
  }
  out.push(L(spokes.join(""), { tone: "mid" }), D(knobs, { size: 0.9, tone: "hi" }));
  // Keyhole plate.
  out.push(L(k.sideRing([12, y + 0.2, wheel[2] + 6], 2.6, "y", P, 20), { tone: "mid" }));
  out.push(L(k.segment([12, y + 0.2, wheel[2] + 5.4], [12, y + 0.2, wheel[2] + 3.4], P), { tone: "mid", free: "end" }));
  // Engraved name plate above the door: the drawing's one label.
  out.push(L(rect(-20, 12, VAULT_TOP - 5.6, VAULT_TOP - 1.4), { tone: "faint" }));
  out.push(k.faceTextSvg(k.sideMatrix([-4, y], VAULT_TOP - 2.4, P, "left"), "Scrowpoint", { size: 2.6, tone: "mid", anchor: "middle" }));

  // Vent slots on the right face, as closed slots.
  const x = VAULT_RIGHT + 0.05;
  const vents: string[] = [];
  for (let z = VAULT_TOP - 10; z >= VAULT_TOP - 22; z -= 3) {
    vents.push(onFace([[x, VAULT.y + 12, z - 0.5], [x, VAULT_FRONT - 14, z - 0.5], [x, VAULT_FRONT - 14, z + 0.5], [x, VAULT.y + 12, z + 0.5]], true));
  }
  out.push(L(vents.join(""), { tone: "lo" }));
  out.push(D([[VAULT.y + 6, VAULT_Z + 4], [VAULT_FRONT - 6, VAULT_Z + 4], [VAULT.y + 6, VAULT_TOP - 4], [VAULT_FRONT - 6, VAULT_TOP - 4]].map(([py, pz]) => at([x, py, pz])), { size: 0.5 }));

  // The vault's own lamp: lit while Scrowpoint holds the money.
  out.push(glow(LAMP[0], LAMP[1], LAMP_TOP, 9, "vault"));
  out.push(S(k.cylinder(LAMP[0], LAMP[1], 5.4, VAULT_TOP, 2, P, 28, 0.4), { tone: "mid" }));
  const lens = k.cylinder(LAMP[0], LAMP[1], 3.8, VAULT_TOP + 2, LAMP_TOP - VAULT_TOP - 2, P, 28);
  out.push(S(lens, { tone: "hi" }));
  out.push(`<path data-part="lamp-vault" class="iso-state" data-state="off" d="${lens.top}"/>`);
  out.push(L(k.ring(LAMP[0], LAMP[1], 3.8, LAMP_TOP, P, 28), { tone: "hi" }));
  return out.join("");
}

function dial() {
  const out: string[] = [];
  const [x, y] = DIAL;
  const base: Plan = { x: x - 13, y: y - 13, w: 26, d: 26, r: 3 };
  out.push(S(k.slabOf(base, 0, 6, P, 4, 0.6), { tone: "mid" }));
  out.push(D(k.corners(base, 3).map(([px, py]) => at([px, py, 6])), { size: 0.42, tone: "lo" }));
  out.push(S(k.cylinder(x, y, 3, 6, DIAL_Z - 6, P, 20), { tone: "mid", crease: "none" }));
  out.push(S(k.cylinder(x, y, DIAL_R, DIAL_Z, DIAL_TOP - DIAL_Z, P, 60, 0.8), { tone: "hi", crease: "lo" }));
  out.push(L(k.knurl(x, y, DIAL_R, DIAL_TOP - 3, DIAL_TOP, 70, P, 0.3), { tone: "lo" }));
  out.push(L(k.sideArc(x, y, DIAL_R, DIAL_TOP - 3, P, 40), { tone: "faint" }));
  out.push(L(k.ring(x, y, DIAL_R - 2, DIAL_TOP, P, 60), { tone: "lo" }));
  const ticks = k.radialTicks(x, y, DIAL_R - 2.8, 48, 12, DIAL_TOP, [1.1, 2.6], P, DIAL_FROM, DIAL_SPAN);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(L(k.ring(x, y, 1.4, DIAL_TOP, P, 14), { tone: "mid" }));
  // Crown on the near side, for setting the window.
  out.push(S(k.slabOf({ x: x + DIAL_R - 1, y: y - 2, w: 4, d: 4, r: 1 }, DIAL_Z + 2, 4, P, 2), { tone: "mid" }));
  out.push(S(k.cylinder(x + DIAL_R + 4.4, y, 2.4, DIAL_Z + 1.2, 5.6, P, 18), { tone: "mid" }));
  out.push(L(k.knurl(x + DIAL_R + 4.4, y, 2.4, DIAL_Z + 1.2, DIAL_Z + 6.8, 16, P), { tone: "lo" }));
  return out.join("");
}

/** The needle for a number of hours left in the 48-hour window. */
export function needleAt(hoursLeft: number) {
  const angle = DIAL_FROM + DIAL_SPAN * Math.max(0, Math.min(1, hoursLeft / WINDOW_HOURS));
  const [x, y] = DIAL;
  const sx = Math.sin(angle);
  const sy = -Math.cos(angle);
  return k.lineOnTop([x - sx * 3, y - sy * 3], [x + sx * (DIAL_R - 3.6), y + sy * (DIAL_R - 3.6)], DIAL_TOP + 0.2, P);
}

/** The carrier with the phone and its price tag, at (0, 0). */
function carrier() {
  const out = [`<path class="iso-halo" d="${k.haloOf(k.insetPlan(CARRIER, 3), RAIL_H, 0.1, P)}" style="filter:blur(4px)"/>`];
  out.push(S(k.slabOf(CARRIER, RAIL_H, CARRIER_TOP - RAIL_H, P, 5, 0.6), { tone: "mid" }));
  out.push(D(k.corners(CARRIER, 2.6).map(([x, y]) => at([x, y, CARRIER_TOP])), { size: 0.42, tone: "lo" }));
  // Two rubber pads the phone lies on.
  for (const x of [PHONE.x + 5, PHONE.x + PHONE.w - 9]) {
    out.push(S(k.slabOf({ x, y: PHONE.y + 2, w: 4, d: PHONE.d - 4, r: 1 }, CARRIER_TOP, PHONE_Z - CARRIER_TOP, P, 2), { tone: "lo", crease: "none" }));
  }
  // The price tag lies on the carrier, tied to the phone with a string.
  out.push(S(k.slabOf(TAG, CARRIER_TOP, 0.6, P, 3), { tone: "hi", crease: "none" }));
  out.push(L(k.ring(TAG.x + TAG.w - 2.4, TAG.y + TAG.d / 2, 1, CARRIER_TOP + 0.6, P, 12), { tone: "mid" }));
  out.push(k.faceTextSvg(k.topMatrix([TAG.x + 1.8, TAG.y + TAG.d / 2 + 0.9], CARRIER_TOP + 0.6, P), MONEY_FLOW.price, { size: 2.2, tone: "hi" }));
  // The phone: body, glass, earpiece slot, front camera and side buttons.
  out.push(S(k.slabOf(PHONE, PHONE_Z, PHONE_TOP - PHONE_Z, P, 4, 0.5), { tone: "hi", crease: "lo" }));
  const glass = k.insetPlan(PHONE, 1.3);
  out.push(`<path class="mf-glass" d="${k.onTop(k.ringOf(glass, 4), PHONE_TOP, P, true)}"/>`);
  out.push(L(k.planOutline(glass, PHONE_TOP, P, 4), { tone: "mid" }));
  out.push(L(k.planOutline({ x: PHONE.x + 2, y: PHONE.y + PHONE.d / 2 - 2, w: 0.9, d: 4, r: 0.45 }, PHONE_TOP, P, 2), { tone: "lo" }));
  out.push(D([at([PHONE.x + 2.45, PHONE.y + PHONE.d / 2 + 3.8, PHONE_TOP])], { size: 0.55, tone: "hi" }));
  for (const [x0, w] of [[PHONE.x + 8, 5], [PHONE.x + 15, 3]] as const) {
    out.push(S(k.slabOf({ x: x0, y: PHONE.y + PHONE.d, w, d: 0.7, r: 0.3 }, PHONE_Z + 0.7, 1, P, 2), { tone: "mid", crease: "none" }));
  }
  const hole = at([TAG.x + TAG.w - 2.4, TAG.y + TAG.d / 2, CARRIER_TOP + 0.6]);
  const corner = at([PHONE.x + PHONE.w - 1.5, PHONE.y + PHONE.d, PHONE_Z + 1.2]);
  const sag = at([TAG.x + TAG.w + 0.4, PHONE.y + PHONE.d + 1.4, CARRIER_TOP + 0.4]);
  out.push(k.wireSvg(corner, hole, { via: [sag], tone: "mid", size: 0.7 }));
  return out.join("");
}

function stand() {
  const out: string[] = [];
  const [x, y] = STAND_POST;
  out.push(`<path class="iso-halo" d="${k.haloOf(STAND, 0, 5, P)}" style="filter:blur(5px)"/>`);
  out.push(S(k.slabOf(STAND, 0, 5, P, 4, 0.8), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(STAND, 2.6), 5, P, 3), { tone: "faint" }));
  out.push(D(k.corners(STAND, 2.6).map(([px, py]) => at([px, py, 5])), { size: 0.45, tone: "lo" }));
  out.push(S(k.cylinder(x, y, 5, 5, 3, P, 24, 0.4), { tone: "mid" }));
  out.push(S(k.cylinder(x, y, 2.6, 8, ARM_Z - 8, P, 20), { tone: "mid", crease: "none" }));
  for (const z of [16, 28]) out.push(L(k.sideArc(x, y, 2.6, z, P, 12), { tone: "faint" }));
  return out.join("");
}

/** The arm and the mediator's lamp head over the spur's end. */
function arm() {
  const out: string[] = [];
  const [x, y] = STAND_POST;
  const bar: Plan = { x: x - 3, y: y - 2.2, w: CHECK_X - x + 3, d: 4.4, r: 1.6 };
  out.push(S(k.cylinder(x, y, 4.2, ARM_Z - 3, 8, P, 24, 0.4), { tone: "mid" }));
  out.push(L(k.knurl(x, y, 4.2, ARM_Z - 3, ARM_Z + 5, 22, P), { tone: "faint" }));
  out.push(S(k.slabOf(bar, ARM_Z, 3.2, P, 3, 0.5), { tone: "mid" }));
  out.push(D([at([x + 10, y, ARM_Z + 3.2]), at([CHECK_X - 6, y, ARM_Z + 3.2])], { size: 0.42, tone: "lo" }));
  // Neck, head and its indicator lens.
  out.push(S(k.cylinder(CHECK_X, y, 1.6, HEAD_Z + 6, ARM_Z - HEAD_Z - 6, P, 16), { tone: "mid", crease: "none" }));
  out.push(S(k.cylinder(CHECK_X, y, HEAD_R, HEAD_Z, 6, P, 40, 0.6), { tone: "hi", crease: "lo" }));
  out.push(L(k.sideArc(CHECK_X, y, HEAD_R, HEAD_Z + 1.6, P, 30), { tone: "faint" }));
  out.push(L(k.ring(CHECK_X, y, HEAD_R - 2, HEAD_Z + 6, P, 32), { tone: "lo" }));
  out.push(glow(CHECK_X, y, HEAD_Z + 6.8, 6, "review"));
  const lens = k.cylinder(CHECK_X, y, 2.6, HEAD_Z + 6, 0.8, P, 20);
  out.push(`<path data-part="lamp-review" class="iso-state" data-state="off" d="${lens.top}"/>`);
  out.push(L(k.ring(CHECK_X, y, 2.6, HEAD_Z + 6.8, P, 20), { tone: "mid" }));
  return out.join("");
}

/** The pool of light the mediator's lamp throws on the phone. */
function pool() {
  const ring = k.circleRing(CHECK_X, REVIEW_Y, 17, 48);
  return `<path data-part="pool" class="mf-pool" d="${k.onTop(ring, PHONE_TOP + 0.1, P, true)}" style="opacity:0"/>`;
}

const backLegs = LEGS.filter(([, y]) => y < MONEY_Y);
const frontLegs = LEGS.filter(([, y]) => y > MONEY_Y);

export const MONEY_FLOW_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: MONEY_FLOW.label,
  body: [
    plate(),
    buyerCard(),
    holderPost(BUYER_X, "lamp-buyer"),
    holderPost(SELLER_X, "lamp-seller"),
    sellerTill(),
    backLegs.map(leg).join(""),
    endStop(RAIL_X0 - 6, MONEY_Y - 14, 28),
    rails(MONEY_Y, RAIL_X0, RAIL_X1),
    `<g data-part="shuttle" transform="${k.translateAlong(P, [BUYER_X, 0, 0])}">${shuttle()}</g>`,
    endStop(RAIL_X1, MONEY_Y - 14, 28),
    `<g data-part="pin" transform="${k.translateAlong(P, [0, 0, PIN_LIFT])}">${pin()}</g>`,
    collar(),
    frontLegs.map(leg).join(""),
    vault(),
    dial(),
    `<path data-part="needle" class="iso-line" data-tone="hi" data-free="start" d="${needleAt(WINDOW_HOURS)}" style="stroke-width:1.2"/>`,
    endStop(GOODS_X0 - 6, GOODS_Y - 14, 28),
    rails(GOODS_Y, GOODS_X0, GOODS_X1),
    endStop(GOODS_X1, GOODS_Y - 14, 28),
    spur(),
    endStop(SPUR_Y1, CHECK_X - 14, 28, "y"),
    stand(),
    `<g data-part="carrier" transform="${k.translateAlong(P, [SELLER_PARCEL_X, GOODS_Y, 0])}">${carrier()}</g>`,
    pool(),
    arm(),
  ],
});

// ---------------------------------------------------------------------------
// The pose: where every moving part is for a value of u (0 to 5).

type Holder = MoneyHolder;

export interface Pose {
  shuttleX: number;
  pinLift: number;
  carrier: Plane;
  hours: number;
  review: number;
  /** 0 to 1: how far the stage has dimmed to paper, for the scene cut into the branch. */
  dim: number;
  holder: Holder;
  /** The vault lamp is lit only while the pin is down on the coins. */
  locked: boolean;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => {
  const t = clamp01(v);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
/** Eased 0..1 as f runs from `from` to `to`. */
const span = (f: number, from: number, to: number) => ease((f - from) / (to - from));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const SELLER_STOP: Plane = [SELLER_PARCEL_X, GOODS_Y];
const CHECK_STOP: Plane = [CHECK_X, GOODS_Y];
const REVIEW_STOP: Plane = [CHECK_X, REVIEW_Y];

export const LAST_STEP = 5;
/** Where, between "released" and the branch, the scene cuts (the stage is fully dimmed). */
const CUT = 0.3;

export function poseAt(u: number): Pose {
  const v = Math.max(0, Math.min(LAST_STEP, u));
  const i = Math.min(LAST_STEP - 1, Math.floor(v));
  const f = v - i;
  let shuttleX = 0;
  let pinLift = 0;
  let carrier: Plane = CHECK_STOP;
  let hours = WINDOW_HOURS;
  let review = 0;
  let dim = 0;

  if (i === 0) {
    // The buyer pays: the coins ride under the vault and the pin drops on them.
    shuttleX = lerp(BUYER_X, 0, span(f, 0, 0.7));
    pinLift = PIN_LIFT * (1 - span(f, 0.7, 1));
    carrier = SELLER_STOP;
  } else if (i === 1) {
    // Held: the seller sends the phone along the front rail.
    carrier = [lerp(SELLER_STOP[0], CHECK_STOP[0], span(f, 0, 1)), GOODS_Y];
  } else if (i === 2) {
    // Delivered: the 48 hours start running.
    hours = lerp(WINDOW_HOURS, CHECK_HOURS, span(f, 0, 1));
  } else if (i === 3) {
    // Accepted or the window ends: the pin lifts and the coins go to the seller.
    hours = lerp(CHECK_HOURS, 0, span(f, 0, 0.35));
    pinLift = PIN_LIFT * span(f, 0.35, 0.55);
    shuttleX = lerp(0, SELLER_X, span(f, 0.55, 1));
  } else if (f < CUT) {
    // The branch is a different story, not what happens after payment: the
    // stage dims to paper on the "released" pose. Nothing moves meanwhile, so
    // no coin is ever seen leaving the seller.
    shuttleX = SELLER_X;
    pinLift = PIN_LIFT;
    hours = 0;
    dim = span(f, 0, CUT);
  } else {
    // ...and comes back on the "check" pose: coins locked in the vault, the
    // needle where the problem was reported. Then the phone rides the spur
    // to the mediator's lamp.
    hours = CHECK_HOURS;
    dim = 1 - span(f, CUT, 0.5);
    carrier = [CHECK_X, lerp(GOODS_Y, REVIEW_STOP[1], span(f, 0.5, 0.85))];
    review = span(f, 0.8, 1);
  }

  const holder: Holder = shuttleX < -60 ? "buyer" : shuttleX > 60 ? "seller" : "scrowpoint";
  return { shuttleX, pinLift, carrier, hours, review, dim, holder, locked: pinLift < PIN_LIFT * 0.4 };
}

export const translate = (by: Point3) => k.translateAlong(P, by);
