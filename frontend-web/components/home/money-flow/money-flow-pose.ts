/**
 * Fig 3: the sizes, the projection and the pose model (poseAt, needleAt),
 * which the client needs to move the bench. The drawing itself is in
 * money-flow.ts, which only the server runs.
 */
import * as k from "@/components/iso/iso-kit";
import type { Plan, Plane, Point3 } from "@/components/iso/iso-kit";
import type { MoneyHolder } from "../homeContent";

export const WIDTH = 800;
export const HEIGHT = 450;

export const PLATE: Plan = { x: -170, y: -58, w: 340, d: 186, r: 8 };
export const PLATE_H = 10;
export const FOOT_H = 5;

// Money rail (back).
export const MONEY_Y = -18;
export const RAIL_X0 = -152;
export const RAIL_X1 = 152;
export const RAIL_H = 3;
export const BUYER_X = -120;
export const SELLER_X = 120;

// Shuttle and coins, built at x = 0 and moved along x.
export const SHUTTLE: Plan = { x: -17, y: MONEY_Y - 12, w: 34, d: 24, r: 3 };
export const SHUTTLE_TOP = 8;
export const COIN_R = 9.5;
export const COIN_H = 2.3;
export const COINS = 4;
export const COIN_TOP = SHUTTLE_TOP + COIN_H * COINS;

// Vault on four legs; the money rail runs underneath it.
export const VAULT: Plan = { x: -34, y: -46, w: 68, d: 52, r: 3 };
export const VAULT_FRONT = VAULT.y + VAULT.d;
export const VAULT_RIGHT = VAULT.x + VAULT.w;
export const VAULT_Z = 38;
export const VAULT_H = 44;
export const VAULT_TOP = VAULT_Z + VAULT_H;
export const LEGS = k.corners(VAULT, 5);

// Lock pin: drawn down (resting on the coins), lifted by PIN_LIFT.
export const PIN_R = 3.2;
export const PIN_FOOT = COIN_TOP + 0.3;
export const PIN_LIFT = 11;

// Holder lamps on posts behind each station.
export const POST_Y = -44;
export const POST_TOP = 24;

// Goods rail (front), the turntable where the phone arrives, and the spur.
export const GOODS_Y = 44;
export const GOODS_X0 = -110;
export const GOODS_X1 = 152;
export const CHECK_X = -78;
export const TABLE_R = 24;
export const SPUR_Y0 = GOODS_Y + TABLE_R + 1;
export const SPUR_Y1 = 118;
export const REVIEW_Y = 98;
export const SELLER_PARCEL_X = 116;

// The carrier and the phone, built at (0, 0) and moved in x and y.
export const CARRIER: Plan = { x: -24, y: -15, w: 48, d: 30, r: 3 };
export const CARRIER_TOP = RAIL_H + 5;
export const PHONE: Plan = { x: -19, y: -12.5, w: 36, d: 18, r: 3 };
export const PHONE_Z = CARRIER_TOP + 1.2;
export const PHONE_TOP = PHONE_Z + 2.4;
export const TAG: Plan = { x: 2, y: 7.5, w: 18, d: 6.5, r: 1 };

// The buyer's 48-hour dial, beside where the phone arrives.
export const DIAL: Plane = [-146, GOODS_Y];
export const DIAL_R = 14;
export const DIAL_Z = 14;
export const DIAL_TOP = DIAL_Z + 8;
export const DIAL_FROM = -0.75 * Math.PI;
export const DIAL_SPAN = 1.5 * Math.PI;
export const WINDOW_HOURS = 48;
/** Where the needle rests while the buyer is checking (the still for "check"). */
export const CHECK_HOURS = 20;

// The mediator's lamp: a post behind the spur's end and an arm over it.
export const STAND: Plan = { x: -142, y: REVIEW_Y - 12, w: 26, d: 24, r: 3 };
export const STAND_POST: Plane = [-129, REVIEW_Y];
export const ARM_Z = 36;
export const HEAD_R = 8;
export const HEAD_Z = ARM_Z - 13;

export const LAMP: Plane = [22, -34];
export const LAMP_TOP = VAULT_TOP + 5.5;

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

/** The needle for a number of hours left in the 48-hour window. */
export function needleAt(hoursLeft: number) {
  const angle = DIAL_FROM + DIAL_SPAN * Math.max(0, Math.min(1, hoursLeft / WINDOW_HOURS));
  const [x, y] = DIAL;
  const sx = Math.sin(angle);
  const sy = -Math.cos(angle);
  return k.lineOnTop([x - sx * 3, y - sy * 3], [x + sx * (DIAL_R - 3.6), y + sy * (DIAL_R - 3.6)], DIAL_TOP + 0.2, P);
}

// ---------------------------------------------------------------------------
// The pose: where every moving part is for a value of u (0 to 5).

export type Holder = MoneyHolder;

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

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const ease = (v: number) => {
  const t = clamp01(v);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
/** Eased 0..1 as f runs from `from` to `to`. */
export const span = (f: number, from: number, to: number) => ease((f - from) / (to - from));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const SELLER_STOP: Plane = [SELLER_PARCEL_X, GOODS_Y];
export const CHECK_STOP: Plane = [CHECK_X, GOODS_Y];
export const REVIEW_STOP: Plane = [CHECK_X, REVIEW_Y];

export const LAST_STEP = 5;
/** Where, between "released" and the branch, the scene cuts (the stage is fully dimmed). */
export const CUT = 0.3;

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
