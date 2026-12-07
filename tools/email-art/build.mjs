// Builds the isometric illustrations used in Scrowpoint's transactional emails.
//
// One figure per email category (context_docs/7_email_architecture.md, section 3).
// Each is a small real object whose working is what the email is about, standing
// on the same base plate so the set reads as one family:
//
//   security      a key standing in a pin-tumbler lock, every pin at the shear line
//   orders        a parcel riding a roller conveyor under a scanner arch
//   payments      coin stacks in a counting tray, the gauge resting on the payout
//   verification  an ID card on a scan bed under a document camera
//   disputes      a balance scale, its pointer at the centre mark
//   support       a counter bell beside a ticket spike
//   onboarding    a mailbox with its flag raised
//   internal      a warning beacon on a switch box
//
//   node tools/email-art/build.mjs            writes out/<name>.svg and out/sheet.html
//   node tools/email-art/render.mjs           rasterises them into core-backend (PNG)
//
// The kit in ./kit is the anatomy skill's iso-kit and lathe modules, copied so the
// figures can be rebuilt without the skill installed.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as k from "./kit/iso-kit.mjs";
import * as G from "./kit/lathe.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "out");

export const WIDTH = 480;
export const HEIGHT = 300;

// Scrowpoint's paper palette (frontend-web/app/globals.css): ink #111113, paper
// #F8F7F4, muted surfaces #F0EFEA / #E8E6DF, and the orange accent #FF5A25 from
// the wordmark's full stop as the single lit part.
export const THEME = `
.iso[data-theme="light"]{
  --anatomy-page:#ffffff;--anatomy-card:#ffffff;--anatomy-paper:#ffffff;--anatomy-face:#ffffff;--anatomy-top:#ffffff;
  --anatomy-shade-0:#dedbd2;--anatomy-shade-1:#e6e4dc;--anatomy-shade-2:#eeece6;--anatomy-shade-3:#f6f5f1;
  --anatomy-lit-top:#fff3ee;--anatomy-lit-shade:#ffe1d5;
  --anatomy-hi:#111113;--anatomy-mid:#8b887f;--anatomy-lo:#b8b4aa;--anatomy-faint:#d9d6cd;--anatomy-lit:#ff5a25;
  --anatomy-halo:#8a8577;--anatomy-halo-opacity:.28;--anatomy-dot:#36353a;
}`;

const PLATE = { x: -110, y: -60, w: 220, d: 120, r: 8 };
const PLATE_H = 9;
const FOOT_H = 5;
const TOP = 114;

// One camera for every figure, fitted to the same box, so all eight share a scale.
const P = k.fitProjection(k.boxCorners(PLATE, -PLATE_H - FOOT_H, TOP), WIDTH, HEIGHT, { pad: 4, azimuth: 42 });

const at = (point) => k.iso(point, P);
const S = (paths, style) => k.solidSvg(paths, style);
const L = (d, style) => k.lineSvg(d, style);
const D = (points, style) => k.dotsSvg(points, style);
const halo = (plan, z, h = 0.1, blur = 4) => `<path class="iso-halo" d="${k.haloOf(plan, z, h, P)}" style="filter:blur(${blur}px)"/>`;
const near = (a, b) => k.depthOf(a, P) - k.depthOf(b, P);
const screws = (plan, z, inset, ring = 1.8) => {
  const points = k.corners(plan, inset);
  return L(points.map(([x, y]) => k.ring(x, y, ring, z, P, 14)).join(""), { tone: "lo" }) + D(points.map(([x, y]) => at([x, y, z])), { size: 0.45 });
};
const vertical = (x, y, z) => G.frameAlong([x, y, z], [0, 0, 1]);
const alongX = (x, y, z) => G.frameAlong([x, y, z], [1, 0, 0]);
const alongY = (x, y, z) => G.frameAlong([x, y, z], [0, 1, 0]);

// The shared base: a plate on four feet with a groove, corner screws, a ruler
// strip along the front edge and a label plate at the back left.
function base() {
  const out = [`<path class="iso-halo" d="${k.haloOf(PLATE, -PLATE_H - FOOT_H, PLATE_H, P)}"/>`];
  const feet = [...k.corners(PLATE, 20)].sort((a, b) => near([a[0], a[1], 0], [b[0], b[1], 0]));
  for (const [x, y] of feet) {
    out.push(S(k.cylinder(x, y, 7, -PLATE_H - FOOT_H, 1.6, P, 28), { tone: "lo" }));
    out.push(S(k.cylinder(x, y, 5.4, -PLATE_H - FOOT_H + 1.6, FOOT_H - 1.6, P, 28), { tone: "mid" }));
  }
  out.push(S(k.slabOf(PLATE, -PLATE_H, PLATE_H, P, 8, 1.4), { tone: "mid", inner: L(k.sideSeam(PLATE, -PLATE_H / 2, P), { tone: "faint" }) }));
  out.push(L(k.planOutline(k.insetPlan(PLATE, 5), 0, P), { tone: "faint" }));
  out.push(screws(PLATE, 0, 10, 2));
  const strip = { x: -92, y: PLATE.y + PLATE.d - 14, w: 184, d: 7, r: 1 };
  out.push(S(k.slabOf(strip, 0, 0.6, P, 3), { tone: "lo", crease: "none" }));
  const ticks = k.topTicks(strip.x + 4, strip.x + strip.w - 4, 4, 5, strip.y + 0.8, 0.6, [2, 3.6], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(D([at([strip.x + 2, strip.y + 3.5, 0.6]), at([strip.x + strip.w - 2, strip.y + 3.5, 0.6])], { size: 0.4 }));
  return out.join("");
}

// ── security: a key standing in a pin-tumbler lock ─────────────────────────
function security() {
  const out = [];
  const flange = { x: -60, y: -34, w: 120, d: 68, r: 7 };
  const body = { x: -50, y: -26, w: 100, d: 52, r: 6 };
  const H = 38;
  out.push(halo(flange, 0, 0.1, 3));
  out.push(S(k.slabOf(flange, 0, 3.5, P, 6, 0.6), { tone: "mid" }));
  out.push(screws(flange, 3.5, 5, 1.6));
  out.push(S(k.slabOf(body, 3.5, H - 3.5, P, 6, 1.2), { tone: "mid", inner: L(k.sideSeam(body, 12, P, 6), { tone: "faint" }) }));
  out.push(L(k.planOutline(k.insetPlan(body, 4), H, P, 5), { tone: "faint" }));
  out.push(screws(body, H, 7, 1.4));
  // The plug, its bezel and the keyway.
  const plug = [-22, 0];
  out.push(S(k.cylinder(plug[0], plug[1], 14, H, 2.2, P, 48, 0.5), { tone: "mid" }));
  out.push(S(k.cylinder(plug[0], plug[1], 10.5, H + 2.2, 1.2, P, 40), { tone: "hi", crease: "lo" }));
  out.push(L(k.ring(plug[0], plug[1], 8, H + 3.4, P, 40), { tone: "faint" }));
  // The bolt sliding out of the front face.
  const bolt = { x: 12, y: 24, w: 24, d: 12, r: 1.5 };
  out.push(S(k.slabOf(bolt, 13, 10, P, 3, 0.4), { tone: "mid" }));
  out.push(L(k.segment([bolt.x + 6, bolt.y + bolt.d, 23], [bolt.x + 6, bolt.y + bolt.d, 13], P), { tone: "faint" }));
  // Five pin housings in a row, every driver pin at the same height: they all match.
  const pins = [2, 11, 20, 29, 38];
  for (const x of pins) {
    out.push(S(k.cylinder(x, 0, 3.6, H, 3, P, 20), { tone: "mid" }));
    out.push(S(k.cylinder(x, 0, 2.1, H + 3, 4.2, P, 16), { tone: "hi", crease: "lo" }));
    out.push(L(k.sideArc(x, 0, 2.1, H + 5.2, P, 10), { tone: "lo" }));
  }
  // The key: blade in the keyway, shoulder, and a bow with its ring hole.
  const kx = plug[0];
  out.push(S(k.slabOf({ x: kx - 1, y: -6, w: 2, d: 12, r: 0.4 }, H + 3.4, 20, P, 2), { tone: "hi", lit: true }));
  out.push(S(k.slabOf({ x: kx - 1.6, y: -8, w: 3.2, d: 16, r: 0.8 }, H + 23.4, 3, P, 3, 0.3), { tone: "hi", lit: true }));
  const bow = { x: kx - 1.6, y: -13, w: 3.2, d: 26, r: 1.2 };
  out.push(S(k.slabOf(bow, H + 26.4, 26, P, 3, 0.4), { tone: "hi", lit: true }));
  out.push(L(k.sideRing([kx + 1.6, 0, H + 43], 4.6, "x", P, 28), { tone: "lit" }));
  out.push(L(k.sideRing([kx + 1.6, 0, H + 43], 3, "x", P, 24), { tone: "faint" }));
  out.push(L(k.segment([kx + 1, -6, H + 8], [kx + 1, -6, H + 22], P), { tone: "faint" }));
  return out.join("");
}

// ── orders: a parcel on a roller conveyor under a scanner arch ──────────────
function orders() {
  const out = [];
  const RAIL_Z = 22;
  const ROLLER_Z = 25.5;
  const R = 4.4;
  const legs = [[-82, -36], [82, -36], [-82, 30], [82, 30]];
  out.push(halo({ x: -94, y: -42, w: 188, d: 82, r: 6 }, 0, 0.1, 5));
  for (const [x, y] of [...legs].sort((a, b) => near([a[0], a[1], 0], [b[0], b[1], 0]))) {
    out.push(S(k.slabOf({ x: x - 4, y: y - 1, w: 8, d: 8, r: 1 }, 0, 2, P, 2), { tone: "lo" }));
    out.push(S(k.slabOf({ x: x - 2.5, y: y + 0.5, w: 5, d: 5, r: 0.8 }, 2, RAIL_Z - 2, P, 2), { tone: "mid" }));
  }
  // Scanner arch, back post first.
  const post = (y) => S(k.slabOf({ x: 46, y, w: 8, d: 7, r: 1 }, 0, 88, P, 3, 0.4), { tone: "mid" });
  out.push(post(-46));
  const rail = (y) => S(k.slabOf({ x: -90, y, w: 180, d: 6, r: 1.2 }, RAIL_Z - 4, 6, P, 3, 0.5), { tone: "mid" });
  out.push(rail(-36));
  const xs = [-72, -54, -36, -18, 0, 18, 36, 54, 72];
  for (const x of xs) {
    const F = alongY(x, -30, ROLLER_Z);
    out.push(S(G.disc(0, 60, R, F, P, { steps: 32 }), { tone: "mid" }));
  }
  // The parcel, taped, with its label.
  const box = { x: -26, y: -22, w: 46, d: 40, r: 1.4 };
  const z0 = ROLLER_Z + R;
  const zt = z0 + 34;
  out.push(halo(k.insetPlan(box, 2), z0, 0.1, 2));
  out.push(S(k.slabOf(box, z0, zt - z0, P, 3, 0.6), { tone: "hi", lit: true, inner: L(k.segment([box.x + box.w / 2, box.y + box.d, z0], [box.x + box.w / 2, box.y + box.d, zt], P), { tone: "lit" }) }));
  out.push(L(k.lineOnTop([box.x + box.w / 2, box.y], [box.x + box.w / 2, box.y + box.d], zt, P), { tone: "lit" }));
  const tag = { x: box.x + box.w / 2 + 4, y: box.y + 6, w: 15, d: 20, r: 1 };
  out.push(L(k.planOutline(tag, zt, P, 2), { tone: "lo" }));
  out.push(L([5, 9, 13].map((y) => k.lineOnTop([tag.x + 3, tag.y + y], [tag.x + (y > 12 ? 8 : 12), tag.y + y], zt, P)).join(""), { tone: "lo", free: true }));
  out.push(rail(30));
  out.push(D(xs.map((x) => at([x, 36, ROLLER_Z])), { size: 0.55 }));
  out.push(post(39));
  out.push(S(k.slabOf({ x: 47, y: -14, w: 6, d: 28, r: 1 }, 70, 10, P, 3), { tone: "mid" }));
  out.push(S(k.slabOf({ x: 44, y: -48, w: 12, d: 96, r: 2 }, 88, 7, P, 4, 0.6), { tone: "mid" }));
  out.push(D([at([50, -42, 95]), at([50, 42, 95])], { size: 0.45 }));
  out.push(D([at([53, 0, 75])], { size: 0.7, tone: "hi" }));
  return out.join("");
}

// ── payments: coin stacks in a counting tray ────────────────────────────────
function payments() {
  const out = [];
  const tray = { x: -84, y: -36, w: 168, d: 72, r: 7 };
  const TZ = 8;
  out.push(halo(tray, 0, 0.1, 4));
  out.push(S(k.slabOf(tray, 0, TZ, P, 6, 1), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(tray, 4), TZ, P, 5), { tone: "faint" }));
  const xs = [-54, -18, 18, 54];
  const coins = [4, 7, 10, 13];
  const C = 3;
  const R = 13;
  // The gauge post stands behind the payout stack; its arm rests on the top coin.
  const gx = 54;
  out.push(S(k.cylinder(gx, -46, 5, 0, 3, P, 24), { tone: "lo" }));
  out.push(S(k.cylinder(gx, -46, 2.6, 3, 62, P, 20), { tone: "mid", crease: "none" }));
  xs.forEach((x, index) => {
    out.push(L(k.ring(x, 0, R + 1.6, TZ, P, 48), { tone: "lo" }));
    const h = coins[index] * C;
    const lit = index === xs.length - 1;
    const seams = [];
    for (let c = 1; c < coins[index]; c++) seams.push(k.sideArc(x, 0, R, TZ + c * C, P, 40));
    out.push(S(k.cylinder(x, 0, R, TZ, h, P, 56, 0.5), { tone: lit ? "hi" : "mid", lit, crease: lit ? "lo" : "faint", inner: L(seams.join(""), { tone: lit ? "lit" : "faint" }) }));
    out.push(L(k.ring(x, 0, R - 2, TZ + h, P, 48), { tone: lit ? "lit" : "faint" }));
    out.push(L(k.ring(x, 0, 4.5, TZ + h, P, 24), { tone: lit ? "lit" : "faint" }));
  });
  const top = TZ + coins[3] * C;
  out.push(S(k.cylinder(gx, -46, 4, top + 4, 6, P, 20), { tone: "mid" }));
  out.push(L(k.knurl(gx, -46, 4, top + 4, top + 10, 18, P), { tone: "lo" }));
  out.push(S(k.slabOf({ x: gx - 3, y: -44, w: 6, d: 44, r: 1.5 }, top + 1, 4, P, 3, 0.4), { tone: "mid" }));
  out.push(S(k.cylinder(gx, -2, 3.2, top, 1.4, P, 16), { tone: "hi" }));
  out.push(S(k.cylinder(gx, -46, 3.2, top + 10, 2, P, 20), { tone: "mid" }));
  out.push(D([at([gx, -30, top + 5]), at([gx, -14, top + 5])], { size: 0.4 }));
  return out.join("");
}

// ── verification: an ID card under a document camera ───────────────────────
function verification() {
  const out = [];
  const bed = { x: -78, y: -42, w: 128, d: 84, r: 5 };
  const BZ = 6;
  out.push(halo(bed, 0, 0.1, 4));
  out.push(S(k.slabOf(bed, 0, BZ, P, 5, 0.8), { tone: "mid" }));
  const glass = k.insetPlan(bed, 7);
  out.push(L(k.planOutline(glass, BZ, P, 4), { tone: "lo" }));
  out.push(screws(bed, BZ, 3.5, 1.2));
  const card = { x: -52, y: -24, w: 72, d: 46, r: 3.4 };
  for (const [x, y] of k.corners(card, -3)) {
    const sx = x < 0 ? -1 : 1;
    const sy = y < 0 ? -1 : 1;
    out.push(S(k.slabOf({ x: Math.min(x, x - sx * 0), y: Math.min(y, y - sy * 6), w: 1.6, d: 6, r: 0.4 }, BZ, 1, P, 2), { tone: "lo", crease: "none" }));
    out.push(S(k.slabOf({ x: Math.min(x, x - sx * 6), y: Math.min(y, y - sy * 0), w: 6, d: 1.6, r: 0.4 }, BZ, 1, P, 2), { tone: "lo", crease: "none" }));
  }
  const CZ = BZ + 1.4;
  out.push(S(k.slabOf(card, BZ, 1.4, P, 4, 0.4), { tone: "hi", lit: true }));
  const photo = { x: card.x + 5, y: card.y + 7, w: 20, d: 26, r: 1.4 };
  out.push(L(k.planOutline(photo, CZ, P, 3), { tone: "lit" }));
  out.push(L(k.ring(photo.x + 10, photo.y + 10, 4.2, CZ, P, 24), { tone: "lo" }));
  out.push(L(k.onTop([[photo.x + 3, photo.y + photo.d], [photo.x + 5, photo.y + 18], [photo.x + 15, photo.y + 18], [photo.x + 17, photo.y + photo.d]], CZ, P), { tone: "lo" }));
  out.push(L([12, 17, 22, 27].map((y, i) => k.lineOnTop([card.x + 30, card.y + y], [card.x + (i === 3 ? 50 : 64), card.y + y], CZ, P)).join(""), { tone: "lo", free: true }));
  out.push(L(k.planOutline({ x: card.x + 30, y: card.y + 33, w: 10, d: 7, r: 1 }, CZ, P, 2), { tone: "mid" }));
  out.push(L(k.lineOnTop([card.x, card.y + 5], [card.x + card.w, card.y + 5], CZ, P), { tone: "faint" }));
  // The stand: foot block, post, clamp and arm out to the camera head.
  const px = 66;
  const py = 0;
  out.push(S(k.slabOf({ x: px - 11, y: py - 14, w: 22, d: 28, r: 3 }, 0, 8, P, 4, 0.6), { tone: "mid" }));
  out.push(D([at([px - 7, py - 10, 8]), at([px + 7, py + 10, 8])], { size: 0.45 }));
  out.push(S(k.cylinder(px, py, 4, 8, 104, P, 24), { tone: "mid", crease: "none", inner: L(k.sideArc(px, py, 4, 50, P, 12), { tone: "faint" }) }));
  const AZ = 98;
  const cx = -16;
  out.push(S(k.cylinder(cx, 0, 12, 82, 16, P, 48, 0.6), { tone: "mid", inner: L(k.sideArc(cx, 0, 12, 92, P, 32), { tone: "faint" }) }));
  out.push(S(k.cylinder(cx, 0, 7, 76, 6, P, 36), { tone: "mid" }));
  out.push(L(k.knurl(cx, 0, 7, 76, 82, 28, P), { tone: "faint" }));
  out.push(D([at([cx + 12, 0, 94])], { size: 0.7, tone: "hi" }));
  const arm = { x: cx - 4, y: -4, w: px - 6 - cx + 4, d: 8, r: 2 };
  out.push(S(k.slabOf(arm, AZ, 6, P, 3, 0.5), { tone: "mid" }));
  out.push(D([at([arm.x + 8, 0, AZ + 6]), at([arm.x + arm.w - 6, 0, AZ + 6])], { size: 0.45 }));
  out.push(S(k.slabOf({ x: px - 7, y: -7, w: 14, d: 14, r: 2.5 }, AZ - 3, 12, P, 4, 0.5), { tone: "mid" }));
  out.push(S(k.cylinder(px, 11, 3, AZ + 1, 5, P, 18), { tone: "mid" }));
  out.push(L(k.knurl(px, 11, 3, AZ + 1, AZ + 6, 16, P), { tone: "lo" }));
  out.push(S(k.cylinder(px, py, 4.6, 112, 2, P, 24), { tone: "mid" }));
  return out.join("");
}

// ── disputes: a balance scale ────────────────────────────────────────────────
function disputes() {
  const out = [];
  const plinth = { x: -34, y: -24, w: 68, d: 48, r: 5 };
  const BEAM_Z = 104;
  const PAN_Z = 50;
  const ENDS = [-74, 74];
  out.push(halo(plinth, 0, 0.1, 3));
  out.push(S(k.slabOf(plinth, 0, 10, P, 5, 0.8), { tone: "mid", inner: L(k.sideSeam(plinth, 4, P, 5), { tone: "faint" }) }));
  out.push(screws(plinth, 10, 5, 1.4));
  out.push(S(k.cylinder(0, 0, 9, 10, 4, P, 32, 0.4), { tone: "mid" }));
  out.push(S(k.cylinder(0, 0, 3.6, 14, BEAM_Z - 22, P, 24), { tone: "mid", crease: "none", inner: L([40, 66].map((z) => k.sideArc(0, 0, 3.6, z, P, 12)).join(""), { tone: "faint" }) }));
  // The scale plate the pointer reads against, in front of the post.
  const plate = { x: -14, y: 4.6, w: 28, d: 2, r: 0.6 };
  out.push(S(k.slabOf({ x: -2, y: 3, w: 4, d: 2, r: 0.4 }, 72, 6, P, 2), { tone: "mid" }));
  out.push(S(k.slabOf(plate, 70, 12, P, 2, 0.3), { tone: "mid" }));
  const ticks = k.sideTicks(-10, 10, 2.5, 4, plate.y + plate.d, 82, [2, 4], P, "x");
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "hi" }));
  out.push(S(k.slabOf({ x: -6, y: -6, w: 12, d: 12, r: 1.5 }, BEAM_Z - 8, 8, P, 3, 0.5), { tone: "mid" }));
  // The pointer hangs from the pivot down to the centre mark.
  out.push(S(k.slabOf({ x: -0.8, y: 6.8, w: 1.6, d: 1.2, r: 0.3 }, 80, BEAM_Z - 80, P, 2), { tone: "hi", lit: true }));
  const pans = ENDS.map((x) => {
    const parts = [];
    parts.push(S(G.solidOf([[0, 15], [1.2, 17.5, 1], [4, 18.5]], vertical(x, 0, PAN_Z), P), { tone: "mid" }));
    parts.push(L(k.ring(x, 0, 16, PAN_Z + 4, P, 48), { tone: "faint" }));
    return parts.join("");
  });
  out.push(pans[0], pans[1]);
  // A phone on the left pan, a stack of weights on the right: level.
  out.push(S(k.slabOf({ x: -80, y: -10, w: 12, d: 20, r: 2 }, PAN_Z + 4, 2, P, 3, 0.3), { tone: "mid" }));
  out.push(L(k.planOutline({ x: -79, y: -8.5, w: 10, d: 17, r: 1.4 }, PAN_Z + 6, P, 3), { tone: "lo" }));
  out.push(S(k.cylinder(74, 0, 7, PAN_Z + 4, 3, P, 24), { tone: "mid" }));
  out.push(S(k.cylinder(74, 0, 5, PAN_Z + 7, 3, P, 20), { tone: "mid" }));
  out.push(S(k.cylinder(74, 0, 2, PAN_Z + 10, 3, P, 12), { tone: "mid" }));
  out.push(S(k.slabOf({ x: -82, y: -3, w: 164, d: 6, r: 2 }, BEAM_Z, 5, P, 3, 0.5), { tone: "mid" }));
  out.push(D([at([0, 3, BEAM_Z + 2.5])], { size: 0.7, tone: "hi" }));
  // Three hangers from each beam end down to its pan's rim.
  for (const x of ENDS) {
    const from = [x, 0, BEAM_Z];
    const rim = [0, 2.09, 4.19].map((a) => [x + 18.3 * Math.cos(a + 0.5), 18.3 * Math.sin(a + 0.5), PAN_Z + 4]);
    out.push(L(rim.map((point) => k.segment(from, point, P)).join(""), { tone: "mid" }));
    out.push(D(rim.map((point) => at(point)), { size: 0.45 }));
    out.push(S(k.cylinder(x, 0, 2.6, BEAM_Z + 5, 2, P, 16), { tone: "mid" }));
  }
  return out.join("");
}

// ── support: a counter bell beside a ticket spike ───────────────────────────
function support() {
  const out = [];
  const mat = { x: -78, y: -44, w: 146, d: 88, r: 10 };
  out.push(halo(mat, 0, 0.1, 3));
  out.push(S(k.slabOf(mat, 0, 2.4, P, 8, 0.5), { tone: "lo", crease: "none" }));
  out.push(L(k.planOutline(k.insetPlan(mat, 4), 2.4, P, 8), { tone: "faint" }));
  const MZ = 2.4;
  // Ticket spike at the back right.
  const sx = 38;
  const sy = -18;
  out.push(S(k.cylinder(sx, sy, 11, MZ, 4, P, 36, 0.5), { tone: "mid" }));
  const tickets = [0, 1, 2, 3].map((i) => ({ plan: { x: sx - 14 + i * 1.2, y: sy - 17 - i * 0.8, w: 28, d: 34, r: 1 }, z: MZ + 10 + i * 3.2 }));
  let rodFrom = MZ + 4;
  for (const t of tickets) {
    out.push(S(k.cylinder(sx, sy, 1, rodFrom, t.z - rodFrom, P, 12), { tone: "mid", crease: "none" }));
    out.push(S(k.slabOf(t.plan, t.z, 0.6, P, 2), { tone: "mid" }));
    const zt = t.z + 0.6;
    out.push(L([6, 10, 14].map((y) => k.lineOnTop([t.plan.x + 4, t.plan.y + y], [t.plan.x + (y > 12 ? 14 : 22), t.plan.y + y], zt, P)).join(""), { tone: "lo", free: true }));
    rodFrom = zt;
  }
  out.push(S(k.cylinder(sx, sy, 1, rodFrom, 26, P, 12), { tone: "mid", crease: "none" }));
  out.push(S(G.solidOf([[0, 1], [3, 0]], vertical(sx, sy, rodFrom + 26), P), { tone: "mid" }));
  // The bell: base, dome and the plunger, which is what you press.
  const bx = -26;
  const by = 6;
  out.push(halo({ x: bx - 26, y: by - 26, w: 52, d: 52, r: 26 }, MZ, 0.1, 3));
  out.push(S(k.cylinder(bx, by, 25, MZ, 6, P, 64, 0.8), { tone: "mid", inner: L(k.sideArc(bx, by, 25, MZ + 3, P, 48), { tone: "faint" }) }));
  for (const a of [0.5, 2.6, 4.7]) out.push(D([at([bx + 21 * Math.cos(a), by + 21 * Math.sin(a), MZ + 6])], { size: 0.45 }));
  const DZ = MZ + 6;
  const dome = (s) => 22 * Math.sqrt(Math.max(0, 1 - (s / 21) ** 2));
  const knots = [];
  for (let i = 0; i <= 24; i++) {
    const s = (21 * i) / 24;
    knots.push([s, Math.max(dome(s), i === 24 ? 0 : 0.01), 1]);
  }
  knots[0] = [0, 22];
  out.push(S(G.solidOf(knots, vertical(bx, by, DZ), P, { smooth: { slope: (s) => (s >= 21 ? -50 : (-22 * s) / (21 * 21 * Math.sqrt(Math.max(1e-4, 1 - (s / 21) ** 2)))) } }), { tone: "hi", crease: "lo" }));
  out.push(S(k.cylinder(bx, by, 1.6, DZ + 20.5, 6, P, 12), { tone: "mid", crease: "none" }));
  out.push(S(k.cylinder(bx, by, 5, DZ + 26.5, 3, P, 28, 0.4), { tone: "hi", lit: true }));
  // A pen lying on the mat in front.
  const pen = alongX(-34, 34, MZ + 2.4);
  out.push(S(G.disc(0, 44, 2.4, pen, P, { steps: 20 }), { tone: "mid" }));
  out.push(S(G.solidOf([[0, 2.4], [6, 0.6], [7, 0]], alongX(10, 34, MZ + 2.4), P), { tone: "mid" }));
  out.push(S(k.slabOf({ x: -30, y: 31, w: 12, d: 1.2, r: 0.3 }, MZ + 2.4, 3.2, P, 2), { tone: "mid" }));
  return out.join("");
}

// ── onboarding: a mailbox with its flag raised ──────────────────────────────
function onboarding() {
  const out = [];
  const pad = { x: -34, y: -34, w: 68, d: 68, r: 4 };
  out.push(halo(pad, 0, 0.1, 3));
  out.push(S(k.slabOf(pad, 0, 3, P, 4, 0.5), { tone: "lo" }));
  out.push(L(k.lineOnTop([-34, 0], [34, 0], 3, P) + k.lineOnTop([0, -34], [0, 34], 3, P), { tone: "faint" }));
  out.push(S(k.slabOf({ x: -11, y: -11, w: 22, d: 22, r: 2 }, 3, 3, P, 3, 0.4), { tone: "mid" }));
  out.push(screws({ x: -11, y: -11, w: 22, d: 22, r: 2 }, 6, 3.5, 1));
  out.push(S(k.slabOf({ x: -5, y: -5, w: 10, d: 10, r: 1 }, 6, 68, P, 2, 0.4), { tone: "mid" }));
  out.push(S(k.slabOf({ x: -3, y: 5, w: 6, d: 1, r: 0.3 }, 40, 12, P, 2), { tone: "hi", crease: "lo" }));
  out.push(D([at([0, 6, 50]), at([0, 6, 42])], { size: 0.35 }));
  // Bracket, then the box: a half-round top drawn first, the square bottom over it.
  const BZ = 74;
  const W = 21;
  out.push(S(k.slabOf({ x: -14, y: -26, w: 28, d: 44, r: 1.5 }, BZ - 4, 4, P, 3, 0.4), { tone: "mid" }));
  // The body is one convex section (square bottom, round top) run along y.
  const section = (w, bottom) => {
    const points = [[-w, bottom], [w, bottom]];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI;
      points.push([w * Math.cos(a), W + w * Math.sin(a)]);
    }
    return points;
  };
  const along = (y) => G.frameOf([0, y, BZ], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
  const ribs = [-20, -4, 12].map((y) => k.segment([W, y, BZ], [W, y, BZ + W], P) + G.arcOf(G.frameOf([0, y, BZ + W], [0, 1, 0], [1, 0, 0], [0, 0, 1]), 0, W, P, { from: 0, to: Math.PI })).join("");
  out.push(S(G.prismOf(along(-36), section(W, 0), 0, 62, P), { tone: "hi", crease: "lo", inner: L(ribs, { tone: "faint" }) }));
  // The door on the front, with its latch and hinge line.
  out.push(S(G.prismOf(along(26), section(W - 1.5, 1.5), 0, 1.4, P), { tone: "mid" }));
  out.push(S(G.disc(0, 3, 2, alongY(0, 27.4, BZ + W + 12), P), { tone: "hi" }));
  out.push(L(k.segment([-W + 1.5, 27.4, BZ + 4], [W - 1.5, 27.4, BZ + 4], P), { tone: "faint" }));
  // The flag on the right side, raised: post on a pivot boss.
  const FX = W;
  out.push(S(G.disc(0, 2, 4, alongX(FX, -10, BZ + 12), P), { tone: "mid" }));
  out.push(S(k.slabOf({ x: FX + 2, y: -12, w: 1.6, d: 4, r: 0.4 }, BZ + 10, 34, P, 2), { tone: "hi", lit: true }));
  out.push(S(k.slabOf({ x: FX + 2, y: -28, w: 1.6, d: 16, r: 0.6 }, BZ + 32, 12, P, 2), { tone: "hi", lit: true }));
  out.push(D([at([FX + 2, -10, BZ + 12])], { size: 0.6, tone: "hi" }));
  return out.join("");
}

// ── internal: a warning beacon on a switch box ─────────────────────────────
function internal() {
  const out = [];
  const box = { x: -54, y: -32, w: 108, d: 64, r: 5 };
  const H = 34;
  out.push(halo(box, 0, 0.1, 4));
  out.push(S(k.slabOf({ x: -60, y: -38, w: 120, d: 76, r: 6 }, 0, 3, P, 5, 0.5), { tone: "lo" }));
  out.push(S(k.slabOf(box, 3, H - 3, P, 5, 1), { tone: "mid", inner: L(k.sideSeam(box, H - 6, P, 5), { tone: "faint" }) }));
  out.push(screws(box, H, 5, 1.2));
  // Vents on the front face: closed slots.
  for (const x of [8, 18, 28, 38]) out.push(L(k.pathOf([at([x, 32, 10]), at([x, 32, 20]), at([x + 3, 32, 20]), at([x + 3, 32, 10])], true), { tone: "lo" }));
  // Cable gland on the right face.
  out.push(S(G.disc(0, 4, 5, alongX(54, 10, 14), P), { tone: "mid" }));
  out.push(S(G.disc(4, 7, 3.6, alongX(54, 10, 14), P), { tone: "mid" }));
  // Three toggle switches with their label plates.
  for (const x of [8, 24, 40]) {
    out.push(L(k.planOutline({ x: x - 5, y: -22, w: 10, d: 6, r: 0.8 }, H, P, 2), { tone: "lo" }));
    out.push(S(k.cylinder(x, 0, 4.4, H, 2, P, 24, 0.3), { tone: "mid" }));
    out.push(S(k.cylinder(x, 0, 2.6, H + 2, 1.6, P, 20), { tone: "mid" }));
    out.push(S(G.solidOf([[0, 1.1], [9, 1.1], [10, 1.7, 1], [12, 0]], G.frameAlong([x, 0, H + 3.6], [0, 0.34, 0.94]), P), { tone: "mid" }));
  }
  // The beacon: base, guard, lens and cap. Back bars, lens, front bars.
  const bx = -26;
  const by = -4;
  out.push(S(k.cylinder(bx, by, 15, H, 7, P, 56, 0.6), { tone: "mid" }));
  const LZ = H + 7;
  const bars = [0, 1, 2, 3, 4, 5].map((i) => (i / 6) * Math.PI * 2 + 0.4);
  const bar = (a) => S(k.cylinder(bx + 13.4 * Math.cos(a), by + 13.4 * Math.sin(a), 0.9, LZ, 26, P, 10), { tone: "mid", crease: "none" });
  const facing = (a) => Math.cos(a) * Math.cos((42 * Math.PI) / 180) + Math.sin(a) * Math.sin((42 * Math.PI) / 180) > 0;
  for (const a of bars.filter((a) => !facing(a))) out.push(bar(a));
  const lens = [[0, 10.5], [16, 10.5, 1], [20, 8.2, 1], [22.5, 4, 1], [23, 0]];
  out.push(S(G.solidOf(lens, vertical(bx, by, LZ), P), { tone: "hi", lit: true }));
  out.push(L(G.arcOf(vertical(bx, by, LZ), 8, 10.5, P) + G.arcOf(vertical(bx, by, LZ), 14, 10.5, P), { tone: "lit" }));
  for (const a of bars.filter(facing)) out.push(bar(a));
  out.push(S(k.cylinder(bx, by, 14.6, LZ + 26, 2, P, 48), { tone: "mid" }));
  out.push(S(k.cylinder(bx, by, 4, LZ + 28, 3, P, 20, 0.3), { tone: "mid" }));
  return out.join("");
}

export const FIGURES = {
  security: { draw: security, label: "A key standing in a pin-tumbler lock on a base plate; all five pins sit at the same height, so the lock will turn." },
  orders: { draw: orders, label: "A taped parcel riding a roller conveyor under a scanner arch." },
  payments: { draw: payments, label: "Four coin stacks in a counting tray; a gauge arm rests on the tallest stack, the payout." },
  verification: { draw: verification, label: "An identity card on a scan bed under a document camera on a stand." },
  disputes: { draw: disputes, label: "A balance scale with a phone on one pan and weights on the other, its pointer on the centre mark." },
  support: { draw: support, label: "A counter bell on a mat beside a spike of support tickets and a pen." },
  onboarding: { draw: onboarding, label: "A mailbox on a post with its flag raised." },
  internal: { draw: internal, label: "A warning beacon in a wire guard on a switch box with three toggles." },
};

export function svgOf(name) {
  const figure = FIGURES[name];
  const svg = k.figureSvg({ width: WIDTH, height: HEIGHT, label: figure.label, body: [base(), figure.draw()], standalone: "light" });
  return svg.replace("</style>", `${THEME}</style>`);
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/").replace(/^([A-Za-z]):/, "/$1:")}` || process.argv[1].endsWith("build.mjs")) {
  mkdirSync(OUT, { recursive: true });
  const cards = [];
  for (const name of Object.keys(FIGURES)) {
    const svg = svgOf(name);
    writeFileSync(join(OUT, `${name}.svg`), svg);
    cards.push(`<figure><div class="art">${svg}</div><figcaption>${name}</figcaption></figure>`);
  }
  writeFileSync(
    join(OUT, "sheet.html"),
    `<!doctype html><meta charset="utf-8"><title>Email art</title><style>body{margin:0;padding:24px;background:#f8f7f4;font:12px/1.4 system-ui}main{display:grid;grid-template-columns:repeat(2,480px);gap:20px}figure{margin:0;background:#fff;border:1px solid #e8e6df;border-radius:12px;overflow:hidden}figcaption{padding:8px 12px;color:#57575a}</style><main>${cards.join("")}</main>`,
  );
  console.log("wrote", Object.keys(FIGURES).length, "figures to", OUT);
}
