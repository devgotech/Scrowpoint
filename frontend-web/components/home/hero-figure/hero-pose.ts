/**
 * Fig 1 (the hero): the sizes, the projection and the magnifier's travel,
 * which the client needs to move the magnifier. The drawing itself is in
 * hero-figure.ts, which only the server runs.
 */
import * as k from "@/components/iso/iso-kit";
import type { Plan, Plane } from "@/components/iso/iso-kit";

export const WIDTH = 640;
export const HEIGHT = 420;

export const PLATE: Plan = { x: -124, y: -54, w: 248, d: 108, r: 8 };
export const PLATE_H = 10;
export const FOOT_H = 5;

// The money side: a plinth, the cage on it, the dial and the lamp.
export const PLINTH: Plan = { x: -112, y: -46, w: 98, d: 90, r: 4 };
export const PLINTH_H = 6;
export const CAGE: Plane = [-72, -12];
export const BASE_R = 28;
export const BASE_TOP = PLINTH_H + 4;
export const BAR_R = 23.5;
export const BARS = 18;
export const BAR_TOP = BASE_TOP + 40;
export const HOOP_Z = BASE_TOP + 22;
export const HOOP_R = BAR_R + 1.6;
export const LID_R = 28;
export const LID_H = 3.6;
export const LID_TOP = BAR_TOP + LID_H;
export const CRADLE_R = 14;
export const COIN_R = 10.5;
export const COIN_H = 2.4;
export const COINS = 7;
export const COIN_BASE = BASE_TOP + 2.6;
export const COIN_TOP = COIN_BASE + COIN_H * COINS;
/** The bolt and its tabs stand at this angle round the cage, toward the dial. */
export const BOLT_ANGLE = (22 * Math.PI) / 180;
export const BOLT_AT = 31.5;
export const BOLT_R = 1.6;

/** How far the lid and the bolt start raised, for the entrance. */
export const LID_LIFT = 15;
export const BOLT_LIFT = 11;

export const DIAL: Plane = [-34, 25];
export const DIAL_BASE_TOP = PLINTH_H + 6;
export const DIAL_Z = PLINTH_H + 13;
export const DIAL_TOP = DIAL_Z + 7;
export const DIAL_R = 13;
export const DIAL_FROM = -0.75 * Math.PI;
export const DIAL_SPAN = 1.5 * Math.PI;

export const LAMP: Plane = [-63, 34];
export const LAMP_POST_TOP = PLINTH_H + 11;

// The checking side: the mat, the phone, the gantry and the magnifier.
export const MAT: Plan = { x: -2, y: -40, w: 110, d: 78, r: 4 };
export const MAT_TOP = 2.5;
export const PHONE: Plan = { x: 18, y: -13, w: 72, d: 35, r: 5 };
export const PHONE_H = 3.4;
export const PHONE_TOP = MAT_TOP + PHONE_H;
export const POSTS: Plane[] = [
  [10, -32],
  [98, -32],
];
export const RAIL_Z = 40;
export const RAIL_TOP = RAIL_Z + 4;
/** The magnifier's resting x (over the middle of the phone) and its travel. */
export const LOUPE_X = 54;
export const LOUPE_MIN = 30;
export const LOUPE_MAX = 78;
/** Where the magnifier glides in from, for the entrance. */
export const LOUPE_FROM = 84;
export const LENS: Plane = [0, 7];
export const LENS_R = 11;
export const LENS_Z = 13;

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

/** The SVG transform that moves the magnifier from its resting x to `x`. */
export const loupeAt = (x: number) => k.translateAlong(P, [x - LOUPE_X, 0, 0]);
