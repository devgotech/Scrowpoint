/**
 * Fig 1, the escrow bench: the geometry, drawn once.
 *
 * World units, x along the bench, y toward the front, z up.
 * Back rail: the money. A shuttle carries the buyer's coins from the buyer
 * station, under the vault (where a lock pin holds them), to the seller.
 * Front rail: the goods. A parcel rides from the seller to the buyer's
 * inspection dial, which counts the 48-hour window down.
 */
import * as k from "@/components/iso/iso-kit";
import type { Plan, Plane, Point3, SolidStyle, LineStyle } from "@/components/iso/iso-kit";

export const WIDTH = 960;
export const HEIGHT = 470;

const PLATE: Plan = { x: -170, y: -50, w: 340, d: 122, r: 8 };
const PLATE_H = 10;
const FOOT_H = 5;

// Money rail (back).
const MONEY_Y = -18;
const RAIL_X0 = -152;
const RAIL_X1 = 152;
const RAIL_H = 3;
export const BUYER_X = -120;
export const SELLER_X = 120;
export const VAULT_X = 0;

// Shuttle and coins, at x = 0; moved with translateAlong.
const SHUTTLE: Plan = { x: -17, y: MONEY_Y - 12, w: 34, d: 24, r: 3 };
const SHUTTLE_Z = RAIL_H;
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
export const PIN_LIFT = 11;

// Goods rail (front) and the parcel, drawn at x = 0.
const GOODS_Y = 44;
const GOODS_X0 = -104;
const GOODS_X1 = 152;
const CARRIER: Plan = { x: -19, y: GOODS_Y - 13, w: 38, d: 26, r: 3 };
const PARCEL: Plan = { x: -15, y: GOODS_Y - 10, w: 30, d: 20, r: 0.8 };
const PARCEL_Z = 8;
const PARCEL_TOP = 28;
export const PARCEL_FROM = 118;
export const PARCEL_TO = -78;

// Inspection dial at the buyer end of the goods rail.
const DIAL: Plane = [-140, GOODS_Y];
const DIAL_R = 15;
const DIAL_Z = 14;
const DIAL_TOP = DIAL_Z + 8;
const DIAL_FROM = -0.75 * Math.PI;
const DIAL_SPAN = 1.5 * Math.PI;
export const WINDOW_HOURS = 48;

const LAMP: Plane = [22, -34];
const LAMP_TOP = VAULT_TOP + 5.5;

export const P = k.fitProjection(
  [...k.boxCorners(PLATE, -PLATE_H - FOOT_H, 0), ...k.boxCorners(VAULT, VAULT_Z, LAMP_TOP + 2)],
  WIDTH,
  HEIGHT,
  { pad: 26, azimuth: 57 },
);

const at = (point: Point3) => k.iso(point, P);
const S = (paths: k.SolidPaths, style?: SolidStyle) => k.solidSvg(paths, style);
const L = (d: string, style?: LineStyle) => k.lineSvg(d, style);
const D = (points: k.Flat[], style?: { size?: number; tone?: k.Tone }) => k.dotsSvg(points, style);
const onFace = (points: Point3[], closed = false) => k.pathOf(points.map(at), closed);

function plate() {
  const out = [`<path class="iso-halo" d="${k.haloOf(PLATE, -PLATE_H - FOOT_H, PLATE_H, P)}"/>`];
  const feet = k.corners(PLATE, 24).sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));
  for (const [x, y] of feet) {
    out.push(S(k.cylinder(x, y, 7.5, -PLATE_H - FOOT_H, 1.6, P, 28), { tone: "lo" }));
    out.push(S(k.cylinder(x, y, 5.6, -PLATE_H - FOOT_H + 1.6, FOOT_H - 1.6, P, 28), { tone: "mid" }));
  }
  out.push(S(k.slabOf(PLATE, -PLATE_H, PLATE_H, P, 8, 1.6), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(PLATE, 5), 0, P), { tone: "faint" }));
  const screws = k.corners(PLATE, 11);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.3, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.55 }));

  // Ruler along the front edge: the bench's time line.
  const strip: Plan = { x: -150, y: PLATE.y + PLATE.d - 14, w: 300, d: 6.5, r: 1 };
  out.push(S(k.slabOf(strip, 0, 0.6, P, 3), { tone: "lo", crease: "none" }));
  const ticks = k.topTicks(strip.x + 4, strip.x + strip.w - 4, 5, 5, strip.y + 0.8, 0.6, [2, 3.8], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(D([at([strip.x + 2, strip.y + 3.2, 0.6]), at([strip.x + strip.w - 2, strip.y + 3.2, 0.6])], { size: 0.45 }));

  // Parking marks at the buyer and seller stations.
  for (const x of [BUYER_X, SELLER_X]) {
    const mark: Plan = { x: x - 22, y: MONEY_Y - 16, w: 44, d: 32, r: 2 };
    out.push(L(k.planOutline(mark, 0, P, 3), { tone: "faint" }));
    out.push(D(k.corners(mark, 2.5).map(([px, py]) => at([px, py, 0])), { size: 0.4, tone: "lo" }));
  }
  return out.join("");
}

function leg([x, y]: Plane) {
  return (
    S(k.cylinder(x, y, 5.4, 0, 1.4, P, 24), { tone: "lo" }) +
    S(k.cylinder(x, y, 3, 1.4, VAULT_Z - 1.4, P, 24), { tone: "mid", crease: "none" }) +
    L(k.sideArc(x, y, 3, 9, P, 12), { tone: "faint" })
  );
}

function endStop(x: number, y0: number, depth: number) {
  const plan: Plan = { x, y: y0, w: 6, d: depth, r: 1.2 };
  return (
    S(k.slabOf(plan, 0, 8, P, 3, 0.5), { tone: "mid" }) +
    D([at([x + 3, y0 + 4, 8]), at([x + 3, y0 + depth - 4, 8])], { size: 0.45 })
  );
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

function shuttle() {
  const out = [`<path class="iso-halo" d="${k.haloOf(k.insetPlan(SHUTTLE, 3), SHUTTLE_Z, 0.1, P)}" style="filter:blur(4px)"/>`];
  out.push(S(k.slabOf(SHUTTLE, SHUTTLE_Z, SHUTTLE_TOP - SHUTTLE_Z, P, 5, 0.6), { tone: "mid" }));
  out.push(D(k.corners(SHUTTLE, 3).map(([x, y]) => at([x, y, SHUTTLE_TOP])), { size: 0.42, tone: "lo" }));
  // Coin cradle ring and the stack itself (the one lit part).
  out.push(L(k.ring(0, MONEY_Y, COIN_R + 1.6, SHUTTLE_TOP, P, 40), { tone: "faint" }));
  for (let index = 0; index < COINS; index++) {
    const z = SHUTTLE_TOP + index * COIN_H;
    out.push(S(k.cylinder(0, MONEY_Y, COIN_R - (index % 2) * 0.25, z, COIN_H - 0.15, P, 44, 0.3), { tone: "hi", lit: true, crease: "lo" }));
    out.push(L(k.knurl(0, MONEY_Y, COIN_R, z, z + COIN_H - 0.15, 46, P, 0.35), { tone: "lo" }));
  }
  out.push(L(k.ring(0, MONEY_Y, COIN_R - 2, COIN_TOP - 0.15, P, 40), { tone: "lo" }));
  out.push(L(k.ring(0, MONEY_Y, 2.4, COIN_TOP - 0.15, P, 20), { tone: "mid" }));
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
  // Seam around the body, a third of the way up.
  out.push(L(k.sideSeam(VAULT, VAULT_Z + 6, P, 4), { tone: "faint" }));

  // Door on the front face.
  const y = VAULT_FRONT + 0.05;
  const door = { x0: -27, x1: 19, z0: VAULT_Z + 9, z1: VAULT_TOP - 7 };
  const rect = (x0: number, x1: number, z0: number, z1: number) =>
    onFace([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], true);
  out.push(L(rect(door.x0, door.x1, door.z0, door.z1), { tone: "mid" }));
  out.push(L(rect(door.x0 + 2.2, door.x1 - 2.2, door.z0 + 2.2, door.z1 - 2.2), { tone: "faint" }));
  // Hinge knuckles on the left edge of the door.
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
    const from: Point3 = [wheel[0] + Math.cos(a) * 2.2, wheel[1], wheel[2] + Math.sin(a) * 2.2];
    const to: Point3 = [wheel[0] + Math.cos(a) * 7, wheel[1], wheel[2] + Math.sin(a) * 7];
    spokes.push(k.segment(from, to, P));
    knobs.push(at([wheel[0] + Math.cos(a) * 8, wheel[1], wheel[2] + Math.sin(a) * 8]));
  }
  out.push(L(spokes.join(""), { tone: "mid" }), D(knobs, { size: 0.9, tone: "hi" }));
  // Keyhole plate.
  out.push(L(k.sideRing([12, y + 0.2, wheel[2] + 6], 2.6, "y", P, 20), { tone: "mid" }));
  out.push(L(k.segment([12, y + 0.2, wheel[2] + 5.4], [12, y + 0.2, wheel[2] + 3.4], P), { tone: "mid" }));
  // Engraved name plate above the door.
  out.push(L(rect(-16, 8, VAULT_TOP - 5.6, VAULT_TOP - 1.4), { tone: "faint" }));
  out.push(k.faceTextSvg(k.sideMatrix([-4, y], VAULT_TOP - 2.4, P, "left"), "ESCROW", { size: 2.6, tone: "mid", anchor: "middle" }));

  // Vent slots on the right face.
  const x = VAULT_RIGHT + 0.05;
  const vents: string[] = [];
  for (let z = VAULT_TOP - 10; z >= VAULT_TOP - 22; z -= 3) vents.push(onFace([[x, VAULT.y + 12, z], [x, VAULT_FRONT - 14, z]]));
  out.push(L(vents.join(""), { tone: "lo" }));
  out.push(D([[VAULT.y + 6, VAULT_Z + 4], [VAULT_FRONT - 6, VAULT_Z + 4], [VAULT.y + 6, VAULT_TOP - 4], [VAULT_FRONT - 6, VAULT_TOP - 4]].map(([py, pz]) => at([x, py, pz])), { size: 0.5 }));

  // Status lamp on top.
  out.push(S(k.cylinder(LAMP[0], LAMP[1], 5.4, VAULT_TOP, 2, P, 28, 0.4), { tone: "mid" }));
  const lens = k.cylinder(LAMP[0], LAMP[1], 3.8, VAULT_TOP + 2, LAMP_TOP - VAULT_TOP - 2, P, 28);
  out.push(S(lens, { tone: "hi" }));
  out.push(`<path data-part="lamp" class="iso-state" data-state="off" d="${lens.top}"/>`);
  out.push(L(k.ring(LAMP[0], LAMP[1], 3.8, LAMP_TOP, P, 28), { tone: "hi" }));
  return out.join("");
}

function dial() {
  const out: string[] = [];
  const [x, y] = DIAL;
  const base: Plan = { x: x - 14, y: y - 13, w: 28, d: 26, r: 3 };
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
  // Crown on the side, for setting the window.
  out.push(S(k.slabOf({ x: x + DIAL_R - 1, y: y - 2, w: 4, d: 4, r: 1 }, DIAL_Z + 2, 4, P, 2), { tone: "mid" }));
  out.push(S(k.cylinder(x + DIAL_R + 4.4, y, 2.4, DIAL_Z + 1.2, 5.6, P, 18), { tone: "mid" }));
  out.push(L(k.knurl(x + DIAL_R + 4.4, y, 2.4, DIAL_Z + 1.2, DIAL_Z + 6.8, 16, P), { tone: "lo" }));
  return out.join("");
}

/** The needle for a number of hours left in the inspection window. */
export function needleAt(hoursLeft: number) {
  const angle = DIAL_FROM + DIAL_SPAN * Math.max(0, Math.min(1, hoursLeft / WINDOW_HOURS));
  const [x, y] = DIAL;
  const sx = Math.sin(angle);
  const sy = -Math.cos(angle);
  return k.lineOnTop([x - sx * 3, y - sy * 3], [x + sx * (DIAL_R - 3.6), y + sy * (DIAL_R - 3.6)], DIAL_TOP + 0.2, P);
}

function parcel() {
  const out = [`<path class="iso-halo" d="${k.haloOf(k.insetPlan(CARRIER, 3), RAIL_H, 0.1, P)}" style="filter:blur(4px)"/>`];
  out.push(S(k.slabOf(CARRIER, RAIL_H, 5, P, 5, 0.6), { tone: "mid" }));
  out.push(D(k.corners(CARRIER, 2.6).map(([x, y]) => at([x, y, 8])), { size: 0.42, tone: "lo" }));
  out.push(S(k.slabOf(PARCEL, PARCEL_Z, PARCEL_TOP - PARCEL_Z, P, 2, 0.5), { tone: "hi", crease: "lo" }));
  // Tape over the top and down the front.
  const front = PARCEL.y + PARCEL.d + 0.05;
  out.push(L(k.lineOnTop([PARCEL.x, GOODS_Y - 1.5], [PARCEL.x + PARCEL.w, GOODS_Y - 1.5], PARCEL_TOP, P) + k.lineOnTop([PARCEL.x, GOODS_Y + 1.5], [PARCEL.x + PARCEL.w, GOODS_Y + 1.5], PARCEL_TOP, P), { tone: "lo" }));
  out.push(L(onFace([[-1.5, front, PARCEL_TOP], [-1.5, front, PARCEL_Z]]) + onFace([[1.5, front, PARCEL_TOP], [1.5, front, PARCEL_Z]]), { tone: "lo" }));
  // Shipping label.
  const label: Plan = { x: 3, y: PARCEL.y + 2.5, w: 9, d: 6, r: 0.4 };
  out.push(L(k.planOutline(label, PARCEL_TOP, P, 1), { tone: "mid" }));
  out.push(L(k.lineOnTop([label.x + 1.5, label.y + 2], [label.x + 7.5, label.y + 2], PARCEL_TOP, P) + k.lineOnTop([label.x + 1.5, label.y + 4], [label.x + 5.5, label.y + 4], PARCEL_TOP, P), { tone: "lo" }));
  return out.join("");
}

const back = LEGS.filter(([, y]) => y < MONEY_Y);
const front = LEGS.filter(([, y]) => y > MONEY_Y);

export const BENCH_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label:
    "An escrow bench. On the back rail a shuttle carries the buyer's coins under a vault, where a pin locks them in place. On the front rail a parcel travels from the seller to the buyer's inspection dial, which counts down 48 hours. When the window closes the pin lifts and the coins move on to the seller.",
  body: [
    plate(),
    back.map(leg).join(""),
    endStop(RAIL_X0 - 6, MONEY_Y - 14, 28),
    rails(MONEY_Y, RAIL_X0, RAIL_X1),
    `<g data-part="shuttle" transform="${k.translateAlong(P, [BUYER_X, 0, 0])}">${shuttle()}</g>`,
    endStop(RAIL_X1, MONEY_Y - 14, 28),
    `<g data-part="pin" transform="${k.translateAlong(P, [0, 0, PIN_LIFT])}">${pin()}</g>`,
    collar(),
    front.map(leg).join(""),
    vault(),
    endStop(GOODS_X0 - 6, GOODS_Y - 14, 28),
    rails(GOODS_Y, GOODS_X0, GOODS_X1),
    endStop(GOODS_X1, GOODS_Y - 14, 28),
    dial(),
    `<path data-part="needle" class="iso-line" data-tone="hi" data-free="start" d="${needleAt(WINDOW_HOURS)}" style="stroke-width:1.2"/>`,
    `<g data-part="parcel" transform="${k.translateAlong(P, [PARCEL_FROM, 0, 0])}">${parcel()}</g>`,
  ],
});
