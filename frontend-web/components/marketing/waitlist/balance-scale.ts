/**
 * Fig 2, who goes first: a balance scale. The buyer's coins hang on the
 * left pan and the seller's parcel on the right. Whoever goes first tips the
 * beam their way and carries the risk; two escrow props rise under both pans
 * and hold it level.
 *
 * World units, x along the beam, y toward the front, z up. The beam and the
 * props are rebuilt each frame; the pans only translate.
 */
import * as k from "@/components/iso/iso-kit";
import type { Plan, Point3, SolidStyle, LineStyle } from "@/components/iso/iso-kit";

export const WIDTH = 620;
export const HEIGHT = 450;

const PLATE: Plan = { x: -106, y: -44, w: 212, d: 88, r: 8 };
const PLATE_H = 8;
const FOOT_H = 4;

const PIVOT: Point3 = [0, 0, 78];
const HALF = 66;
const HANG = 62;
const BEAM_T = 2.6;
const BEAM_D = 3.2;
const EYE_DROP = 5;
const STRING = 38;

const PAN_R = 19;
const PAN_H = 2.6;
// Pan bottom when the beam is level.
const PAN_Z = PIVOT[2] - EYE_DROP - STRING;
const SOCKET_H = 4;
export const PROP_FULL = PAN_Z - SOCKET_H;

export const MAX_TILT = (11 * Math.PI) / 180;

export const P = k.fitProjection(
  [...k.boxCorners(PLATE, -PLATE_H - FOOT_H, 0), [-HALF, 0, PIVOT[2] + 14], [HALF, 0, PIVOT[2] + 14], [-HALF, -PAN_R, PIVOT[2] + 8], [HALF, PAN_R, PAN_Z - 14]],
  WIDTH,
  HEIGHT,
  { pad: 24, azimuth: 64 },
);

const at = (point: Point3) => k.iso(point, P);
const S = (paths: k.SolidPaths, style?: SolidStyle) => k.solidSvg(paths, style);
const L = (d: string, style?: LineStyle) => k.lineSvg(d, style);
const D = (points: k.Flat[], style?: { size?: number; tone?: k.Tone }) => k.dotsSvg(points, style);

/** A point on the beam: u along it, v toward the front, w up, at tilt θ (right end down). */
function onBeam(theta: number, u: number, v: number, w: number): Point3 {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [PIVOT[0] + u * c + w * s, PIVOT[1] + v, PIVOT[2] - u * s + w * c];
}

/** Where a pan's hanging eye sits, for side -1 (left) or +1 (right). */
export function eyeAt(theta: number, side: -1 | 1): Point3 {
  return onBeam(theta, side * HANG, 0, -BEAM_T - EYE_DROP);
}

/** The translate for a pan group, relative to where it is drawn (level). */
export function panShift(theta: number, side: -1 | 1) {
  const [x, , z] = eyeAt(theta, side);
  const [x0, , z0] = eyeAt(0, side);
  return k.translateAlong(P, [x - x0, 0, z - z0]);
}

const hull = (points: k.Flat[]) => {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: k.Flat, a: k.Flat, b: k.Flat) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: k.Flat[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: k.Flat[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
};

/** The beam at tilt θ: a box drawn as its three visible faces. */
export function beamSvg(theta: number) {
  const c = (u: number, v: number, w: number) => at(onBeam(theta, u, v, w));
  const H = HALF;
  const top = [c(-H, -BEAM_D, BEAM_T), c(H, -BEAM_D, BEAM_T), c(H, BEAM_D, BEAM_T), c(-H, BEAM_D, BEAM_T)];
  const front = [c(-H, BEAM_D, BEAM_T), c(H, BEAM_D, BEAM_T), c(H, BEAM_D, -BEAM_T), c(-H, BEAM_D, -BEAM_T)];
  const end = [c(H, -BEAM_D, BEAM_T), c(H, BEAM_D, BEAM_T), c(H, BEAM_D, -BEAM_T), c(H, -BEAM_D, -BEAM_T)];
  const corners = [...top, ...front, ...end, c(-H, -BEAM_D, -BEAM_T)];
  const out: string[] = [];
  out.push(`<path class="iso-fill" d="${k.pathOf(hull(corners), true)}"/>`);
  out.push(`<path class="iso-shade" data-shade="2" d="${k.pathOf(front, true)}"/>`);
  out.push(`<path class="iso-shade" data-shade="1" d="${k.pathOf(end, true)}"/>`);
  out.push(`<path class="iso-top" d="${k.pathOf(top, true)}"/>`);
  const crease = k.pathOf([top[3]!, top[2]!, top[1]!]) + k.pathOf([front[1]!, front[2]!]);
  out.push(L(crease, { tone: "lo" }));
  // Graduations along the front face, finer toward the ends. Each hangs from
  // the face's top edge (the crease), so none starts in mid-air.
  const ticks: string[] = [];
  for (let u = -HALF + 8; u <= HALF - 8; u += 6) {
    if (Math.abs(u) < 10) continue;
    const big = Math.abs(u) % 18 < 1;
    ticks.push(k.pathOf([c(u, BEAM_D, BEAM_T), c(u, BEAM_D, BEAM_T - (big ? 2.4 : 1.4))]));
  }
  out.push(L(ticks.join(""), { tone: "lo" }));
  out.push(`<path class="iso-line iso-edge" data-tone="hi" d="${k.pathOf(hull(corners), true)}"/>`);
  // Hanging eyes under each end, and the pivot boss.
  const eyes: string[] = [];
  for (const side of [-1, 1] as const) {
    const eye = eyeAt(theta, side);
    // Each hanger starts where its line, as drawn, meets the bottom edge of
    // the front face (front[3] to front[2]), so it hangs from that edge and
    // doesn't start partway up the face.
    const e = at(eye);
    const up = c(side * HANG, 0, -BEAM_T);
    const a = front[3]!;
    const b = front[2]!;
    const dx = up[0] - e[0], dy = up[1] - e[1], ex = b[0] - a[0], ey = b[1] - a[1];
    const t = ((a[0] - e[0]) * ey - (a[1] - e[1]) * ex) / (dx * ey - dy * ex);
    eyes.push(k.pathOf([[e[0] + t * dx, e[1] + t * dy], e]));
    eyes.push(k.sideRing(eye, 1.6, "y", P, 14));
  }
  out.push(L(eyes.join(""), { tone: "mid" }));
  out.push(L(k.sideRing(onBeam(theta, 0, BEAM_D + 0.1, 0), 3.4, "y", P, 24), { tone: "mid" }));
  return `<g class="iso-solid">${out.join("")}</g>`;
}

/** An escrow prop at height h above its socket. */
export function propSvg(x: number, height: number) {
  if (height < 0.4) return "";
  const z0 = SOCKET_H;
  const out = S(k.cylinder(x, 0, 3.2, z0, Math.max(0.1, height - 1.6), P, 22), { tone: "hi", lit: true, crease: "none" });
  const cap = S(k.cylinder(x, 0, 6.5, z0 + height - 1.6, 1.6, P, 28, 0.3), { tone: "hi", lit: true });
  return out + cap;
}

function plate() {
  const out = [`<path class="iso-halo" d="${k.haloOf(PLATE, -PLATE_H - FOOT_H, PLATE_H, P)}"/>`];
  const feet = k.corners(PLATE, 20).sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));
  for (const [x, y] of feet) {
    out.push(S(k.cylinder(x, y, 6.5, -PLATE_H - FOOT_H, 1.4, P, 24), { tone: "lo" }));
    out.push(S(k.cylinder(x, y, 4.8, -PLATE_H - FOOT_H + 1.4, FOOT_H - 1.4, P, 24), { tone: "mid" }));
  }
  out.push(S(k.slabOf(PLATE, -PLATE_H, PLATE_H, P, 8, 1.4), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(PLATE, 5), 0, P), { tone: "faint" }));
  const screws = k.corners(PLATE, 10);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.1, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.5 }));
  return out.join("");
}

function socket(x: number) {
  return (
    S(k.cylinder(x, 0, 8.5, 0, 1.2, P, 28), { tone: "lo" }) +
    S(k.cylinder(x, 0, 6.6, 1.2, SOCKET_H - 1.2, P, 28, 0.4), { tone: "mid" }) +
    L(k.ring(x, 0, 3.8, SOCKET_H, P, 20), { tone: "lo" })
  );
}

function column() {
  const base: Plan = { x: -15, y: -15, w: 30, d: 30, r: 3 };
  return (
    S(k.slabOf(base, 0, 7, P, 4, 0.6), { tone: "mid" }) +
    D(k.corners(base, 3.4).map(([x, y]) => at([x, y, 7])), { size: 0.45, tone: "lo" }) +
    L(k.planOutline(k.insetPlan(base, 6), 7, P, 2), { tone: "faint" })
  );
}

function upright(y: number) {
  const plan: Plan = { x: -4, y, w: 8, d: 4, r: 1 };
  const top = PIVOT[2] + 6;
  return (
    S(k.slabOf(plan, 7, top - 7, P, 2, 0.4), { tone: "mid" }) +
    D([at([0, y + 2, top])], { size: 0.45, tone: "lo" }) +
    L(k.sideSeam(plan, 18, P, 2), { tone: "faint" })
  );
}

function pivotCap() {
  const y = 9.1;
  return L(k.sideRing([0, y, PIVOT[2]], 2.6, "y", P, 20), { tone: "hi" }) + D([at([0, y, PIVOT[2]])], { size: 0.7, tone: "hi" });
}

/** A pan with its four strings, drawn level; contents go between the strings. */
function pan(side: -1 | 1, contents: string) {
  const [ex, , ez] = eyeAt(0, side);
  const rim = (angle: number): Point3 => [ex + Math.cos(angle) * (PAN_R - 1.5), Math.sin(angle) * (PAN_R - 1.5), PAN_Z + PAN_H];
  const backs = [Math.PI * 1.25, Math.PI * 1.75].map(rim);
  const fronts = [Math.PI * 0.25, Math.PI * 0.75].map(rim);
  const eye: Point3 = [ex, 0, ez - 1.6];
  const string = (to: Point3) => k.segment(eye, to, P);
  return (
    S(k.cylinder(ex, 0, PAN_R, PAN_Z, PAN_H, P, 48, 0.6), { tone: "mid" }) +
    L(k.ring(ex, 0, PAN_R - 2.4, PAN_Z + PAN_H, P, 48), { tone: "faint" }) +
    L(backs.map(string).join(""), { tone: "lo" }) +
    D(backs.map(at), { size: 0.55 }) +
    contents +
    L(fronts.map(string).join(""), { tone: "mid" }) +
    D(fronts.map(at), { size: 0.55 })
  );
}

function coins(x: number) {
  const out: string[] = [];
  const z0 = PAN_Z + PAN_H;
  const r = 9;
  for (let i = 0; i < 4; i++) {
    const z = z0 + i * 2.2;
    out.push(S(k.cylinder(x, 0, r - (i % 2) * 0.25, z, 2.05, P, 40, 0.3), { tone: "hi", crease: "lo" }));
    out.push(L(k.knurl(x, 0, r, z, z + 2.05, 40, P, 0.35), { tone: "lo" }));
  }
  out.push(L(k.ring(x, 0, r - 2, z0 + 8.8 - 0.15, P, 36), { tone: "lo" }));
  return out.join("");
}

function parcel(x: number) {
  const plan: Plan = { x: x - 10, y: -8, w: 20, d: 16, r: 0.6 };
  const z0 = PAN_Z + PAN_H;
  const top = z0 + 15;
  const front = plan.y + plan.d + 0.05;
  return (
    S(k.slabOf(plan, z0, top - z0, P, 2, 0.4), { tone: "hi", crease: "lo" }) +
    L(k.lineOnTop([plan.x, -1.2], [plan.x + plan.w, -1.2], top, P) + k.lineOnTop([plan.x, 1.2], [plan.x + plan.w, 1.2], top, P), { tone: "lo" }) +
    L(k.segment([x - 1.2, front, top], [x - 1.2, front, z0], P) + k.segment([x + 1.2, front, top], [x + 1.2, front, z0], P), { tone: "lo" }) +
    L(k.planOutline({ x: x + 2.4, y: plan.y + 2, w: 6, d: 4.4, r: 0.3 }, top, P, 1), { tone: "mid" })
  );
}

export const SCALE_SVG = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label:
    "A balance scale. The buyer's coins hang on the left pan and the seller's parcel on the right. The beam tips toward whoever goes first. Then two escrow props rise under both pans and hold the beam level.",
  body: [
    plate(),
    socket(-HANG),
    `<g data-part="prop-left"></g>`,
    `<g data-part="pan-left">${pan(-1, coins(-HANG))}</g>`,
    column(),
    upright(-9),
    `<g data-part="beam">${beamSvg(0)}</g>`,
    upright(5),
    pivotCap(),
    socket(HANG),
    `<g data-part="prop-right"></g>`,
    `<g data-part="pan-right">${pan(1, parcel(HANG))}</g>`,
  ],
});

export const HANG_X = HANG;
