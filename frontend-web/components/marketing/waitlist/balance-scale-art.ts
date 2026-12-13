/**
 * Fig 2, the still parts of the balance scale (plate, column, uprights, pans,
 * coins, parcel), drawn once as SCALE_SVG. The moving beam and props, and the
 * projection, are in balance-scale.ts, which the client loads.
 */
import * as k from "@/components/iso/iso-kit";
import { compactPaths } from "@/components/iso/compact-paths";
import type { Plan, Point3 } from "@/components/iso/iso-kit";

import { WIDTH, HEIGHT, PLATE, PLATE_H, FOOT_H, PIVOT, HANG, PAN_R, PAN_H, PAN_Z, SOCKET_H, P, at, S, L, D, eyeAt, beamSvg } from "./balance-scale";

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

const DRAWING = k.figureSvg({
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

/** The figure, with its path data made shorter (compact-paths.ts); it draws the same. */
export const SCALE_SVG = compactPaths(DRAWING);
