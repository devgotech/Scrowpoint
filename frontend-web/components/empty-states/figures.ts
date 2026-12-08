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

/** A cable through 3D waypoints, smoothed and drawn as a tube with its shadow on the floor. */
function cableSvg(P: Projection, route: Point3[]) {
  const smooth: Point3[] = [];
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[Math.max(0, i - 1)]!;
    const b = route[i]!;
    const c = route[i + 1]!;
    const d = route[Math.min(route.length - 1, i + 2)]!;
    for (let s = 0; s < 8; s++) {
      const t = s / 8;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = (p0: number, p1: number, p2: number, p3: number) =>
        0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
      smooth.push([cr(a[0], b[0], c[0], d[0]), cr(a[1], b[1], c[1], d[1]), cr(a[2], b[2], c[2], d[2])]);
    }
  }
  smooth.push(route[route.length - 1]!);
  const d = k.pathOf(smooth.map((p) => k.iso(p, P)));
  return [
    `<path class="sp-cable-shadow" d="${k.pathOf(smooth.map(([x, y]) => k.iso([x + 1.5, y + 1.5, 0], P)))}"/>`,
    `<path class="sp-cable" d="${d}"/>`,
    `<path class="sp-cable-core" d="${d}"/>`,
  ].join("");
}

function cable() {
  const { P, S, D } = term;
  const out = [cableSvg(P, CABLE)];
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

/* ------------------------------------------------------------------ */
/* 4. The empty escrow vault                                           */
/* ------------------------------------------------------------------ */

const VAULT_PLATE: Plan = { x: -112, y: -56, w: 224, d: 114, r: 7 };
const MONEY_Y = -6;
const MONEY_RAIL_X0 = -98;
const MONEY_RAIL_X1 = 98;
const MONEY_RAIL_H = 3;
const BUYER_X = -72;
const SELLER_X = 72;
const VAULT: Plan = { x: -32, y: -34, w: 64, d: 48, r: 3 };
const VAULT_Z = 34;
const VAULT_TOP = 76;
const VAULT_FRONT = VAULT.y + VAULT.d;
const VAULT_RIGHT = VAULT.x + VAULT.w;
const VAULT_LAMP: Plane = [20, -24];
const LEDGER: Plane = [84, 38];
const LEDGER_R = 9;
const SHUTTLE: Plan = { x: BUYER_X - 16, y: MONEY_Y - 11, w: 32, d: 22, r: 3 };
const SHUTTLE_TOP = 8;

const vaultP = k.fitProjection(
  [...k.boxCorners(VAULT_PLATE, -13, 0), ...k.boxCorners(VAULT, VAULT_Z, VAULT_TOP + 7)],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 56 },
);
const vlt = kitFor(vaultP);

function moneyRails() {
  const { P, S, D } = vlt;
  const out: string[] = [];
  for (const x of [MONEY_RAIL_X0 - 6, MONEY_RAIL_X1]) {
    const stop: Plan = { x, y: MONEY_Y - 13, w: 6, d: 26, r: 1.2 };
    out.push(S(k.slabOf(stop, 0, 8, P, 3, 0.5), { tone: "mid" }));
    out.push(D([[x + 3, MONEY_Y - 9, 8], [x + 3, MONEY_Y + 9, 8]], { size: 0.42 }));
  }
  for (const offset of [-9, 5]) {
    out.push(S(k.slabOf({ x: MONEY_RAIL_X0, y: MONEY_Y + offset, w: MONEY_RAIL_X1 - MONEY_RAIL_X0, d: 4, r: 1 }, 0, MONEY_RAIL_H, P, 3, 0.4), { tone: "mid" }));
    const bolts: Point3[] = [];
    for (let x = MONEY_RAIL_X0 + 10; x < MONEY_RAIL_X1 - 4; x += 36) bolts.push([x, MONEY_Y + offset + 2, MONEY_RAIL_H]);
    out.push(D(bolts, { size: 0.4, tone: "lo" }));
  }
  return out.join("");
}

/** The coin shuttle, parked at the buyer's end with its cradle empty. */
function emptyShuttle() {
  const { P, S, L, D } = vlt;
  const out = [`<path class="iso-halo" d="${k.haloOf(k.insetPlan(SHUTTLE, 3), MONEY_RAIL_H, 0.1, P)}" style="filter:blur(4px)"/>`];
  out.push(S(k.slabOf(SHUTTLE, MONEY_RAIL_H, SHUTTLE_TOP - MONEY_RAIL_H, P, 5, 0.6), { tone: "mid" }));
  out.push(D(k.corners(SHUTTLE, 3).map(([x, y]) => [x, y, SHUTTLE_TOP] as Point3), { size: 0.42, tone: "lo" }));
  // The cradle: a shallow ring where the coin stack would sit, and its centring pin.
  out.push(S(k.cylinder(BUYER_X, MONEY_Y, 10.6, SHUTTLE_TOP, 1, P, 44, 0.3), { tone: "mid" }));
  out.push(L(k.ring(BUYER_X, MONEY_Y, 9, SHUTTLE_TOP + 1, P, 44), { tone: "lo" }));
  out.push(L(k.ring(BUYER_X, MONEY_Y, 6.4, SHUTTLE_TOP + 1, P, 36), { tone: "faint" }));
  out.push(S(k.cylinder(BUYER_X, MONEY_Y, 1.4, SHUTTLE_TOP + 1, 1.6, P, 14), { tone: "mid" }));
  return out.join("");
}

function vaultLeg([x, y]: Plane) {
  const { P, S, L } = vlt;
  return (
    S(k.cylinder(x, y, 5, 0, 1.4, P, 24), { tone: "lo" }) +
    S(k.cylinder(x, y, 2.8, 1.4, VAULT_Z - 1.4, P, 24), { tone: "mid", crease: "none" }) +
    L(k.sideArc(x, y, 2.8, 9, P, 12), { tone: "faint" })
  );
}

/** The lock pin under the vault, lifted: there is nothing for it to hold. */
function liftedPin() {
  const { P, S, L } = vlt;
  return (
    S(k.cylinder(0, MONEY_Y, 4.6, VAULT_Z - 14, 1.4, P, 24), { tone: "mid" }) +
    S(k.cylinder(0, MONEY_Y, 3, VAULT_Z - 12.6, 12.6 - 4, P, 24), { tone: "mid", crease: "none" }) +
    S(k.cylinder(0, MONEY_Y, 5.4, VAULT_Z - 4, 4, P, 28, 0.4), { tone: "mid" }) +
    L(k.knurl(0, MONEY_Y, 5.4, VAULT_Z - 4, VAULT_Z, 26, P), { tone: "faint" })
  );
}

function vaultBody() {
  const { P, S, L, D } = vlt;
  const out: string[] = [];
  out.push(S(k.slabOf(VAULT, VAULT_Z, VAULT_TOP - VAULT_Z, P, 4, 1.2), { tone: "hi", crease: "lo" }));
  out.push(L(k.planOutline(k.insetPlan(VAULT, 4), VAULT_TOP, P, 3), { tone: "faint" }));
  out.push(D(k.corners(VAULT, 2.2).map(([x, y]) => [x, y, VAULT_TOP] as Point3), { size: 0.45 }));
  out.push(L(k.sideSeam(VAULT, VAULT_Z + 6, P, 4), { tone: "faint" }));

  // Door, hinges, wheel handle and keyhole on the front face.
  const y = VAULT_FRONT + 0.05;
  const door = { x0: -25, x1: 17, z0: VAULT_Z + 9, z1: VAULT_TOP - 7 };
  out.push(L(frontRect(vlt, y, door.x0, door.x1, door.z0, door.z1), { tone: "mid" }));
  out.push(L(frontRect(vlt, y, door.x0 + 2.2, door.x1 - 2.2, door.z0 + 2.2, door.z1 - 2.2), { tone: "faint" }));
  for (const z of [door.z0 + 3, door.z1 - 9]) out.push(S(k.cylinder(door.x0 - 1.4, y + 1.2, 1.4, z, 6, P, 16), { tone: "mid" }));
  const wheel: Point3 = [-4, y + 0.4, (door.z0 + door.z1) / 2];
  out.push(L(k.sideRing(wheel, 7.4, "y", P, 36), { tone: "hi" }));
  out.push(L(k.sideRing(wheel, 6.4, "y", P, 36), { tone: "lo" }));
  out.push(L(k.sideRing(wheel, 2, "y", P, 16), { tone: "mid" }));
  const spokes: string[] = [];
  const knobs: Point3[] = [];
  for (const turn of [0.25, 0.25 + 1 / 3, 0.25 + 2 / 3]) {
    const a = turn * Math.PI * 2;
    spokes.push(k.segment([wheel[0] + Math.cos(a) * 2, wheel[1], wheel[2] + Math.sin(a) * 2], [wheel[0] + Math.cos(a) * 6.4, wheel[1], wheel[2] + Math.sin(a) * 6.4], P));
    knobs.push([wheel[0] + Math.cos(a) * 7.4, wheel[1], wheel[2] + Math.sin(a) * 7.4]);
  }
  out.push(L(spokes.join(""), { tone: "mid" }), D(knobs, { size: 0.85, tone: "hi" }));
  out.push(L(k.sideRing([11, y + 0.2, wheel[2] + 5], 2.4, "y", P, 20), { tone: "mid" }));
  out.push(L(vlt.face([[11, y + 0.2, wheel[2] + 4.4], [11, y + 0.2, wheel[2] + 2.6]]), { tone: "mid" }));
  out.push(L(frontRect(vlt, y, -16, 8, VAULT_TOP - 5.4, VAULT_TOP - 1.4), { tone: "faint" }));
  out.push(k.faceTextSvg(k.sideMatrix([-4, y], VAULT_TOP - 2.3, P, "left"), "ESCROW", { size: 2.5, tone: "mid", anchor: "middle" }));

  // Vent slots and screws on the right face.
  const x = VAULT_RIGHT + 0.05;
  const vents: string[] = [];
  for (let z = VAULT_TOP - 10; z >= VAULT_TOP - 22; z -= 3) vents.push(vlt.face([[x, VAULT.y + 12, z], [x, VAULT_FRONT - 14, z]]));
  out.push(L(vents.join(""), { tone: "lo" }));
  out.push(D([[x, VAULT.y + 6, VAULT_Z + 4], [x, VAULT_FRONT - 6, VAULT_Z + 4], [x, VAULT.y + 6, VAULT_TOP - 4], [x, VAULT_FRONT - 6, VAULT_TOP - 4]], { size: 0.5 }));

  // Status lamp on top, dark: nothing is held.
  const [lx, ly] = VAULT_LAMP;
  out.push(S(k.cylinder(lx, ly, 5.2, VAULT_TOP, 2, P, 28, 0.4), { tone: "mid" }));
  out.push(S(k.cylinder(lx, ly, 3.6, VAULT_TOP + 2, 3.4, P, 28), { tone: "hi" }));
  out.push(L(k.ring(lx, ly, 3.6, VAULT_TOP + 5.4, P, 28), { tone: "hi" }));
  return out.join("");
}

/** Needle on the vault's ledger dial, as a share of full scale. */
export function vaultNeedle(share: number) {
  return needle(vlt, LEDGER, 0, LEDGER_R, share);
}

const VAULT_LEGS = k.corners(VAULT, 5);

export const VAULT_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: "An escrow vault with nothing in it: the coin shuttle is parked empty, the lock pin is up, the lamp is dark and the ledger dial reads zero.",
  body: [
    plate(vlt, VAULT_PLATE, 9),
    ruler(vlt, -100, 64, VAULT_PLATE.y + VAULT_PLATE.d - 13),
    ...[BUYER_X, SELLER_X].map((x) => {
      const mark: Plan = { x: x - 21, y: MONEY_Y - 15, w: 42, d: 30, r: 2 };
      return vlt.L(k.planOutline(mark, 0, vaultP, 3), { tone: "faint" }) + vlt.D(k.corners(mark, 2.5).map(([px, py]) => [px, py, 0] as Point3), { size: 0.4, tone: "lo" });
    }),
    VAULT_LEGS.filter(([, y]) => y < MONEY_Y).map(vaultLeg).join(""),
    moneyRails(),
    emptyShuttle(),
    liftedPin(),
    VAULT_LEGS.filter(([, y]) => y > MONEY_Y).map(vaultLeg).join(""),
    vaultBody(),
    dialGauge(vlt, LEDGER, 0, LEDGER_R),
    `<path data-part="needle" class="iso-line" data-tone="hi" d="${vaultNeedle(0)}" style="stroke-width:1.1"/>`,
  ],
});

/* ------------------------------------------------------------------ */
/* 5. The card index (404)                                             */
/* ------------------------------------------------------------------ */

const INDEX_PLATE: Plan = { x: -84, y: -62, w: 168, d: 134, r: 7 };
const CABINET: Plan = { x: -60, y: -50, w: 120, d: 56, r: 2.5 };
const CABINET_Z = 4;
const CABINET_TOP = 72;
const CABINET_FRONT = CABINET.y + CABINET.d;
const CABINET_RIGHT = CABINET.x + CABINET.w;
const DRAWER_COLS: Array<[number, number]> = [[-56, -2], [2, 56]];
const DRAWER_ROWS: Array<[number, number]> = [[CABINET_Z + 4, CABINET_Z + 32], [CABINET_Z + 36, CABINET_TOP - 4]];
/** The pulled drawer: bottom right, out by this much. */
const PULL = 52;
const TRAY_X0 = 4;
const TRAY_X1 = 54;
const TRAY_Z = CABINET_Z + 6;
const TRAY_WALL = 18;
const TRAY_FRONT = CABINET_FRONT + PULL - 2;
const CARD_Z1 = TRAY_Z + 25;
/** The pulled drawer's front is cut low, like a card tray, so the cards show above it. */
const TRAY_FRONT_TOP = TRAY_Z + 13;
const DIVIDER_Y = 30;
const GAP_TO = 43;

const indexP = k.fitProjection(
  [...k.boxCorners(INDEX_PLATE, -13, 0), ...k.boxCorners(CABINET, 0, CABINET_TOP + 4), ...k.boxCorners({ x: 2, y: 6, w: 54, d: PULL + 2, r: 0 }, 0, 34)],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 50 },
);
const idx = kitFor(indexP);

/** Label holder and pull on a drawer front at constant y. */
function drawerFace(y: number, x0: number, x1: number, z0: number, z1: number) {
  const { L, D } = idx;
  const cx = (x0 + x1) / 2;
  const top = z1 - Math.min(6, (z1 - z0) * 0.3);
  const pullZ = Math.max(z0 + 3, top - 10);
  return [
    L(frontRect(idx, y, x0, x1, z0, z1), { tone: "mid" }),
    L(frontRect(idx, y, x0 + 1.6, x1 - 1.6, z0 + 1.6, z1 - 1.6), { tone: "faint" }),
    L(frontRect(idx, y, cx - 8, cx + 8, top - 4.4, top), { tone: "mid" }),
    L(idx.face([[cx - 6.4, y, top - 2.2], [cx + 6.4, y, top - 2.2]]), { tone: "faint" }),
    D([[cx - 9.4, y, top - 2.2], [cx + 9.4, y, top - 2.2]], { size: 0.45 }),
    L(idx.face([[cx - 6, y + 1, pullZ], [cx + 6, y + 1, pullZ]]), { tone: "hi" }),
    D([[cx - 6, y + 1, pullZ], [cx + 6, y + 1, pullZ]], { size: 0.7, tone: "hi" }),
  ].join("");
}

function cabinet() {
  const { P, S, L, D } = idx;
  const out: string[] = [];
  const plinth = k.insetPlan(CABINET, -2);
  out.push(S(k.slabOf(plinth, 0, CABINET_Z, P, 3, 0.5), { tone: "lo" }));
  out.push(S(k.slabOf(CABINET, CABINET_Z, CABINET_TOP - CABINET_Z, P, 3, 1), { tone: "mid", crease: "lo" }));
  out.push(L(k.planOutline(k.insetPlan(CABINET, 4), CABINET_TOP, P, 3), { tone: "faint" }));
  out.push(D(k.corners(CABINET, 2.2).map(([x, y]) => [x, y, CABINET_TOP] as Point3), { size: 0.45 }));
  // Brass maker's plate on the top.
  out.push(L(k.planOutline({ x: -16, y: CABINET.y + 6, w: 32, d: 8, r: 0.8 }, CABINET_TOP, P, 2), { tone: "lo" }));
  out.push(k.faceTextSvg(k.topMatrix([0, CABINET.y + 11.4], CABINET_TOP, P), "INDEX", { size: 3.2, tone: "mid", anchor: "middle" }));

  const y = CABINET_FRONT + 0.05;
  for (const [x0, x1] of DRAWER_COLS) {
    for (const [z0, z1] of DRAWER_ROWS) {
      if (x0 > 0 && z0 < CABINET_Z + 10) {
        // The pulled drawer's opening: a dark hole in the face.
        out.push(`<path class="iso-shade" data-shade="0" d="${frontRect(idx, y, x0, x1, z0, z1)}"/>`);
        out.push(L(frontRect(idx, y, x0, x1, z0, z1), { tone: "lo" }));
        continue;
      }
      out.push(drawerFace(y, x0, x1, z0, z1));
    }
  }
  // Side screws.
  const x = CABINET_RIGHT + 0.05;
  out.push(D([[x, CABINET.y + 6, CABINET_Z + 5], [x, CABINET_FRONT - 6, CABINET_Z + 5], [x, CABINET.y + 6, CABINET_TOP - 5], [x, CABINET_FRONT - 6, CABINET_TOP - 5]], { size: 0.5 }));
  out.push(L(rightRect(idx, x, CABINET.y + 10, CABINET_FRONT - 10, CABINET_Z + 10, CABINET_TOP - 10), { tone: "faint" }));
  return out.join("");
}

/** One index card standing across the tray at depth y. */
function card(y: number, z1 = CARD_Z1, tone: k.Tone = "hi") {
  return idx.S(k.slabOf({ x: TRAY_X0 + 3, y, w: TRAY_X1 - TRAY_X0 - 6, d: 0.6, r: 0.2 }, TRAY_Z + 2, z1 - TRAY_Z - 2, indexP, 1), { tone, crease: "none" });
}

function pulledDrawer() {
  const { P, S, L, D } = idx;
  const out: string[] = [];
  const y0 = CABINET_FRONT;
  const depth = TRAY_FRONT - y0;
  out.push(`<path class="iso-halo" d="${k.haloOf({ x: TRAY_X0, y: y0, w: TRAY_X1 - TRAY_X0, d: depth, r: 1 }, 0, 0.1, P)}" style="filter:blur(5px)"/>`);
  // Left wall and floor of the tray, then the rod the cards are threaded on.
  out.push(S(k.slabOf({ x: TRAY_X0, y: y0, w: 2, d: depth, r: 0.4 }, TRAY_Z, TRAY_WALL, P, 2), { tone: "mid" }));
  out.push(S(k.slabOf({ x: TRAY_X0, y: y0, w: TRAY_X1 - TRAY_X0, d: depth, r: 0.4 }, TRAY_Z, 2, P, 2), { tone: "mid", crease: "none" }));
  const rodX = (TRAY_X0 + TRAY_X1) / 2;
  out.push(S(k.slabOf({ x: rodX - 0.8, y: y0, w: 1.6, d: depth, r: 0.8 }, TRAY_Z + 5, 1.6, P, 4), { tone: "mid", crease: "none" }));
  // Cards up to the 404 divider; behind it, nothing.
  for (let y = y0 + 2; y < DIVIDER_Y - 1; y += 2.6) out.push(card(y));
  out.push(card(DIVIDER_Y, CARD_Z1, "mid"));
  const tab: Plan = { x: rodX - 8, y: DIVIDER_Y, w: 16, d: 0.6, r: 0.2 };
  out.push(S(k.slabOf(tab, CARD_Z1 - 0.2, 6, P, 1), { tone: "mid", crease: "none" }));
  out.push(k.faceTextSvg(k.sideMatrix([rodX, DIVIDER_Y + 0.65], CARD_Z1 + 1.6, P, "left"), "404", { size: 3.6, tone: "hi", anchor: "middle" }));
  // The empty stretch: two faint guide marks on the floor where a card should stand.
  out.push(L(k.lineOnTop([TRAY_X0 + 4, DIVIDER_Y + 5], [TRAY_X1 - 4, DIVIDER_Y + 5], TRAY_Z + 2, P), { tone: "faint", dashed: true }));
  for (let y = GAP_TO; y < TRAY_FRONT - 1.5; y += 2.6) out.push(card(y));
  // Right wall, near the viewer, then the drawer front with its label and pull.
  out.push(S(k.slabOf({ x: TRAY_X1 - 2, y: y0, w: 2, d: depth, r: 0.4 }, TRAY_Z, TRAY_WALL, P, 2), { tone: "mid" }));
  const [fx0, fx1] = DRAWER_COLS[1]!;
  const fz0 = DRAWER_ROWS[0]![0];
  out.push(S(k.slabOf({ x: fx0, y: TRAY_FRONT, w: fx1 - fx0, d: 3, r: 0.6 }, fz0, TRAY_FRONT_TOP - fz0, P, 2, 0.4), { tone: "mid", crease: "lo" }));
  out.push(drawerFace(TRAY_FRONT + 3.05, fx0, fx1, fz0, TRAY_FRONT_TOP));
  // The rod's knurled end nut on the drawer front.
  out.push(L(k.sideRing([rodX + 14, TRAY_FRONT + 3.05, fz0 + 4], 1.4, "y", P, 14), { tone: "mid" }));
  out.push(D([[rodX + 14, TRAY_FRONT + 3.05, fz0 + 4]], { size: 0.5, tone: "hi" }));
  return out.join("");
}

export const INDEX_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: "A card-index cabinet with one drawer pulled out. The cards run up to a divider marked 404, and the place behind it is empty.",
  body: [plate(idx, INDEX_PLATE, 9), ruler(idx, -74, -8, INDEX_PLATE.y + INDEX_PLATE.d - 13), cabinet(), pulledDrawer()],
});

/* ------------------------------------------------------------------ */
/* 6. The parcel scale (seller: no orders yet)                         */
/* ------------------------------------------------------------------ */

const SCALE_PLATE: Plan = { x: -104, y: -56, w: 208, d: 114, r: 7 };
const SCALE_BASE: Plan = { x: -60, y: -38, w: 72, d: 58, r: 5 };
const SCALE_BASE_TOP = 10;
const PLATFORM: Plan = { x: -56, y: -36, w: 64, d: 42, r: 3 };
const PLATFORM_Z = 14;
const PLATFORM_TOP = 17.5;
const CONSOLE: Plan = { x: -54, y: 8, w: 60, d: 10, r: 2 };
const CONSOLE_TOP = 15;
const SHEETS: Plan = { x: 24, y: -42, w: 58, d: 44, r: 0.6 };
const LABEL_ROLL: Plane = [62, 26];

const scaleP = k.fitProjection(
  [...k.boxCorners(SCALE_PLATE, -13, 0), ...k.boxCorners(SCALE_BASE, 0, PLATFORM_TOP + 4)],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 54 },
);
const scl = kitFor(scaleP);

function parcelScale() {
  const { P, S, L, D } = scl;
  const out: string[] = [];
  out.push(`<path class="iso-halo" d="${k.haloOf(k.insetPlan(SCALE_BASE, 4), 0, 0.1, P)}" style="filter:blur(5px)"/>`);
  out.push(S(k.slabOf(SCALE_BASE, 0, SCALE_BASE_TOP, P, 5, 1.2), { tone: "mid", crease: "lo" }));
  out.push(L(k.sideSeam(SCALE_BASE, 3, P, 5), { tone: "faint" }));
  out.push(D(k.corners(SCALE_BASE, 3).map(([x, y]) => [x, y, SCALE_BASE_TOP] as Point3), { size: 0.45 }));
  // Load cell column under the platform.
  out.push(S(k.cylinder(-24, -15, 7.5, SCALE_BASE_TOP, 1, P, 28), { tone: "lo" }));
  out.push(S(k.cylinder(-24, -15, 5.5, SCALE_BASE_TOP + 1, PLATFORM_Z - SCALE_BASE_TOP - 1, P, 28), { tone: "mid", crease: "none" }));
  // The empty platform: the part to watch.
  out.push(`<path class="iso-halo" d="${k.haloOf(k.insetPlan(PLATFORM, 3), SCALE_BASE_TOP, 0.1, P)}" style="filter:blur(3px)"/>`);
  out.push(S(k.slabOf(PLATFORM, PLATFORM_Z, PLATFORM_TOP - PLATFORM_Z, P, 4, 0.8), { tone: "hi", lit: true, crease: "lo" }));
  const deck = k.insetPlan(PLATFORM, 3.5);
  out.push(L(k.planOutline(deck, PLATFORM_TOP, P, 3), { tone: "mid" }));
  const ribs: string[] = [];
  for (let x = deck.x + 5; x < deck.x + deck.w - 2; x += 5) ribs.push(k.lineOnTop([x, deck.y], [x, deck.y + deck.d], PLATFORM_TOP, P));
  out.push(L(ribs.join(""), { tone: "faint" }));
  out.push(D(k.corners(PLATFORM, 1.8).map(([x, y]) => [x, y, PLATFORM_TOP] as Point3), { size: 0.45, tone: "lo" }));

  // Console: a display reading zero and two buttons.
  out.push(S(k.slabOf(CONSOLE, SCALE_BASE_TOP, CONSOLE_TOP - SCALE_BASE_TOP, P, 3, 0.5), { tone: "mid" }));
  const lcd: Plan = { x: CONSOLE.x + 3, y: CONSOLE.y + 1.6, w: 32, d: 6.8, r: 0.6 };
  out.push(S(k.slabOf(lcd, CONSOLE_TOP, 0.3, P, 2), { tone: "lo", crease: "none", flat: true }));
  out.push(k.faceTextSvg(k.topMatrix([lcd.x + lcd.w - 2, lcd.y + 4.4], CONSOLE_TOP + 0.3, P), "0.00 kg", { size: 4.6, tone: "hi", anchor: "end" }));
  for (const x of [CONSOLE.x + 42, CONSOLE.x + 51]) {
    out.push(S(k.cylinder(x, CONSOLE.y + 5, 2.2, CONSOLE_TOP, 1, P, 18, 0.3), { tone: "hi" }));
  }
  out.push(D([[CONSOLE.x + 38, CONSOLE.y + 2.5, CONSOLE_TOP]], { size: 0.55, tone: "lo" }));
  return out.join("");
}

/** Flat-packed boxes waiting to be folded, and a roll of shipping labels. */
function packing() {
  const { P, S, L, D } = scl;
  const out: string[] = [];
  for (let i = 0; i < 3; i++) {
    const sheet: Plan = { ...SHEETS, x: SHEETS.x + i * 1.6, y: SHEETS.y + i * 1.2 };
    out.push(S(k.slabOf(sheet, i * 1.2, 1.2, P, 1), { tone: i === 2 ? "mid" : "lo", crease: "none" }));
  }
  const top: Plan = { ...SHEETS, x: SHEETS.x + 3.2, y: SHEETS.y + 2.4 };
  const z = 3.6;
  out.push(L(
    k.lineOnTop([top.x + 16, top.y], [top.x + 16, top.y + top.d], z, P) +
      k.lineOnTop([top.x + 38, top.y], [top.x + 38, top.y + top.d], z, P) +
      k.lineOnTop([top.x, top.y + 13], [top.x + top.w, top.y + 13], z, P),
    { tone: "faint", dashed: true },
  ));
  const [rx, ry] = LABEL_ROLL;
  out.push(S(k.cylinder(rx, ry, 9.5, 0, 12, P, 40, 0.4), { tone: "hi", crease: "lo" }));
  out.push(L(k.ring(rx, ry, 7.5, 12, P, 36), { tone: "faint" }));
  out.push(L(k.ring(rx, ry, 3.4, 12, P, 24), { tone: "mid" }));
  out.push(L(k.sideArc(rx, ry, 9.5, 4, P, 20) + k.sideArc(rx, ry, 9.5, 8, P, 20), { tone: "faint" }));
  out.push(D([[rx, ry, 12]], { size: 0.5 }));
  return out.join("");
}

export const SCALE_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: "A parcel scale with nothing on it, reading 0.00 kg, beside flat-packed boxes and a roll of shipping labels.",
  body: [plate(scl, SCALE_PLATE, 9), ruler(scl, -92, 20, SCALE_PLATE.y + SCALE_PLATE.d - 13), packing(), parcelScale()],
});

/* ------------------------------------------------------------------ */
/* 7. The cash drawer (seller wallet: no payouts yet)                  */
/* ------------------------------------------------------------------ */

const TILL_PLATE: Plan = { x: -96, y: -60, w: 192, d: 126, r: 7 };
const TILL: Plan = { x: -62, y: -52, w: 124, d: 46, r: 3 };
const TILL_TOP = 32;
const TILL_FRONT = TILL.y + TILL.d;
const TILL_RIGHT = TILL.x + TILL.w;
const TILL_PULL = 44;
const DRAWER_X0 = -56;
const DRAWER_X1 = 56;
const DRAWER_Z = 4;
const DRAWER_FRONT = TILL_FRONT + TILL_PULL;
const TILL_DIAL: Plane = [78, 46];
const TILL_DIAL_R = 8;

const tillP = k.fitProjection(
  [...k.boxCorners(TILL_PLATE, -13, 0), ...k.boxCorners(TILL, 0, TILL_TOP + 2)],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 52 },
);
const till = kitFor(tillP);

function tillBody() {
  const { P, S, L, D } = till;
  const out: string[] = [];
  out.push(S(k.slabOf(TILL, 0, TILL_TOP, P, 3, 1.2), { tone: "mid", crease: "lo" }));
  out.push(L(k.planOutline(k.insetPlan(TILL, 4), TILL_TOP, P, 3), { tone: "faint" }));
  out.push(D(k.corners(TILL, 2.2).map(([x, y]) => [x, y, TILL_TOP] as Point3), { size: 0.45 }));
  // Receipt slot and a key switch on the top.
  out.push(L(k.planOutline({ x: -30, y: TILL.y + 10, w: 40, d: 2.4, r: 1.2 }, TILL_TOP, P, 3), { tone: "mid" }));
  out.push(L(k.ring(32, TILL.y + 14, 4, TILL_TOP, P, 24) + k.ring(32, TILL.y + 14, 2.4, TILL_TOP, P, 20), { tone: "mid" }));
  out.push(L(k.lineOnTop([32, TILL.y + 12.4], [32, TILL.y + 15.6], TILL_TOP, P), { tone: "hi" }));
  const y = TILL_FRONT + 0.05;
  out.push(`<path class="iso-shade" data-shade="0" d="${frontRect(till, y, DRAWER_X0 - 2, DRAWER_X1 + 2, DRAWER_Z - 1, DRAWER_Z + 15)}"/>`);
  out.push(L(frontRect(till, y, DRAWER_X0 - 2, DRAWER_X1 + 2, DRAWER_Z - 1, DRAWER_Z + 15), { tone: "lo" }));
  out.push(L(till.face([[TILL.x + 4, y, TILL_TOP - 6], [TILL_RIGHT - 4, y, TILL_TOP - 6]]), { tone: "faint" }));
  // Vents on the right face.
  const x = TILL_RIGHT + 0.05;
  const vents: string[] = [];
  for (let z = TILL_TOP - 8; z >= 10; z -= 3) vents.push(till.face([[x, TILL.y + 10, z], [x, TILL_FRONT - 10, z]]));
  out.push(L(vents.join(""), { tone: "lo" }));
  return out.join("");
}

function cashDrawer() {
  const { P, S, L, D } = till;
  const out: string[] = [];
  const depth = DRAWER_FRONT - TILL_FRONT;
  const y0 = TILL_FRONT;
  out.push(`<path class="iso-halo" d="${k.haloOf({ x: DRAWER_X0, y: y0, w: DRAWER_X1 - DRAWER_X0, d: depth, r: 1 }, 0, 0.1, P)}" style="filter:blur(5px)"/>`);
  out.push(S(k.slabOf({ x: DRAWER_X0, y: y0, w: 2, d: depth, r: 0.4 }, DRAWER_Z, 7, P, 2), { tone: "mid" }));
  out.push(S(k.slabOf({ x: DRAWER_X0, y: y0, w: DRAWER_X1 - DRAWER_X0, d: depth, r: 0.4 }, DRAWER_Z, 2, P, 2), { tone: "hi", crease: "none" }));
  const floor = DRAWER_Z + 2;
  // Back row: five coin cups, all empty.
  for (const x of [-40, -20, 0, 20, 40]) {
    out.push(L(k.ring(x, y0 + 9, 6.4, floor, P, 32), { tone: "mid" }));
    out.push(L(k.ring(x, y0 + 9, 4.6, floor, P, 28), { tone: "faint" }));
    out.push(D([[x, y0 + 9, floor]], { size: 0.45, tone: "lo" }));
  }
  out.push(S(k.slabOf({ x: DRAWER_X0 + 2, y: y0 + 17, w: DRAWER_X1 - DRAWER_X0 - 4, d: 1.4, r: 0.3 }, floor, 4, P, 1), { tone: "mid", crease: "none" }));
  // Front row: four note bays with spring clips lying flat, nothing under them.
  for (const x of [-28, 0, 28]) out.push(S(k.slabOf({ x: x - 0.7, y: y0 + 18.4, w: 1.4, d: depth - 18.4, r: 0.3 }, floor, 4, P, 1), { tone: "mid", crease: "none" }));
  for (const cx of [-42, -14, 14, 42]) {
    out.push(S(k.slabOf({ x: cx - 9, y: y0 + 31, w: 18, d: 1.6, r: 0.6 }, floor + 2.2, 1, P, 2), { tone: "hi" }));
    out.push(D([[cx - 9.6, y0 + 31.8, floor + 2.6], [cx + 9.6, y0 + 31.8, floor + 2.6]], { size: 0.5 }));
  }
  out.push(S(k.slabOf({ x: DRAWER_X1 - 2, y: y0, w: 2, d: depth, r: 0.4 }, DRAWER_Z, 7, P, 2), { tone: "mid" }));
  // Drawer front with its lock and pull.
  // Drawer front, cut low like a till tray, with its lock and pull.
  out.push(S(k.slabOf({ x: DRAWER_X0 - 2, y: DRAWER_FRONT, w: DRAWER_X1 - DRAWER_X0 + 4, d: 3, r: 0.6 }, DRAWER_Z - 1, 10, P, 2, 0.4), { tone: "mid", crease: "lo" }));
  const y = DRAWER_FRONT + 3.05;
  out.push(L(frontRect(till, y, DRAWER_X0 + 1, DRAWER_X1 - 1, DRAWER_Z, DRAWER_Z + 8), { tone: "faint" }));
  out.push(L(till.face([[-12, y + 1, DRAWER_Z + 3.4], [12, y + 1, DRAWER_Z + 3.4]]), { tone: "hi" }));
  out.push(D([[-12, y + 1, DRAWER_Z + 3.4], [12, y + 1, DRAWER_Z + 3.4]], { size: 0.75, tone: "hi" }));
  out.push(L(k.sideRing([40, y, DRAWER_Z + 4.4], 1.8, "y", P, 16), { tone: "mid" }));
  out.push(L(till.face([[40, y, DRAWER_Z + 4], [40, y, DRAWER_Z + 2.8]]), { tone: "mid" }));
  return out.join("");
}

/** Needle on the payout counter, as a share of full scale. */
export function tillNeedle(share: number) {
  return needle(till, TILL_DIAL, 0, TILL_DIAL_R, share);
}

export const TILL_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: "A cash drawer pulled open with its coin cups and note bays empty, beside a payout counter at zero.",
  body: [
    plate(till, TILL_PLATE, 9),
    ruler(till, -84, 36, TILL_PLATE.y + TILL_PLATE.d - 13),
    tillBody(),
    cashDrawer(),
    dialGauge(till, TILL_DIAL, 0, TILL_DIAL_R),
    `<path data-part="needle" class="iso-line" data-tone="hi" d="${tillNeedle(0)}" style="stroke-width:1.1"/>`,
  ],
});

/* ------------------------------------------------------------------ */
/* 8. The letter tray and bell (no notifications)                      */
/* ------------------------------------------------------------------ */

const TRAY_PLATE: Plan = { x: -100, y: -56, w: 200, d: 112, r: 7 };
const TRAY: Plan = { x: -72, y: -40, w: 84, d: 58, r: 2 };
const TRAY_WALL_H = 11;
const UPPER_Z = 28;
const BELL: Plane = [50, 20];
const SPIKE: Plane = [62, -26];

const trayP = k.fitProjection(
  [...k.boxCorners(TRAY_PLATE, -13, 0), ...k.boxCorners(TRAY, 0, UPPER_Z + TRAY_WALL_H + 2)],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 52 },
);
const tray = kitFor(trayP);

function trayLevel(z: number, label: string | null, inside: string = "") {
  const { P, S, L, D } = tray;
  const out: string[] = [];
  const floorTop = z + 1.6;
  out.push(S(k.slabOf(TRAY, z, 1.6, P, 2, 0.3), { tone: "mid" }));
  out.push(S(k.slabOf({ x: TRAY.x, y: TRAY.y, w: TRAY.w, d: 2, r: 0.4 }, floorTop, TRAY_WALL_H, P, 2), { tone: "mid" }));
  out.push(S(k.slabOf({ x: TRAY.x, y: TRAY.y, w: 2, d: TRAY.d, r: 0.4 }, floorTop, TRAY_WALL_H, P, 2), { tone: "mid" }));
  // The empty floor: a faint inset and the two pressed ribs that keep letters flat.
  const bed = { x: TRAY.x + 5, y: TRAY.y + 5, w: TRAY.w - 10, d: TRAY.d - 10, r: 1 };
  out.push(L(k.planOutline(bed, floorTop, P, 2), { tone: "faint" }));
  out.push(L(k.lineOnTop([bed.x + 6, bed.y + 4], [bed.x + 6, bed.y + bed.d - 4], floorTop, P) + k.lineOnTop([bed.x + bed.w - 6, bed.y + 4], [bed.x + bed.w - 6, bed.y + bed.d - 4], floorTop, P), { tone: "lo" }));
  // Anything standing inside the back corners (the posts), before the near wall covers it.
  out.push(inside);
  out.push(S(k.slabOf({ x: TRAY.x + TRAY.w - 2, y: TRAY.y, w: 2, d: TRAY.d, r: 0.4 }, floorTop, TRAY_WALL_H, P, 2), { tone: "mid" }));
  // Low front lip with a label holder.
  const lip: Plan = { x: TRAY.x + 18, y: TRAY.y + TRAY.d - 2, w: TRAY.w - 36, d: 2, r: 0.4 };
  out.push(S(k.slabOf(lip, floorTop, 5, P, 2), { tone: "mid" }));
  const y = lip.y + lip.d + 0.05;
  out.push(L(frontRect(tray, y, -40, -20, floorTop + 1, floorTop + 4), { tone: "lo" }));
  if (label) out.push(k.faceTextSvg(k.sideMatrix([-30, y], floorTop + 3.4, P, "left"), label, { size: 2.2, tone: "mid", anchor: "middle" }));
  out.push(D([[TRAY.x + 3, TRAY.y + TRAY.d - 3, floorTop], [TRAY.x + TRAY.w - 3, TRAY.y + TRAY.d - 3, floorTop]], { size: 0.4, tone: "lo" }));
  return out.join("");
}

/** A post standing on the lower tray's floor, in a corner, carrying the upper tray. */
function trayPost([x, y]: Plane) {
  const { P, S, D } = tray;
  return (
    S(k.cylinder(x, y, 2.4, 1.6, 1, P, 18), { tone: "lo" }) +
    S(k.cylinder(x, y, 1.5, 2.6, UPPER_Z - 2.6, P, 16), { tone: "mid", crease: "none" }) +
    D([[x, y, 2.6]], { size: 0.35, tone: "lo" })
  );
}

function deskBell() {
  const { P, S, L, D } = tray;
  const [x, y] = BELL;
  const out = [`<path class="iso-halo" d="${k.haloOf({ x: x - 10, y: y - 10, w: 20, d: 20, r: 10 }, 0, 0.1, P)}" style="filter:blur(4px)"/>`];
  out.push(S(k.cylinder(x, y, 11, 0, 3, P, 40, 0.5), { tone: "mid" }));
  out.push(L(k.knurl(x, y, 11, 0.6, 2.4, 44, P, 0.3), { tone: "faint" }));
  // The dome in four steps, then the plunger.
  const tiers: Array<[number, number, number]> = [[9.2, 3, 3], [7.8, 6, 2.4], [6, 8.4, 1.8], [3.8, 10.2, 1.2]];
  for (const [r, z, h] of tiers) out.push(S(k.cylinder(x, y, r, z, h, P, 40, 0.3), { tone: "hi", lit: true, crease: "none" }));
  out.push(S(k.cylinder(x, y, 1, 11.4, 3.4, P, 12), { tone: "mid", crease: "none" }));
  out.push(S(k.cylinder(x, y, 2.4, 14.8, 1.6, P, 18, 0.3), { tone: "hi" }));
  out.push(D([[x, y, 16.4]], { size: 0.45 }));
  return out.join("");
}

function memoSpike() {
  const { P, S, L } = tray;
  const [x, y] = SPIKE;
  return (
    S(k.cylinder(x, y, 6.5, 0, 2.4, P, 32, 0.4), { tone: "mid" }) +
    L(k.ring(x, y, 4.6, 2.4, P, 28), { tone: "faint" }) +
    S(k.cylinder(x, y, 0.6, 2.4, 20, P, 10), { tone: "hi", crease: "none" })
  );
}

const TRAY_POSTS: Plane[] = [
  [TRAY.x + 4.5, TRAY.y + 4.5],
  [TRAY.x + TRAY.w - 4.5, TRAY.y + 4.5],
  [TRAY.x + 4.5, TRAY.y + TRAY.d - 4.5],
  [TRAY.x + TRAY.w - 4.5, TRAY.y + TRAY.d - 4.5],
];

export const TRAY_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: "A two-tier letter tray with nothing in either tier, beside a desk bell and an empty memo spike.",
  body: [
    plate(tray, TRAY_PLATE, 9),
    ruler(tray, -88, 24, TRAY_PLATE.y + TRAY_PLATE.d - 13),
    memoSpike(),
    // Posts inside the right wall go in before it; the front-left one is clear of every wall.
    trayLevel(0, null, [TRAY_POSTS[0]!, TRAY_POSTS[1]!, TRAY_POSTS[3]!].map(trayPost).join("")),
    trayPost(TRAY_POSTS[2]!),
    trayLevel(UPPER_Z, "INBOX"),
    deskBell(),
  ],
});

/* ------------------------------------------------------------------ */
/* 9. The intercoms (escrow chat: no messages yet)                     */
/* ------------------------------------------------------------------ */

const TALK_PLATE: Plan = { x: -112, y: -48, w: 224, d: 100, r: 7 };
const TALK_W = 46;
const TALK_D = 32;
const TALK_H = 22;
const TALK_Y = -30;
const TALK_LEFT = -62;
const TALK_RIGHT = 52;

const talkP = k.fitProjection(
  [...k.boxCorners(TALK_PLATE, -13, 0), ...k.boxCorners({ x: TALK_LEFT - 23, y: TALK_Y, w: TALK_RIGHT - TALK_LEFT + 46, d: TALK_D, r: 0 }, 0, TALK_H + 6)],
  WIDTH,
  HEIGHT,
  { pad: 18, azimuth: 50 },
);
const talk = kitFor(talkP);

function intercom(cx: number, label: string) {
  const { P, S, L, D } = talk;
  const unit: Plan = { x: cx - TALK_W / 2, y: TALK_Y, w: TALK_W, d: TALK_D, r: 4 };
  const front = unit.y + unit.d + 0.05;
  const out = [`<path class="iso-halo" d="${k.haloOf(k.insetPlan(unit, 3), 0, 0.1, P)}" style="filter:blur(5px)"/>`];
  out.push(S(k.slabOf(unit, 0, TALK_H, P, 5, 1.4), { tone: "mid", crease: "lo" }));
  out.push(L(k.sideSeam(unit, 4, P, 5), { tone: "faint" }));
  // Speaker grille on the front: a field of holes in a frame.
  out.push(L(frontRect(talk, front, cx - 18, cx + 4, 6.5, TALK_H - 4), { tone: "lo" }));
  const holes: Point3[] = [];
  for (let x = cx - 16; x <= cx + 2.1; x += 2.6) for (let z = 8.5; z <= TALK_H - 5.9; z += 2.6) holes.push([x, front, z]);
  out.push(D(holes, { size: 0.42, tone: "lo" }));
  out.push(L(frontRect(talk, front, cx + 8, cx + 19, 13, 16.5), { tone: "faint" }));
  out.push(k.faceTextSvg(k.sideMatrix([cx + 13.5, front], 15.8, P, "left"), label, { size: 1.9, tone: "mid", anchor: "middle" }));
  out.push(L(k.sideRing([cx + 13.5, front, 8.6], 2, "y", P, 16), { tone: "mid" }));
  // Top: talk bar, volume knob and a dark call lamp.
  const top = TALK_H;
  out.push(S(k.slabOf({ x: cx - 16, y: TALK_Y + 14, w: 22, d: 9, r: 2 }, top, 2.4, P, 3, 0.4), { tone: "hi", crease: "lo" }));
  out.push(S(k.cylinder(cx + 13, TALK_Y + 18, 3.6, top, 3.4, P, 24, 0.4), { tone: "mid" }));
  out.push(L(k.knurl(cx + 13, TALK_Y + 18, 3.6, top, top + 3.4, 22, P), { tone: "lo" }));
  out.push(D([[cx + 13, TALK_Y + 18 - 2.2, top + 3.4]], { size: 0.45, tone: "hi" }));
  out.push(S(k.cylinder(cx + 13, TALK_Y + 6, 2.8, top, 1.2, P, 20), { tone: "mid" }));
  out.push(S(k.cylinder(cx + 13, TALK_Y + 6, 1.9, top + 1.2, 1.4, P, 20), { tone: "hi" }));
  out.push(D(k.corners(unit, 3).map(([x, y]) => [x, y, top] as Point3), { size: 0.42 }));
  return out.join("");
}

const TALK_CABLE: Point3[] = [
  [TALK_LEFT + TALK_W / 2, TALK_Y + 10, 6],
  [TALK_LEFT + TALK_W / 2 + 5, TALK_Y + 12, 2.2],
  [TALK_LEFT + TALK_W / 2 + 10, TALK_Y + 30, 2.2],
  [-6, 30, 2.2],
  [14, 28, 2.2],
  [TALK_RIGHT - TALK_W / 2 - 8, 10, 2.2],
  [TALK_RIGHT - TALK_W / 2 - 3, TALK_Y + 12, 2.4],
  [TALK_RIGHT - TALK_W / 2 + 1, TALK_Y + 10, 6],
];

/** The grommet where the cable leaves the left unit's right face. */
function grommet() {
  const { P, L } = talk;
  const at: Point3 = [TALK_LEFT + TALK_W / 2 + 0.05, TALK_Y + 10, 6];
  return (
    `<path class="iso-fill" d="${k.pathOf(Array.from({ length: 18 }, (_, i) => {
      const a = (i / 18) * Math.PI * 2;
      return k.iso([at[0], at[1] + Math.cos(a) * 3, at[2] + Math.sin(a) * 3], P);
    }), true)}"/>` +
    L(k.sideRing(at, 3, "x", P, 18), { tone: "mid" }) +
    L(k.sideRing(at, 1.6, "x", P, 14), { tone: "lo" })
  );
}

export const TALK_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label: "Two desk intercoms, one for the buyer and one for the seller, joined by a cable. Both call lamps are dark.",
  body: [
    plate(talk, TALK_PLATE, 9),
    ruler(talk, -100, -20, TALK_PLATE.y + TALK_PLATE.d - 12),
    intercom(TALK_LEFT, "BUYER"),
    cableSvg(talkP, TALK_CABLE),
    grommet(),
    intercom(TALK_RIGHT, "SELLER"),
  ],
});
