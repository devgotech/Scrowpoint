/**
 * Empty and error state figures, drawn once with the iso kit.
 *
 * World units, x to the right, y toward the front, z up. The camera looks
 * from +x/+y, so parts are painted back to front (low x + y first) and
 * bottom to top.
 *
 * - SHELF_SVG: an empty display case. Three cradles, no handsets, blank
 *   price tags on the rail and a stock counter resting at zero.
 * - GAUGE_SVG: a bench gauge whose two jaws are the price range. The one
 *   handset on the bench lies outside them, so nothing matches.
 * - TERMINAL_SVG: a terminal block whose cable has been pulled out. The
 *   plug lies on the plate in front of its empty socket and the status lamp
 *   blinks.
 */
import * as k from "@/components/iso/iso-kit";
import type { Plan, Plane, Point3, Projection, SolidStyle, LineStyle } from "@/components/iso/iso-kit";

export const WIDTH = 440;
export const HEIGHT = 250;

type Kit = ReturnType<typeof kitFor>;

/** Drawing helpers bound to one projection. */
function kitFor(P: Projection) {
  const at = (point: Point3) => k.iso(point, P);
  return {
    P,
    at,
    S: (paths: k.SolidPaths, style?: SolidStyle) => k.solidSvg(paths, style),
    L: (d: string, style?: LineStyle) => k.lineSvg(d, style),
    D: (points: Point3[], style?: { size?: number; tone?: k.Tone }) => k.dotsSvg(points.map(at), style),
    face: (points: Point3[], closed = false) => k.pathOf(points.map(at), closed),
  };
}

/** A rectangle drawn on the front face (constant y). */
function frontRect(g: Kit, y: number, x0: number, x1: number, z0: number, z1: number) {
  return g.face([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], true);
}

/** A rectangle drawn on the right face (constant x). */
function rightRect(g: Kit, x: number, y0: number, y1: number, z0: number, z1: number) {
  return g.face([[x, y0, z0], [x, y1, z0], [x, y1, z1], [x, y0, z1]], true);
}

/** Base plate on four turned feet, with a groove and corner screws. */
function plate(g: Kit, plan: Plan, height: number) {
  const { P, S, L, D } = g;
  const foot = 4;
  const out = [`<path class="iso-halo" d="${k.haloOf(plan, -height - foot, height, P)}"/>`];
  const feet = k.corners(plan, 20).sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));
  for (const [x, y] of feet) {
    out.push(S(k.cylinder(x, y, 6.5, -height - foot, 1.4, P, 26), { tone: "lo" }));
    out.push(S(k.cylinder(x, y, 4.8, -height - foot + 1.4, foot - 1.4, P, 26), { tone: "mid" }));
  }
  out.push(S(k.slabOf(plan, -height, height, P, 8, 1.4), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(plan, 4.5), 0, P), { tone: "faint" }));
  const screws = k.corners(plan, 9.5);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => [x, y, 0] as Point3), { size: 0.5 }));
  return out.join("");
}

/** A thin ruler strip lying on the plate, ticks every 4 units. */
function ruler(g: Kit, x0: number, x1: number, y: number) {
  const { P, S, L, D } = g;
  const strip: Plan = { x: x0, y, w: x1 - x0, d: 6, r: 1 };
  const ticks = k.topTicks(x0 + 4, x1 - 4, 4, 5, y + 0.8, 0.6, [1.8, 3.4], P);
  return (
    S(k.slabOf(strip, 0, 0.6, P, 3), { tone: "lo", crease: "none" }) +
    L(ticks.minor, { tone: "lo" }) +
    L(ticks.major, { tone: "mid" }) +
    D([[x0 + 2, y + 3, 0.6], [x1 - 2, y + 3, 0.6]], { size: 0.42 })
  );
}

/** A small dial gauge on its own block: bezel, knurled rim, ticks and a crown. */
function dialGauge(g: Kit, [x, y]: Plane, z: number, radius: number) {
  const { P, S, L, D } = g;
  const top = z + 6;
  const block: Plan = { x: x - radius - 2, y: y - radius - 2, w: radius * 2 + 4, d: radius * 2 + 4, r: 2.5 };
  const out: string[] = [];
  out.push(S(k.slabOf(block, z, 3, P, 4, 0.5), { tone: "mid" }));
  out.push(D(k.corners(block, 2.4).map(([px, py]) => [px, py, z + 3] as Point3), { size: 0.4, tone: "lo" }));
  // Crown on the right side, drawn before the body so the bezel overlaps its root.
  out.push(S(k.slabOf({ x: x + radius - 1, y: y - 1.6, w: 3.6, d: 3.2, r: 0.8 }, z + 3.4, 2.6, P, 2), { tone: "mid" }));
  out.push(S(k.cylinder(x + radius + 3.4, y, 1.9, z + 3, 4, P, 16), { tone: "mid" }));
  out.push(L(k.knurl(x + radius + 3.4, y, 1.9, z + 3, z + 7, 14, P), { tone: "lo" }));
  out.push(S(k.cylinder(x, y, radius, z + 3, top - z - 3, P, 48, 0.6), { tone: "hi", crease: "lo" }));
  out.push(L(k.knurl(x, y, radius, top - 2.2, top, 56, P, 0.3), { tone: "lo" }));
  out.push(L(k.ring(x, y, radius - 1.6, top, P, 48), { tone: "lo" }));
  const ticks = k.radialTicks(x, y, radius - 2.2, 40, 10, top, [0.9, 2], P, DIAL_FROM, DIAL_SPAN);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(L(k.ring(x, y, 1.1, top, P, 12), { tone: "mid" }));
  return out.join("");
}

const DIAL_FROM = -0.75 * Math.PI;
const DIAL_SPAN = 1.5 * Math.PI;

/** A dial needle at `share` of full scale (0 is the zero mark). */
function needle(g: Kit, [x, y]: Plane, z: number, radius: number, share: number) {
  const angle = DIAL_FROM + DIAL_SPAN * Math.max(0, Math.min(1, share));
  const sx = Math.sin(angle);
  const sy = -Math.cos(angle);
  return k.lineOnTop([x - sx * 2.2, y - sy * 2.2], [x + sx * (radius - 3), y + sy * (radius - 3)], z + 6.2, g.P);
}

/* ------------------------------------------------------------------ */
/* 1. The empty display case                                           */
/* ------------------------------------------------------------------ */

const SHELF_PLATE: Plan = { x: -112, y: -60, w: 224, d: 122, r: 7 };
const CASE: Plan = { x: -84, y: -48, w: 168, d: 66, r: 3 };
const CASE_TOP = 16;
const CASE_FRONT = CASE.y + CASE.d;
const CASE_RIGHT = CASE.x + CASE.w;
const HOOD_Z = 58;
const POST_R = 2.2;
const CRADLE_XS = [-52, 0, 52];
const CRADLE_Y = -15;
const RAIL_Y = 30;
const RAIL_Z = 12;
const COUNTER: Plane = [92, 44];
const COUNTER_R = 9;

const shelfP = k.fitProjection(
  [...k.boxCorners(SHELF_PLATE, -13, 0), ...k.boxCorners(CASE, 0, HOOD_Z + 3)],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 56 },
);
const shelf = kitFor(shelfP);

function shelfCase() {
  const { P, S, L, D } = shelf;
  const out: string[] = [];
  out.push(`<path class="iso-halo" d="${k.haloOf(k.insetPlan(CASE, 4), 0, 0.1, P)}" style="filter:blur(5px)"/>`);
  out.push(S(k.slabOf(CASE, 0, CASE_TOP, P, 4, 1), { tone: "mid", crease: "lo" }));
  out.push(L(k.sideSeam(CASE, 3, P, 4), { tone: "faint" }));

  // Drawer on the front face: frame, inner line, two pulls and a keyhole.
  const y = CASE_FRONT + 0.05;
  out.push(L(frontRect(shelf, y, CASE.x + 8, CASE_RIGHT - 8, 5, CASE_TOP - 3), { tone: "lo" }));
  out.push(L(frontRect(shelf, y, CASE.x + 10, CASE_RIGHT - 10, 6.4, CASE_TOP - 4.4), { tone: "faint" }));
  for (const x of [-40, 40]) {
    out.push(L(shelf.face([[x - 7, y + 1.2, 9.6], [x + 7, y + 1.2, 9.6]]), { tone: "hi" }));
    out.push(D([[x - 7, y + 1.2, 9.6], [x + 7, y + 1.2, 9.6]], { size: 0.7, tone: "hi" }));
  }
  out.push(L(k.sideRing([0, y, 10.4], 1.7, "y", P, 16), { tone: "mid" }));
  out.push(L(shelf.face([[0, y, 9.8], [0, y, 8.2]]), { tone: "mid" }));
  out.push(D([[CASE.x + 4, y, 3], [CASE_RIGHT - 4, y, 3], [CASE.x + 4, y, CASE_TOP - 2.5], [CASE_RIGHT - 4, y, CASE_TOP - 2.5]], { size: 0.45 }));

  // Vent louvres on the right face.
  const x = CASE_RIGHT + 0.05;
  const louvres: string[] = [];
  for (let z = 5; z <= CASE_TOP - 4; z += 2.4) louvres.push(shelf.face([[x, CASE.y + 14, z], [x, CASE_FRONT - 14, z]]));
  out.push(L(louvres.join(""), { tone: "lo" }));

  // Felt bed and the three empty cradles.
  const bed = k.insetPlan(CASE, 4);
  out.push(S(k.slabOf(bed, CASE_TOP, 0.5, P, 3), { tone: "lo", crease: "none", flat: true }));
  for (const cx of CRADLE_XS) {
    const cradle: Plan = { x: cx - 13, y: CRADLE_Y - 22, w: 26, d: 44, r: 5 };
    const z = CASE_TOP + 0.5;
    out.push(L(k.planOutline(cradle, z, P, 6), { tone: "mid" }));
    out.push(L(k.planOutline(k.insetPlan(cradle, 1.8), z, P, 6), { tone: "faint" }));
    // Thumb notch at the front of each cradle, so a handset can be lifted out.
    out.push(L(k.onTop(k.circleRing(cx, cradle.y + cradle.d, 4.2, 20).filter(([, py]) => py <= cradle.y + cradle.d), z, P), { tone: "mid" }));
    // Charging contact pads at the back.
    out.push(D([[cx - 2.4, cradle.y + 4, z], [cx + 2.4, cradle.y + 4, z]], { size: 0.55, tone: "mid" }));
    // Slot number plate on the bed in front of the cradle.
    const tag: Plan = { x: cx - 5, y: cradle.y + cradle.d + 5, w: 10, d: 3.6, r: 0.6 };
    out.push(L(k.planOutline(tag, z, P, 2), { tone: "lo" }));
  }
  return out.join("");
}

function shelfPost([x, y]: Plane) {
  const { P, S, L } = shelf;
  return (
    S(k.cylinder(x, y, POST_R + 1.2, CASE_TOP, 1.4, P, 20), { tone: "mid" }) +
    S(k.cylinder(x, y, POST_R, CASE_TOP + 1.4, HOOD_Z - CASE_TOP - 1.4, P, 20), { tone: "mid", crease: "none" }) +
    L(k.sideArc(x, y, POST_R, CASE_TOP + 8, P, 10), { tone: "faint" })
  );
}

const POSTS = k.corners(CASE, 3.6);
const HOOD = k.insetPlan(CASE, 1);

function hoodBar(plan: Plan) {
  return shelf.S(k.slabOf(plan, HOOD_Z, 3, shelfP, 2, 0.4), { tone: "mid" });
}

function shelfHood(part: "back" | "front") {
  const { P, L, D } = shelf;
  const bars = {
    back: { x: HOOD.x, y: HOOD.y, w: HOOD.w, d: 4, r: 1 },
    left: { x: HOOD.x, y: HOOD.y, w: 4, d: HOOD.d, r: 1 },
    right: { x: HOOD.x + HOOD.w - 4, y: HOOD.y, w: 4, d: HOOD.d, r: 1 },
    front: { x: HOOD.x, y: HOOD.y + HOOD.d - 4, w: HOOD.w, d: 4, r: 1 },
  } satisfies Record<string, Plan>;
  if (part === "back") return hoodBar(bars.back) + hoodBar(bars.left);
  const out = [hoodBar(bars.right), hoodBar(bars.front)];
  // Glass top: a faint inner edge and two glints running corner to corner.
  const glass = k.insetPlan(HOOD, 4);
  out.push(L(k.planOutline(glass, HOOD_Z + 3, P, 2), { tone: "faint" }));
  out.push(L(k.lineOnTop([glass.x + 30, glass.y], [glass.x + 6, glass.y + glass.d], HOOD_Z + 3, P), { tone: "faint" }));
  out.push(L(k.lineOnTop([glass.x + 40, glass.y], [glass.x + 16, glass.y + glass.d], HOOD_Z + 3, P), { tone: "faint" }));
  out.push(D(k.corners(HOOD, 2).map(([x, y]) => [x, y, HOOD_Z + 3] as Point3), { size: 0.45 }));
  // Glints on the front pane, from the case top up to the hood.
  const y = CASE_FRONT - 1;
  out.push(L(shelf.face([[44, y, CASE_TOP], [60, y, HOOD_Z]]) + shelf.face([[52, y, CASE_TOP], [64, y, HOOD_Z - 12]]), { tone: "faint" }));
  // Engraved maker's strip on the hood front.
  out.push(k.faceTextSvg(k.sideMatrix([0, HOOD.y + HOOD.d + 0.05], HOOD_Z + 2.2, P, "left"), "IN STOCK · 0", { size: 1.9, tone: "mid", anchor: "middle" }));
  return out.join("");
}

function tagRail() {
  const { P, S, L, D } = shelf;
  const out: string[] = [];
  const x0 = -76;
  const x1 = 66;
  for (const x of [x0, x1]) {
    const bracket: Plan = { x: x - 2.5, y: RAIL_Y - 3, w: 5, d: 6, r: 1 };
    out.push(S(k.slabOf(bracket, 0, RAIL_Z + 1.5, P, 3, 0.4), { tone: "mid" }));
    out.push(D([[x, RAIL_Y, RAIL_Z + 1.5]], { size: 0.5 }));
  }
  out.push(S(k.slabOf({ x: x0 + 2.5, y: RAIL_Y - 0.9, w: x1 - x0 - 5, d: 1.8, r: 0.9 }, RAIL_Z - 0.9, 1.8, P, 4), { tone: "mid", crease: "none" }));
  // Three blank price tags: hung, but nothing to price.
  for (const x of CRADLE_XS) {
    const tag: Plan = { x: x - 6, y: RAIL_Y + 2.2, w: 12, d: 0.8, r: 0.2 };
    out.push(L(shelf.face([[x, RAIL_Y, RAIL_Z - 0.9], [x, RAIL_Y + 2.6, 8.4]]), { tone: "mid" }));
    out.push(S(k.slabOf(tag, 1.4, 7.2, P, 1), { tone: "hi", crease: "faint" }));
    const y = tag.y + tag.d + 0.05;
    out.push(L(k.sideRing([x, y, 7], 0.9, "y", P, 12), { tone: "mid" }));
    out.push(L(shelf.face([[x - 3.6, y, 4.2], [x + 3.6, y, 4.2]]), { tone: "faint", dashed: true }));
  }
  return out.join("");
}

/** Needle on the stock counter, as a share of full scale. */
export function shelfNeedle(share: number) {
  return needle(shelf, COUNTER, 0, COUNTER_R, share);
}

export const SHELF_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: "An empty display case: three empty cradles, blank price tags and a stock counter at zero.",
  body: [
    plate(shelf, SHELF_PLATE, 9),
    ruler(shelf, -100, 64, SHELF_PLATE.y + SHELF_PLATE.d - 13),
    shelfCase(),
    POSTS.filter(([x, y]) => !(x > 0 && y > 0)).map(shelfPost).join(""),
    shelfHood("back"),
    POSTS.filter(([x, y]) => x > 0 && y > 0).map(shelfPost).join(""),
    shelfHood("front"),
    tagRail(),
    dialGauge(shelf, COUNTER, 0, COUNTER_R),
    `<path data-part="needle" class="iso-line" data-tone="hi" d="${shelfNeedle(0)}" style="stroke-width:1.1"/>`,
  ],
});

/* ------------------------------------------------------------------ */
/* 2. The range gauge                                                  */
/* ------------------------------------------------------------------ */

const GAUGE_PLATE: Plan = { x: -120, y: -48, w: 240, d: 104, r: 7 };
const BEAM: Plan = { x: -100, y: -16, w: 200, d: 14, r: 1.5 };
const BEAM_Z = 5;
const BEAM_TOP = 13;
const BEAM_FRONT = BEAM.y + BEAM.d;
const JAW_TOP = 46;
/** Rest positions of the two jaws; the live loop moves them. */
export const JAW_MIN = -40;
export const JAW_MAX = 18;
/** The handset, priced above the range: it lies to the right of the jaws. */
const HANDSET: Plan = { x: 56, y: 8, w: 26, d: 42, r: 4.5 };
const HANDSET_H = 3.4;

const gaugeP = k.fitProjection(
  [...k.boxCorners(GAUGE_PLATE, -13, 0), ...k.boxCorners({ x: -60, y: -20, w: 100, d: 20, r: 0 }, 0, JAW_TOP)],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 52 },
);
const gauge = kitFor(gaugeP);

function gaugeBeam() {
  const { P, S, L, D } = gauge;
  const out: string[] = [];
  for (const x of [BEAM.x + 8, BEAM.x + BEAM.w - 8]) {
    const pedestal: Plan = { x: x - 7, y: BEAM.y - 3, w: 14, d: BEAM.d + 6, r: 1.5 };
    out.push(S(k.slabOf(pedestal, 0, BEAM_Z, P, 3, 0.4), { tone: "lo" }));
    out.push(D(k.corners(pedestal, 2).map(([px, py]) => [px, py, BEAM_Z] as Point3), { size: 0.4, tone: "lo" }));
  }
  out.push(S(k.slabOf(BEAM, BEAM_Z, BEAM_TOP - BEAM_Z, P, 3, 0.5), { tone: "mid", crease: "lo" }));
  // Price scale on the beam top, a long tick every fifth.
  const ticks = k.topTicks(BEAM.x + 6, BEAM.x + BEAM.w - 6, 4, 5, BEAM.y + 0.8, BEAM_TOP, [2, 4], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(L(k.lineOnTop([BEAM.x + 4, BEAM.y + 9], [BEAM.x + BEAM.w - 4, BEAM.y + 9], BEAM_TOP, P), { tone: "faint" }));
  // Front face: a groove the carriages ride in.
  const y = BEAM_FRONT + 0.05;
  out.push(L(gauge.face([[BEAM.x + 3, y, BEAM_Z + 4], [BEAM.x + BEAM.w - 3, y, BEAM_Z + 4]]), { tone: "lo" }));
  return out.join("");
}

function endStop(x: number) {
  const { P, S, D } = gauge;
  const plan: Plan = { x: x - 3, y: BEAM.y - 2, w: 6, d: BEAM.d + 4, r: 1 };
  return S(k.slabOf(plan, BEAM_Z, BEAM_TOP - BEAM_Z + 5, P, 3, 0.5), { tone: "mid" }) + D([[x, BEAM.y + 1.5, BEAM_TOP + 5], [x, BEAM_FRONT - 1.5, BEAM_TOP + 5]], { size: 0.42 });
}

/** One jaw at x = 0, facing +x (side 1) or -x (side -1). */
function jaw(side: 1 | -1) {
  const { P, S, L, D } = gauge;
  const out: string[] = [];
  const carriage: Plan = { x: -9, y: BEAM.y - 3, w: 18, d: BEAM.d + 6, r: 1.5 };
  out.push(`<path class="iso-halo" d="${k.haloOf(k.insetPlan(carriage, 2), 0, 0.1, P)}" style="filter:blur(4px)"/>`);
  out.push(S(k.slabOf(carriage, BEAM_Z - 1.5, BEAM_TOP - BEAM_Z + 4, P, 3, 0.5), { tone: "mid", crease: "lo" }));
  const top = BEAM_TOP + 2.5;
  // Reading window on the carriage top, with its index line.
  const window: Plan = { x: side === 1 ? 1 : -8, y: carriage.y + 2, w: 7, d: 4.4, r: 0.6 };
  out.push(L(k.planOutline(window, top, P, 2), { tone: "lo" }));
  out.push(L(k.lineOnTop([window.x + 3.5, window.y], [window.x + 3.5, window.y + window.d], top, P), { tone: "hi" }));
  out.push(D(k.corners(carriage, 1.8).map(([x, y]) => [x, y, top] as Point3), { size: 0.4, tone: "lo" }));
  // Blade: a tall plate whose inner face is the limit.
  const blade: Plan = { x: side === 1 ? 2 : -7, y: BEAM.y - 1, w: 5, d: BEAM.d + 2, r: 0.6 };
  out.push(S(k.slabOf(blade, top, JAW_TOP - top, P, 2, 0.4), { tone: "hi", crease: "lo" }));
  const edgeX = side === 1 ? blade.x + blade.w : blade.x;
  out.push(L(k.lineOnTop([edgeX, blade.y + 1], [edgeX, blade.y + blade.d - 1], JAW_TOP, P), { tone: "mid" }));
  // Locking thumb screw on the front face.
  const y = carriage.y + carriage.d;
  out.push(S(k.slabOf({ x: -3, y, w: 6, d: 3, r: 0.6 }, BEAM_Z + 2, 4, P, 2), { tone: "mid" }));
  out.push(S(k.cylinder(0, y + 4.6, 3.4, BEAM_Z + 0.6, 7, P, 22, 0.4), { tone: "mid" }));
  out.push(L(k.knurl(0, y + 4.6, 3.4, BEAM_Z + 0.6, BEAM_Z + 7.6, 22, P), { tone: "lo" }));
  out.push(L(k.ring(0, y + 4.6, 1.2, BEAM_Z + 7.6, P, 12), { tone: "mid" }));
  return out.join("");
}

function handset() {
  const { P, S, L, D } = gauge;
  const out: string[] = [];
  out.push(`<path class="iso-halo" d="${k.haloOf(k.insetPlan(HANDSET, 2), 0, 0.1, P)}" style="filter:blur(4px)"/>`);
  // Side buttons sit against the left edge, drawn first.
  out.push(S(k.slabOf({ x: HANDSET.x - 0.8, y: HANDSET.y + 9, w: 1.4, d: 7, r: 0.5 }, 0.8, 1.8, P, 2), { tone: "mid" }));
  out.push(S(k.slabOf(HANDSET, 0, HANDSET_H, P, 6, 0.8), { tone: "hi", lit: true, crease: "lo" }));
  const screen = k.insetPlan(HANDSET, 2);
  out.push(L(k.planOutline(screen, HANDSET_H, P, 5), { tone: "mid" }));
  // Front camera pill and earpiece.
  out.push(L(k.planOutline({ x: HANDSET.x + 9, y: screen.y + 1.6, w: 8, d: 2.2, r: 1.1 }, HANDSET_H, P, 4), { tone: "hi" }));
  out.push(D([[HANDSET.x + 15.6, screen.y + 2.7, HANDSET_H]], { size: 0.5, tone: "hi" }));
  // Price sticker on the glass: its bar code says it costs more than the range allows.
  const sticker: Plan = { x: HANDSET.x + 6, y: screen.y + screen.d - 12, w: 14, d: 8, r: 0.6 };
  out.push(L(k.planOutline(sticker, HANDSET_H, P, 2), { tone: "mid" }));
  const bars: string[] = [];
  [0, 1.2, 1.8, 3.2, 4, 5.4, 6.2, 7, 8.6, 9.4, 10.6].forEach((dx) =>
    bars.push(k.lineOnTop([sticker.x + 1.6 + dx, sticker.y + 1.6], [sticker.x + 1.6 + dx, sticker.y + 5], HANDSET_H, P)),
  );
  out.push(L(bars.join(""), { tone: "lo" }));
  return out.join("");
}

export const GAUGE_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: "A bench gauge with two sliding jaws set to a price range. The only handset on the bench lies outside the jaws.",
  body: [
    plate(gauge, GAUGE_PLATE, 9),
    ruler(gauge, -104, 40, GAUGE_PLATE.y + GAUGE_PLATE.d - 13),
    // Parking groove in front of the beam, where a matching gadget would sit.
    gauge.L(k.planOutline({ x: -96, y: BEAM_FRONT + 14, w: 136, d: 18, r: 3 }, 0, gaugeP, 3), { tone: "faint" }),
    gauge.D(k.corners({ x: -96, y: BEAM_FRONT + 14, w: 136, d: 18, r: 3 }, 2.5).map(([x, y]) => [x, y, 0] as Point3), { size: 0.38, tone: "lo" }),
    gaugeBeam(),
    endStop(BEAM.x + 1),
    `<g data-part="jaw-min" transform="${k.translateAlong(gaugeP, [JAW_MIN, 0, 0])}">${jaw(1)}</g>`,
    `<g data-part="jaw-max" transform="${k.translateAlong(gaugeP, [JAW_MAX, 0, 0])}">${jaw(-1)}</g>`,
    endStop(BEAM.x + BEAM.w - 1),
    handset(),
  ],
});

/** Screen offset for a jaw moved by `dx` world units from its rest. */
export const jawShift = (dx: number) => k.translateAlong(gaugeP, [dx, 0, 0]);

/* ------------------------------------------------------------------ */
/* 3. The unplugged terminal                                           */
/* ------------------------------------------------------------------ */

const TERM_PLATE: Plan = { x: -112, y: -56, w: 224, d: 116, r: 7 };
const PLINTH: Plan = { x: -86, y: -48, w: 106, d: 54, r: 2.5 };
const BOX: Plan = { x: -82, y: -44, w: 98, d: 46, r: 3 };
const BOX_Z = 4;
const BOX_TOP = 54;
const BOX_FRONT = BOX.y + BOX.d;
const BOX_RIGHT = BOX.x + BOX.w;
const SOCKET_X = -14;
const SOCKET_Z = 24;
const LAMP: Plane = [-62, -22];
const SIGNAL: Plane = [-12, -22];
const SIGNAL_R = 9;

const termP = k.fitProjection(
  [...k.boxCorners(TERM_PLATE, -13, 0), ...k.boxCorners(BOX, 0, BOX_TOP + 8)],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 50 },
);
const term = kitFor(termP);

/** A two-pin socket on the box front. */
function socket(x: number, covered: boolean) {
  const { L, D } = term;
  const y = BOX_FRONT + 0.05;
  const out = [
    L(frontRect(term, y, x - 9, x + 9, SOCKET_Z - 7, SOCKET_Z + 7), { tone: "mid" }),
    L(frontRect(term, y, x - 6.6, x + 6.6, SOCKET_Z - 4.6, SOCKET_Z + 4.6), { tone: covered ? "faint" : "hi" }),
  ];
  if (covered) {
    out.push(D([[x - 4.6, y, SOCKET_Z], [x + 4.6, y, SOCKET_Z]], { size: 0.5 }));
    out.push(L(term.face([[x - 3, y, SOCKET_Z + 2], [x + 3, y, SOCKET_Z + 2]]), { tone: "faint" }));
  } else {
    // Two pin holes, where the plug's prongs should be.
    out.push(L(frontRect(term, y, x - 3.4, x - 2, SOCKET_Z - 1.6, SOCKET_Z + 1.6) + frontRect(term, y, x + 2, x + 3.4, SOCKET_Z - 1.6, SOCKET_Z + 1.6), { tone: "hi" }));
  }
  return out.join("");
}

function terminalBox() {
  const { P, S, L, D } = term;
  const out: string[] = [];
  out.push(S(k.slabOf(PLINTH, 0, BOX_Z, P, 3, 0.5), { tone: "lo" }));
  out.push(D(k.corners(PLINTH, 2).map(([x, y]) => [x, y, BOX_Z] as Point3), { size: 0.4, tone: "lo" }));
  out.push(S(k.slabOf(BOX, BOX_Z, BOX_TOP - BOX_Z, P, 4, 1.2), { tone: "mid", crease: "lo" }));
  out.push(L(k.planOutline(k.insetPlan(BOX, 4), BOX_TOP, P, 3), { tone: "faint" }));
  out.push(D(k.corners(BOX, 2.2).map(([x, y]) => [x, y, BOX_TOP] as Point3), { size: 0.45 }));
  out.push(L(k.sideSeam(BOX, BOX_TOP - 10, P, 4), { tone: "faint" }));

  // Front panel: three sockets, two blanked off and the one the cable came out of.
  out.push(socket(-62, true));
  out.push(socket(-38, true));
  out.push(socket(SOCKET_X, false));
  const y = BOX_FRONT + 0.05;
  // Port number plates under the sockets.
  for (const x of [-62, -38, SOCKET_X]) out.push(L(frontRect(term, y, x - 4, x + 4, SOCKET_Z - 12, SOCKET_Z - 9.4), { tone: "lo" }));
  // Engraved label and the panel screws.
  out.push(L(frontRect(term, y, -70, -4, BOX_TOP - 16, BOX_TOP - 11.4), { tone: "lo" }));
  out.push(k.faceTextSvg(k.sideMatrix([-37, y], BOX_TOP - 12.6, P, "left"), "LISTINGS · API", { size: 2.4, tone: "mid", anchor: "middle" }));
  out.push(D([[BOX.x + 4, y, BOX_Z + 4], [BOX_RIGHT - 4, y, BOX_Z + 4], [BOX.x + 4, y, BOX_TOP - 4], [BOX_RIGHT - 4, y, BOX_TOP - 4]], { size: 0.5 }));

  // Vent slots and a breaker switch on the right face.
  const x = BOX_RIGHT + 0.05;
  const vents: string[] = [];
  for (let z = BOX_TOP - 16; z >= BOX_Z + 20; z -= 3) vents.push(term.face([[x, BOX.y + 8, z], [x, BOX.y + 24, z]]));
  out.push(L(vents.join(""), { tone: "lo" }));
  out.push(L(rightRect(term, x, BOX.y + 30, BOX.y + 40, BOX_Z + 12, BOX_Z + 26), { tone: "mid" }));
  out.push(L(rightRect(term, x, BOX.y + 32.5, BOX.y + 37.5, BOX_Z + 16, BOX_Z + 22), { tone: "hi" }));
  out.push(L(term.face([[x, BOX.y + 33.5, BOX_Z + 21], [x, BOX.y + 36.5, BOX_Z + 21]]), { tone: "hi" }));
  return out.join("");
}

function statusLamp() {
  const { P, S, L } = term;
  const [x, y] = LAMP;
  const lens = k.cylinder(x, y, 4.2, BOX_TOP + 2.2, 3.4, P, 28);
  return [
    S(k.cylinder(x, y, 6.2, BOX_TOP, 2.2, P, 28, 0.4), { tone: "mid" }),
    L(k.knurl(x, y, 6.2, BOX_TOP, BOX_TOP + 2.2, 28, P), { tone: "faint" }),
    S(lens, { tone: "hi" }),
    `<path data-part="lamp" class="sp-lamp" d="${lens.top}"/>`,
    L(k.ring(x, y, 4.2, BOX_TOP + 5.6, P, 28), { tone: "hi" }),
  ].join("");
}

/** The pulled plug lying on the plate, its cable running to a gland on the right edge. */
function plug() {
  const { P, S, L, D } = term;
  const out: string[] = [];
  const body: Plan = { x: SOCKET_X - 8, y: 24, w: 16, d: 16, r: 1.6 };
  out.push(`<path class="iso-halo" d="${k.haloOf(k.insetPlan(body, 1), 0, 0.1, P)}" style="filter:blur(4px)"/>`);
  // Prongs point back at the socket they came out of.
  for (const dx of [-2.7, 2.7]) {
    out.push(S(k.slabOf({ x: SOCKET_X + dx - 0.7, y: 17, w: 1.4, d: 7.4, r: 0.3 }, 4.4, 2.6, P, 1), { tone: "mid" }));
  }
  out.push(S(k.slabOf(body, 0, 11, P, 3, 0.8), { tone: "hi", lit: true, crease: "lo" }));
  // Grip ribs on the plug's sides.
  const ribs: string[] = [];
  for (let z = 3; z <= 8; z += 1.6) ribs.push(term.face([[body.x + body.w + 0.05, body.y + 4, z], [body.x + body.w + 0.05, body.y + body.d - 4, z]]));
  out.push(L(ribs.join(""), { tone: "lo" }));
  out.push(D([[SOCKET_X, body.y + 8, 11]], { size: 0.6, tone: "hi" }));
  // Strain-relief boot behind the plug.
  out.push(S(k.slabOf({ x: SOCKET_X - 4, y: body.y + body.d, w: 8, d: 7, r: 1.6 }, 2, 6, P, 3, 0.4), { tone: "mid" }));
  out.push(S(k.slabOf({ x: SOCKET_X - 2.6, y: body.y + body.d + 7, w: 5.2, d: 3, r: 1.2 }, 3, 3.6, P, 3), { tone: "mid" }));
  return out.join("");
}

const CABLE: Point3[] = [
  [SOCKET_X, 50, 4.8],
  [SOCKET_X + 2, 53, 2.6],
  [SOCKET_X + 14, 54, 2.2],
  [SOCKET_X + 40, 48, 2.2],
  [SOCKET_X + 66, 36, 2.2],
  [SOCKET_X + 86, 30, 2.4],
  [86, 30, 3.6],
];
const GLAND: Plan = { x: 86, y: 24, w: 12, d: 12, r: 2 };

function cable() {
  const { P, S, D } = term;
  // A smooth route through the waypoints, drawn as a tube: a dark core with a light stripe.
  const smooth: Point3[] = [];
  for (let i = 0; i < CABLE.length - 1; i++) {
    const a = CABLE[Math.max(0, i - 1)]!;
    const b = CABLE[i]!;
    const c = CABLE[i + 1]!;
    const d = CABLE[Math.min(CABLE.length - 1, i + 2)]!;
    for (let s = 0; s < 8; s++) {
      const t = s / 8;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = (p0: number, p1: number, p2: number, p3: number) =>
        0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
      smooth.push([cr(a[0], b[0], c[0], d[0]), cr(a[1], b[1], c[1], d[1]), cr(a[2], b[2], c[2], d[2])]);
    }
  }
  smooth.push(CABLE[CABLE.length - 1]!);
  const d = k.pathOf(smooth.map((p) => k.iso(p, P)));
  const out = [
    `<path class="sp-cable-shadow" d="${k.pathOf(smooth.map(([x, y]) => k.iso([x + 1.5, y + 1.5, 0], P)))}"/>`,
    `<path class="sp-cable" d="${d}"/>`,
    `<path class="sp-cable-core" d="${d}"/>`,
  ];
  // Cable gland on the plate edge: a block with a ring nut the cable passes into.
  out.push(S(k.slabOf(GLAND, 0, 9, P, 3, 0.5), { tone: "mid", crease: "lo" }));
  out.push(D(k.corners(GLAND, 2).map(([x, y]) => [x, y, 9] as Point3), { size: 0.4, tone: "lo" }));
  return out.join("");
}

/** The nut where the cable enters the gland: drawn after the cable so it covers the cable's end. */
function glandNut() {
  const { P, L } = term;
  return (
    `<path class="iso-fill" d="${k.pathOf(Array.from({ length: 20 }, (_, i) => {
      const a = (i / 20) * Math.PI * 2;
      return k.iso([GLAND.x - 0.1, 30 + Math.cos(a) * 3.4, 4.4 + Math.sin(a) * 3.4], P);
    }), true)}"/>` +
    L(k.sideRing([GLAND.x - 0.1, 30, 4.4], 3.4, "x", P, 20), { tone: "mid" }) +
    L(k.sideRing([GLAND.x - 0.1, 30, 4.4], 1.8, "x", P, 16), { tone: "lo" })
  );
}

export const TERMINAL_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: "A terminal block with its cable pulled out. The plug lies on the bench in front of its empty socket and the status lamp blinks.",
  body: [
    plate(term, TERM_PLATE, 9),
    ruler(term, -100, 40, TERM_PLATE.y + TERM_PLATE.d - 12),
    terminalBox(),
    statusLamp(),
    dialGauge(term, SIGNAL, BOX_TOP, SIGNAL_R),
    term.L(needle(term, SIGNAL, BOX_TOP, SIGNAL_R, 0), { tone: "hi" }),
    plug(),
    cable(),
    glandNut(),
  ],
});
