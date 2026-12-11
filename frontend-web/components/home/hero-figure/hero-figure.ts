/**
 * Fig 1, the hero: the money waits in a locked cage until the phone has been
 * checked. Geometry only, drawn once; no DOM.
 *
 * World units, x along the bench, y toward the front, z up.
 * Left, on a plinth: a round cage of bars holding a stack of brass coins (the
 * one lit part), its lid lowered and bolted, a 48-hour dial in front of the
 * bolt, and a status lamp that shows the money is held.
 * Right, on a checking mat: the phone, and a gantry whose carriage carries a
 * magnifier across it. The carriage follows the pointer (HeroFigure.tsx).
 *
 * The entrance, once on load, is CSS only (hero-figure.css): the lid lowers,
 * the bolt drops, the lamp lights and the magnifier glides in. Each moving
 * group is drawn at its resting place, so without CSS animation (reduced
 * motion, no script) the figure stands finished.
 */
import * as k from "@/components/iso/iso-kit";
import type { Plan, Plane, Point3, SolidStyle, LineStyle } from "@/components/iso/iso-kit";

export const WIDTH = 640;
export const HEIGHT = 420;

const PLATE: Plan = { x: -124, y: -54, w: 248, d: 108, r: 8 };
const PLATE_H = 10;
const FOOT_H = 5;

// The money side: a plinth, the cage on it, the dial and the lamp.
const PLINTH: Plan = { x: -112, y: -46, w: 98, d: 90, r: 4 };
const PLINTH_H = 6;
const CAGE: Plane = [-72, -12];
const BASE_R = 28;
const BASE_TOP = PLINTH_H + 4;
const BAR_R = 23.5;
const BARS = 18;
const BAR_TOP = BASE_TOP + 40;
const HOOP_Z = BASE_TOP + 22;
const HOOP_R = BAR_R + 1.6;
const LID_R = 28;
const LID_H = 3.6;
const LID_TOP = BAR_TOP + LID_H;
const CRADLE_R = 14;
const COIN_R = 10.5;
const COIN_H = 2.4;
const COINS = 7;
const COIN_BASE = BASE_TOP + 2.6;
const COIN_TOP = COIN_BASE + COIN_H * COINS;
/** The bolt and its tabs stand at this angle round the cage, toward the dial. */
const BOLT_ANGLE = (22 * Math.PI) / 180;
const BOLT_AT = 31.5;
const BOLT_R = 1.6;

/** How far the lid and the bolt start raised, for the entrance. */
const LID_LIFT = 15;
const BOLT_LIFT = 11;

const DIAL: Plane = [-34, 25];
const DIAL_BASE_TOP = PLINTH_H + 6;
const DIAL_Z = PLINTH_H + 13;
const DIAL_TOP = DIAL_Z + 7;
const DIAL_R = 13;
const DIAL_FROM = -0.75 * Math.PI;
const DIAL_SPAN = 1.5 * Math.PI;

const LAMP: Plane = [-63, 34];
const LAMP_POST_TOP = PLINTH_H + 11;

// The checking side: the mat, the phone, the gantry and the magnifier.
const MAT: Plan = { x: -2, y: -40, w: 110, d: 78, r: 4 };
const MAT_TOP = 2.5;
const PHONE: Plan = { x: 18, y: -13, w: 72, d: 35, r: 5 };
const PHONE_H = 3.4;
const PHONE_TOP = MAT_TOP + PHONE_H;
const POSTS: Plane[] = [
  [10, -32],
  [98, -32],
];
const RAIL_Z = 40;
const RAIL_TOP = RAIL_Z + 4;
/** The magnifier's resting x (over the middle of the phone) and its travel. */
export const LOUPE_X = 54;
export const LOUPE_MIN = 30;
export const LOUPE_MAX = 78;
/** Where the magnifier glides in from, for the entrance. */
const LOUPE_FROM = 84;
const LENS: Plane = [0, 7];
const LENS_R = 11;
const LENS_Z = 13;

export const P = k.fitProjection(
  [
    ...k.boxCorners(PLATE, -PLATE_H - FOOT_H, 0),
    ...k.boxCorners({ x: CAGE[0] - LID_R, y: CAGE[1] - LID_R, w: LID_R * 2, d: LID_R * 2, r: 0 }, 0, LID_TOP + 7),
    ...k.boxCorners({ x: 6, y: -36, w: 96, d: 8, r: 0 }, 0, RAIL_TOP + 4),
  ],
  WIDTH,
  HEIGHT,
  { pad: 14, azimuth: 55 },
);

const at = (point: Point3) => k.iso(point, P);
const S = (paths: k.SolidPaths, style?: SolidStyle) => k.solidSvg(paths, style);
const L = (d: string, style?: LineStyle) => k.lineSvg(d, style);
const D = (points: k.Flat[], style?: { size?: number; tone?: k.Tone }) => k.dotsSvg(points, style);
const onFace = (points: Point3[], closed = false) => k.pathOf(points.map(at), closed);
const byDepth = (points: Plane[]) =>
  [...points].sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));

/** The screen offset of a world move, as a CSS transform (user units are px in the SVG). */
function cssShift(by: Point3) {
  const [x, y] = k.axisVector(P, by);
  return `translate(${Math.round(x * 100) / 100}px, ${Math.round(y * 100) / 100}px)`;
}

/** The SVG transform that moves the magnifier from its resting x to `x`. */
export const loupeAt = (x: number) => k.translateAlong(P, [x - LOUPE_X, 0, 0]);

// The angle that faces the viewer, for splitting round parts into back and front halves.
const [VX, VY] = k.towardViewer(P);
const facing = (angle: number) => Math.cos(angle) * VX + Math.sin(angle) * VY;
const point = ([cx, cy]: Plane, radius: number, angle: number): Plane => [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];

/** Half a ring at height z: the half facing the viewer, or the half away from it. */
function halfRing(center: Plane, radius: number, z: number, front: boolean, steps = 48) {
  const mid = Math.atan2(VY, VX) + (front ? 0 : Math.PI);
  const points: Point3[] = [];
  for (let step = 0; step <= steps; step++) {
    const angle = mid - Math.PI / 2 + (step / steps) * Math.PI;
    const [x, y] = point(center, radius, angle);
    points.push([x, y, z]);
  }
  return onFace(points);
}

/** The front (or back) half of a thin round band between z0 and z1, as one closed path. */
function rimBand(center: Plane, radius: number, z0: number, z1: number, front = true, steps = 48) {
  const mid = Math.atan2(VY, VX) + (front ? 0 : Math.PI);
  const ring: Plane[] = [];
  for (let step = 0; step <= steps; step++) ring.push(point(center, radius, mid - Math.PI / 2 + (step / steps) * Math.PI));
  return k.pathOf([...ring.map(([x, y]) => at([x, y, z1])), ...ring.reverse().map(([x, y]) => at([x, y, z0]))], true);
}

/** A small tab standing out from a round part, as a plan ring at an angle. */
function tabRing(center: Plane, angle: number, from: number, to: number, half: number): Plane[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const across: Plane = [-s * half, c * half];
  const [ax, ay] = point(center, from, angle);
  const [bx, by] = point(center, to, angle);
  return [
    [ax - across[0], ay - across[1]],
    [bx - across[0], by - across[1]],
    [bx + across[0], by + across[1]],
    [ax + across[0], ay + across[1]],
  ];
}

function plate() {
  const out = [`<path class="iso-halo" d="${k.haloOf(PLATE, -PLATE_H - FOOT_H, PLATE_H, P)}"/>`];
  for (const [x, y] of byDepth(k.corners(PLATE, 22))) {
    out.push(S(k.cylinder(x, y, 7.5, -PLATE_H - FOOT_H, 1.6, P, 28), { tone: "lo" }));
    out.push(S(k.cylinder(x, y, 5.6, -PLATE_H - FOOT_H + 1.6, FOOT_H - 1.6, P, 28), { tone: "mid" }));
  }
  out.push(S(k.slabOf(PLATE, -PLATE_H, PLATE_H, P, 8, 1.6), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(PLATE, 5), 0, P), { tone: "faint" }));
  const screws = k.corners(PLATE, 11);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.3, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.55 }));

  // Ruler along the front edge, under the checking mat.
  const strip: Plan = { x: 2, y: PLATE.y + PLATE.d - 12.5, w: 100, d: 6, r: 1 };
  out.push(S(k.slabOf(strip, 0, 0.6, P, 3), { tone: "lo", crease: "none" }));
  const ticks = k.topTicks(strip.x + 4, strip.x + strip.w - 4, 4, 5, strip.y + 0.8, 0.6, [1.8, 3.4], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(D([at([strip.x + 2, strip.y + 3, 0.6]), at([strip.x + strip.w - 2, strip.y + 3, 0.6])], { size: 0.45 }));
  return out.join("");
}

function plinth() {
  const out: string[] = [];
  out.push(S(k.slabOf(PLINTH, 0, PLINTH_H, P, 6, 0.8), { tone: "mid" }));
  out.push(L(k.sideSeam(PLINTH, 2.2, P, 6), { tone: "faint" }));
  out.push(L(k.planOutline(k.insetPlan(PLINTH, 3.5), PLINTH_H, P, 6), { tone: "faint" }));
  out.push(D(k.corners(PLINTH, 2.2).map(([x, y]) => at([x, y, PLINTH_H])), { size: 0.45, tone: "lo" }));

  // Label plate on the plinth's front left: three rule lines stand for printed text.
  const label: Plan = { x: -106, y: 24, w: 30, d: 14, r: 1.2 };
  out.push(S(k.slabOf(label, PLINTH_H, 0.7, P, 4), { tone: "lo", crease: "none" }));
  out.push(L(k.planOutline(k.insetPlan(label, 1.4), PLINTH_H + 0.7, P), { tone: "faint" }));
  const rules = [20, 14, 17].map((w, row) =>
    k.lineOnTop([label.x + 4.5, label.y + 3.8 + row * 3.2], [label.x + 4.5 + w, label.y + 3.8 + row * 3.2], PLINTH_H + 0.7, P),
  );
  out.push(L(rules.join(""), { tone: "lo", free: true }));
  out.push(D([at([label.x + 2.2, label.y + 7, PLINTH_H + 0.7]), at([label.x + label.w - 2.2, label.y + 7, PLINTH_H + 0.7])], { size: 0.4 }));
  return out.join("");
}

/** The cage's base disc, its bolt tab, and the bars and hoop behind the coins. */
function cageBack() {
  const out: string[] = [];
  const [cx, cy] = CAGE;
  out.push(`<path class="iso-halo" d="${k.onTop(k.circleRing(cx, cy, BASE_R + 2, 40), PLINTH_H, P, true)}" style="filter:blur(5px)"/>`);
  out.push(S(k.cylinder(cx, cy, BASE_R, PLINTH_H, BASE_TOP - PLINTH_H, P, 64, 0.6), { tone: "mid" }));
  out.push(L(k.knurl(cx, cy, BASE_R, PLINTH_H, BASE_TOP - 0.6, 72, P, 0.5), { tone: "faint" }));
  out.push(L(k.ring(cx, cy, BAR_R + 2.2, BASE_TOP, P, 60), { tone: "faint" }));
  out.push(S(k.extrude(tabRing(CAGE, BOLT_ANGLE, BASE_R - 1, BOLT_AT + 3.2, 3.6), PLINTH_H, BASE_TOP - PLINTH_H, P, { convex: true, bevel: 0.4 }), { tone: "mid" }));
  out.push(L(k.ring(...point(CAGE, BOLT_AT, BOLT_ANGLE), BOLT_R + 0.5, BASE_TOP, P, 16), { tone: "mid" }));
  // Bolts round the base, between the bars.
  const bolts: k.Flat[] = [];
  for (let index = 0; index < 12; index++) {
    const angle = (index / 12) * Math.PI * 2 + 0.2;
    if (facing(angle) > -0.2) bolts.push(at([...point(CAGE, BASE_R - 2.2, angle), BASE_TOP]));
  }
  out.push(D(bolts, { size: 0.42, tone: "lo" }));

  // The hoop that braces the bars: its back half, seen from inside.
  out.push(`<path class="hf-hoop-in" d="${rimBand(CAGE, HOOP_R, HOOP_Z - 1.2, HOOP_Z + 1.2, false)}"/>`);
  out.push(L(halfRing(CAGE, HOOP_R, HOOP_Z + 1.2, false) + halfRing(CAGE, HOOP_R, HOOP_Z - 1.2, false), { tone: "lo" }));
  out.push(bars(false));
  // The cradle the coins sit in.
  out.push(S(k.cylinder(cx, cy, CRADLE_R, BASE_TOP, COIN_BASE - BASE_TOP, P, 48, 0.4), { tone: "mid" }));
  out.push(L(k.ring(cx, cy, COIN_R + 1.4, COIN_BASE, P, 44), { tone: "faint" }));
  return out.join("");
}

function bars(front: boolean) {
  const list: Plane[] = [];
  for (let index = 0; index < BARS; index++) {
    const angle = (index / BARS) * Math.PI * 2 + 0.08;
    if (facing(angle) >= 0 === front) list.push(point(CAGE, BAR_R, angle));
  }
  return byDepth(list)
    .map(([x, y]) => S(k.cylinder(x, y, 1.15, BASE_TOP, BAR_TOP - BASE_TOP, P, 12), { tone: "mid", crease: "none" }))
    .join("");
}

/** The money: brass coins (.hf-coins in hero-figure.css), the figure's one lit part. */
function coins() {
  const [cx, cy] = CAGE;
  const out = ['<g class="hf-coins">'];
  for (let index = 0; index < COINS; index++) {
    const z = COIN_BASE + index * COIN_H;
    out.push(S(k.cylinder(cx, cy, COIN_R - (index % 2) * 0.25, z, COIN_H - 0.15, P, 44, 0.3), { tone: "hi", lit: true, crease: "lo" }));
    out.push(L(k.knurl(cx, cy, COIN_R, z, z + COIN_H - 0.15, 46, P, 0.35), { tone: "lo" }));
  }
  out.push(L(k.ring(cx, cy, COIN_R - 2, COIN_TOP - 0.15, P, 40), { tone: "lo" }));
  out.push(L(k.ring(cx, cy, 2.4, COIN_TOP - 0.15, P, 20), { tone: "mid" }));
  out.push("</g>");
  return out.join("");
}

function cageFront() {
  const ends = [Math.atan2(VY, VX) - Math.PI / 2, Math.atan2(VY, VX) + Math.PI / 2]
    .map((angle) => {
      const [x, y] = point(CAGE, HOOP_R, angle);
      return k.segment([x, y, HOOP_Z - 1.2], [x, y, HOOP_Z + 1.2], P);
    })
    .join("");
  return (
    bars(true) +
    `<path class="hf-hoop" d="${rimBand(CAGE, HOOP_R, HOOP_Z - 1.2, HOOP_Z + 1.2)}"/>` +
    L(halfRing(CAGE, HOOP_R, HOOP_Z + 1.2, true) + halfRing(CAGE, HOOP_R, HOOP_Z - 1.2, true) + ends, { tone: "mid" })
  );
}

/** The lid, drawn lowered onto the bars; the entrance starts it LID_LIFT higher. */
function lid() {
  const out: string[] = [];
  const [cx, cy] = CAGE;
  out.push(S(k.cylinder(cx, cy, LID_R, BAR_TOP, LID_H, P, 64, 0.7), { tone: "hi", crease: "lo" }));
  out.push(L(k.knurl(cx, cy, LID_R, BAR_TOP, LID_TOP - 0.7, 80, P, 0.5), { tone: "faint" }));
  out.push(L(k.ring(cx, cy, LID_R - 4, LID_TOP, P, 60), { tone: "faint" }));
  // Rivets over the bar heads.
  const rivets: k.Flat[] = [];
  for (let index = 0; index < BARS; index++) rivets.push(at([...point(CAGE, BAR_R, (index / BARS) * Math.PI * 2 + 0.08), LID_TOP]));
  out.push(D(rivets, { size: 0.42, tone: "lo" }));
  // The tab the bolt passes through.
  out.push(S(k.extrude(tabRing(CAGE, BOLT_ANGLE, LID_R - 1, BOLT_AT + 3.2, 3.6), BAR_TOP, LID_H, P, { convex: true, bevel: 0.4 }), { tone: "hi", crease: "lo" }));
  out.push(L(k.ring(...point(CAGE, BOLT_AT, BOLT_ANGLE), BOLT_R + 0.5, LID_TOP, P, 16), { tone: "mid" }));
  // Knob on top.
  out.push(S(k.cylinder(cx, cy, 6, LID_TOP, 1.8, P, 36, 0.4), { tone: "mid" }));
  out.push(S(k.cylinder(cx, cy, 3.6, LID_TOP + 1.8, 4.2, P, 32, 0.5), { tone: "hi", crease: "lo" }));
  out.push(L(k.knurl(cx, cy, 3.6, LID_TOP + 1.8, LID_TOP + 6, 30, P), { tone: "lo" }));
  out.push(L(k.ring(cx, cy, 1.2, LID_TOP + 6, P, 14), { tone: "mid" }));
  return out.join("");
}

/** The bolt, drawn down through both tabs; the entrance starts it BOLT_LIFT higher. */
function bolt() {
  const [x, y] = point(CAGE, BOLT_AT, BOLT_ANGLE);
  return (
    S(k.cylinder(x, y, BOLT_R, BASE_TOP - 1, LID_TOP + 3 - BASE_TOP + 1, P, 18), { tone: "mid", crease: "none" }) +
    L(k.sideArc(x, y, BOLT_R, LID_TOP + 1.2, P, 10), { tone: "faint" }) +
    S(k.cylinder(x, y, 2.8, LID_TOP + 3, 2.2, P, 24, 0.4), { tone: "hi", crease: "lo" }) +
    L(k.ring(x, y, 1, LID_TOP + 5.2, P, 12), { tone: "mid" })
  );
}

function dial() {
  const out: string[] = [];
  const [x, y] = DIAL;
  const base: Plan = { x: x - 13, y: y - 12.5, w: 26, d: 25, r: 3 };
  out.push(S(k.slabOf(base, PLINTH_H, DIAL_BASE_TOP - PLINTH_H, P, 4, 0.6), { tone: "mid" }));
  out.push(D(k.corners(base, 2.8).map(([px, py]) => at([px, py, DIAL_BASE_TOP])), { size: 0.42, tone: "lo" }));
  out.push(S(k.cylinder(x, y, 2.8, DIAL_BASE_TOP, DIAL_Z - DIAL_BASE_TOP, P, 20), { tone: "mid", crease: "none" }));
  out.push(S(k.cylinder(x, y, DIAL_R, DIAL_Z, DIAL_TOP - DIAL_Z, P, 60, 0.8), { tone: "hi", crease: "lo" }));
  out.push(L(k.knurl(x, y, DIAL_R, DIAL_TOP - 3, DIAL_TOP, 66, P, 0.3), { tone: "lo" }));
  out.push(L(k.sideArc(x, y, DIAL_R, DIAL_TOP - 3, P, 40), { tone: "faint" }));
  out.push(L(k.ring(x, y, DIAL_R - 2, DIAL_TOP, P, 60), { tone: "lo" }));
  const ticks = k.radialTicks(x, y, DIAL_R - 2.7, 48, 12, DIAL_TOP, [1, 2.4], P, DIAL_FROM, DIAL_SPAN);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(L(k.ring(x, y, 1.3, DIAL_TOP, P, 14), { tone: "mid" }));
  // Crown on the side, for setting the window.
  out.push(S(k.slabOf({ x: x + DIAL_R - 1, y: y - 2, w: 4, d: 4, r: 1 }, DIAL_Z + 1.5, 4, P, 2), { tone: "mid" }));
  out.push(S(k.cylinder(x + DIAL_R + 4.2, y, 2.3, DIAL_Z + 0.8, 5.4, P, 18), { tone: "mid" }));
  out.push(L(k.knurl(x + DIAL_R + 4.2, y, 2.3, DIAL_Z + 0.8, DIAL_Z + 6.2, 16, P), { tone: "lo" }));
  // The needle, set to the full 48-hour window (the end of the scale).
  const angle = DIAL_FROM + DIAL_SPAN;
  const sx = Math.sin(angle);
  const sy = -Math.cos(angle);
  const needle = k.lineOnTop([x - sx * 3, y - sy * 3], [x + sx * (DIAL_R - 3.4), y + sy * (DIAL_R - 3.4)], DIAL_TOP + 0.2, P);
  out.push(`<path class="iso-line" data-tone="hi" data-free="start" d="${needle}" style="stroke-width:1.2"/>`);
  out.push(D([at([x, y, DIAL_TOP + 0.2])], { size: 0.9, tone: "hi" }));
  return out.join("");
}

/** The status lamp: lit orange while the money is held. */
function lamp() {
  const out: string[] = [];
  const [x, y] = LAMP;
  const base: Plan = { x: x - 6, y: y - 6, w: 12, d: 12, r: 2.2 };
  out.push(S(k.slabOf(base, PLINTH_H, 2.6, P, 4, 0.5), { tone: "mid" }));
  out.push(D(k.corners(base, 2.1).map(([px, py]) => at([px, py, PLINTH_H + 2.6])), { size: 0.4, tone: "lo" }));
  out.push(S(k.cylinder(x, y, 2, PLINTH_H + 2.6, LAMP_POST_TOP - PLINTH_H - 2.6, P, 18), { tone: "mid", crease: "none" }));
  out.push(`<path class="hf-glow" d="${k.onTop(k.circleRing(x, y, 8, 32), LAMP_POST_TOP + 4.2, P, true)}"/>`);
  out.push(S(k.cylinder(x, y, 4.4, LAMP_POST_TOP, 1.8, P, 28, 0.3), { tone: "mid" }));
  const lens = k.cylinder(x, y, 3.3, LAMP_POST_TOP + 1.8, 2.4, P, 28);
  out.push(S(lens, { tone: "hi" }));
  out.push(`<path class="iso-state hf-lamp" data-state="held" d="${lens.top}"/>`);
  out.push(L(k.ring(x, y, 3.3, LAMP_POST_TOP + 4.2, P, 28), { tone: "hi" }));
  return out.join("");
}

function mat() {
  const out: string[] = [];
  out.push(S(k.slabOf(MAT, 0, MAT_TOP, P, 6, 0.5), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(MAT, 3.5), MAT_TOP, P, 6), { tone: "faint" }));
  out.push(D(k.corners(MAT, 2).map(([x, y]) => at([x, y, MAT_TOP])), { size: 0.45, tone: "lo" }));
  // A dotted grid on the mat, for lining the device up.
  out.push(D(k.dotGrid(MAT.x + 9, MAT.y + 16, 12, 7, 8, MAT_TOP, P), { size: 0.32, tone: "lo" }));
  return out.join("");
}

function gantry() {
  const out: string[] = [];
  for (const [x, y] of POSTS) {
    const foot: Plan = { x: x - 6, y: y - 6, w: 12, d: 12, r: 2 };
    out.push(S(k.slabOf(foot, MAT_TOP, 3, P, 4, 0.5), { tone: "mid" }));
    out.push(D(k.corners(foot, 2).map(([px, py]) => at([px, py, MAT_TOP + 3])), { size: 0.4, tone: "lo" }));
    out.push(S(k.cylinder(x, y, 2.4, MAT_TOP + 3, RAIL_Z - MAT_TOP - 3, P, 20), { tone: "mid", crease: "none" }));
    out.push(L(k.sideArc(x, y, 2.4, MAT_TOP + 10, P, 12), { tone: "faint" }));
  }
  const rail: Plan = { x: POSTS[0][0] - 4, y: POSTS[0][1] - 3, w: POSTS[1][0] - POSTS[0][0] + 8, d: 6, r: 1 };
  out.push(S(k.slabOf(rail, RAIL_Z, RAIL_TOP - RAIL_Z, P, 3, 0.4), { tone: "mid" }));
  const ticks = k.topTicks(LOUPE_MIN - 8, LOUPE_MAX + 8, 4, 4, rail.y + 0.6, RAIL_TOP, [1.2, 2.4], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(D(POSTS.map(([x, y]) => at([x, y, RAIL_TOP])), { size: 0.5, tone: "mid" }));
  return out.join("");
}

function phone() {
  const out: string[] = [];
  out.push(`<path class="iso-halo" d="${k.haloOf(k.insetPlan(PHONE, 2), MAT_TOP, 0.1, P)}" style="filter:blur(3px)"/>`);
  out.push(S(k.slabOf(PHONE, MAT_TOP, PHONE_H, P, 8, 0.8), { tone: "hi", crease: "lo" }));
  // The screen, its bezel, and the camera at the far end.
  const screen = k.insetPlan(PHONE, 2.4);
  out.push(`<path class="hf-screen" d="${k.planOutline(screen, PHONE_TOP, P, 8)}"/>`);
  out.push(L(k.planOutline(screen, PHONE_TOP, P, 8), { tone: "mid" }));
  const camera: Plan = { x: PHONE.x + 3.4, y: PHONE.y + PHONE.d / 2 - 3.4, w: 2.2, d: 6.8, r: 1.1 };
  out.push(L(k.planOutline(camera, PHONE_TOP, P, 4), { tone: "lo" }));
  // Lines on the screen stand for the listing being checked: its IMEI or serial number.
  const rows = [
    [12, 30],
    [12, 44],
    [12, 22],
  ].map(([from, w], row) => k.lineOnTop([PHONE.x + from, PHONE.y + 9 + row * 5.5], [PHONE.x + from + w, PHONE.y + 9 + row * 5.5], PHONE_TOP, P));
  out.push(L(rows.join(""), { tone: "mid", free: true }));
  // Side keys on the front edge and the charging port on the right end.
  const front = PHONE.y + PHONE.d;
  for (const [x0, x1] of [
    [32, 39],
    [41, 48],
  ]) {
    out.push(S(k.slabOf({ x: PHONE.x + x0, y: front - 0.2, w: x1 - x0, d: 1, r: 0.4 }, MAT_TOP + 1.1, 1.3, P, 2), { tone: "mid", crease: "none" }));
  }
  const right = PHONE.x + PHONE.w + 0.05;
  out.push(L(onFace([[right, PHONE.y + PHONE.d / 2 - 3, MAT_TOP + 1.2], [right, PHONE.y + PHONE.d / 2 + 3, MAT_TOP + 1.2], [right, PHONE.y + PHONE.d / 2 + 3, MAT_TOP + 2.2], [right, PHONE.y + PHONE.d / 2 - 3, MAT_TOP + 2.2]], true), { tone: "lo" }));
  return out.join("");
}

/** The magnifier: carriage on the rail, an arm, a drop rod and the lens. Built at x = 0. */
function loupe() {
  const out: string[] = [];
  const [lx, ly] = LENS;
  // The lens's soft shadow on the phone.
  out.push(`<path class="iso-halo" d="${k.onTop(k.circleRing(lx + 1, ly + 1.5, LENS_R - 2, 32), PHONE_TOP, P, true)}" style="filter:blur(4px);opacity:.18"/>`);
  const carriage: Plan = { x: -8, y: POSTS[0][1] - 5, w: 16, d: 10, r: 1.6 };
  out.push(S(k.slabOf(carriage, RAIL_Z - 2, RAIL_TOP - RAIL_Z + 5, P, 4, 0.6), { tone: "hi", crease: "lo" }));
  out.push(L(k.sideSeam(carriage, RAIL_Z + 1, P, 4), { tone: "faint" }));
  out.push(D(k.corners(carriage, 2).map(([x, y]) => at([x, y, RAIL_TOP + 3])), { size: 0.4, tone: "lo" }));
  // Thumb screw on the carriage.
  out.push(S(k.cylinder(-3.4, carriage.y + 5, 2.2, RAIL_TOP + 3, 2.4, P, 20, 0.3), { tone: "mid" }));
  out.push(L(k.knurl(-3.4, carriage.y + 5, 2.2, RAIL_TOP + 3, RAIL_TOP + 5.4, 18, P), { tone: "lo" }));
  // The arm, reaching forward over the phone.
  const arm: Plan = { x: -2.4, y: carriage.y + carriage.d, w: 4.8, d: ly - LENS_R - carriage.y - carriage.d + 1.5, r: 0.8 };
  out.push(S(k.slabOf(arm, RAIL_Z + 1, 3, P, 3, 0.4), { tone: "mid" }));
  const rodAt: Plane = [lx, ly - LENS_R + 0.4];
  out.push(S(k.cylinder(rodAt[0], rodAt[1], 1.3, LENS_Z + 2.6, RAIL_Z + 1 - LENS_Z - 2.6, P, 14), { tone: "mid", crease: "none" }));
  out.push(D([at([rodAt[0], rodAt[1], RAIL_Z + 4])], { size: 0.55, tone: "mid" }));
  // The lens: glass, its rim, and a shine.
  out.push(`<path class="hf-glass" d="${k.ring(lx, ly, LENS_R - 1.1, LENS_Z + 2.6, P, 48)}"/>`);
  const left = Math.atan2(VY, VX) + Math.PI / 2;
  const right = Math.atan2(VY, VX) - Math.PI / 2;
  const side = [left, right]
    .map((angle) => {
      const [x, y] = point(LENS, LENS_R, angle);
      return k.segment([x, y, LENS_Z], [x, y, LENS_Z + 2.6], P);
    })
    .join("");
  out.push(`<path class="hf-rim" d="${rimBand(LENS, LENS_R, LENS_Z, LENS_Z + 2.6)}"/>`);
  out.push(L(k.ring(lx, ly, LENS_R, LENS_Z + 2.6, P, 48), { tone: "hi" }));
  out.push(L(k.ring(lx, ly, LENS_R - 1.1, LENS_Z + 2.6, P, 48), { tone: "mid" }));
  out.push(L(halfRing(LENS, LENS_R, LENS_Z, true) + side, { tone: "hi" }));
  const shine: Point3[] = [];
  for (let step = 0; step <= 10; step++) {
    const angle = Math.PI * 0.95 + (step / 10) * 0.7;
    shine.push([lx + (LENS_R - 3.6) * Math.cos(angle), ly + (LENS_R - 3.6) * Math.sin(angle), LENS_Z + 2.6]);
  }
  out.push(`<path class="hf-shine" d="${onFace(shine)}"/>`);
  return out.join("");
}

const loupeBody = loupe();

export const HERO_FIGURE_SVG = (label: string) =>
  k.figureSvg({
    width: WIDTH,
    height: HEIGHT,
    label,
    body: [
      plate(),
      plinth(),
      cageBack(),
      coins(),
      cageFront(),
      `<g class="hf-enter hf-enter-lid" style="--hf-from:${cssShift([0, 0, LID_LIFT])}">${lid()}</g>`,
      `<g class="hf-enter hf-enter-bolt" style="--hf-from:${cssShift([0, 0, BOLT_LIFT])}">${bolt()}</g>`,
      lamp(),
      dial(),
      mat(),
      gantry(),
      phone(),
      `<g data-part="loupe"><g class="hf-enter hf-enter-loupe" style="--hf-from:${cssShift([LOUPE_FROM - LOUPE_X, 0, 0])}">${k.groupSvg(loupeBody, { transform: k.translateAlong(P, [LOUPE_X, 0, 0]) })}</g></g>`,
    ],
  });
