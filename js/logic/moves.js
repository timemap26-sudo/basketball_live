import { J, lerp, smooth, clamp } from './geometry.js';

// A small puppet. It drives the on-screen dunk lessons, the no-camera demo and the tests.
// Everything is in torso lengths; +x is the right of the screen.
const UP = 0.58, FORE = 0.56, THIGH = 0.85, SHIN = 0.85;

function ik(a, b, l1, l2, side) {
  let dx = b.x - a.x, dy = b.y - a.y;
  let d = Math.hypot(dx, dy) || 1e-3;
  const m = clamp(d, 0.05, (l1 + l2) * 0.999);
  dx *= m / d; dy *= m / d; d = m;
  const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const th = Math.atan2(dy, dx) + side * Math.acos(c);
  return { joint: { x: a.x + Math.cos(th) * l1, y: a.y + Math.sin(th) * l1 }, end: { x: a.x + dx, y: a.y + dy } };
}

const REST = { crouch: 0, lift: 0, spin: 0, kneeL: 0, kneeR: 0, eR: 1, eL: -1, R: [-0.24, 0.42], L: [0.24, 0.42] };

/** Landmarks for hips at (x, y) with torso length T. */
export function pose(q, { x, y, T }) {
  const k = { ...REST, ...q }, c = Math.cos(k.spin), s = Math.sin(k.spin);
  const hy = k.crouch - k.lift;
  const at = (px, py) => ({ x: x + px * T, y: y + py * T, v: 1 });
  const p = [];
  const sh = { R: { x: 0.36 * c, y: hy - 1 }, L: { x: -0.36 * c, y: hy - 1 } };
  const hip = { R: { x: 0.19 * c, y: hy }, L: { x: -0.19 * c, y: hy } };
  p[J.nose] = at(s * 0.12, hy - 1.46);
  p[J.earR] = at(0.14 * c, hy - 1.48); p[J.earL] = at(-0.14 * c, hy - 1.48);
  for (const h of ['R', 'L']) {
    const w = { x: sh[h].x + k[h][0] * c, y: sh[h].y + k[h][1] };
    const flip = c < 0 ? -1 : 1;
    const r = ik(sh[h], w, UP, FORE, (h === 'R' ? k.eR : k.eL) * flip);
    p[J['sh' + h]] = at(sh[h].x, sh[h].y);
    p[J['el' + h]] = at(r.joint.x, r.joint.y);
    p[J['wr' + h]] = at(r.end.x, r.end.y);
    p[J['idx' + h]] = at(r.end.x + (r.end.x - r.joint.x) * 0.25, r.end.y + (r.end.y - r.joint.y) * 0.25);
    const up = h === 'R' ? k.kneeR : k.kneeL, side = (h === 'R' ? 1 : -1) * c;
    const foot = { x: hip[h].x + 0.08 * side, y: 1.66 - k.lift * 0.94 };
    const leg = ik(hip[h], foot, THIGH, SHIN, h === 'R' ? -flip : flip);
    const raised = { x: hip[h].x + 0.42 * side, y: hy + 0.2 };
    const kn = { x: lerp(leg.joint.x, raised.x, up), y: lerp(leg.joint.y, raised.y, up) };
    const an = { x: lerp(leg.end.x, raised.x - 0.12 * side, up), y: lerp(leg.end.y, raised.y + 0.78, up) };
    p[J['hip' + h]] = at(hip[h].x, hip[h].y);
    p[J['kn' + h]] = at(kn.x, kn.y);
    p[J['an' + h]] = at(an.x, an.y);
  }
  for (let i = 0; i < 33; i++) p[i] ??= { ...p[J.nose] };
  return p;
}

const jump = (t, a, b, h) => (t > a && t < b ? h * 4 * (t - a) * (b - t) / (b - a) ** 2 : 0);
const keys = (t, list) => {
  let i = 0;
  while (i < list.length - 1 && t >= list[i + 1][0]) i++;
  const [t0, a] = list[i], [t1, b] = list[Math.min(i + 1, list.length - 1)];
  const f = t1 > t0 ? smooth((t - t0) / (t1 - t0)) : 0, o = {};
  for (const k of new Set([...Object.keys(REST), ...Object.keys(a)])) {
    const u = a[k] ?? REST[k], v = b[k] ?? REST[k];
    o[k] = Array.isArray(u) ? [lerp(u[0], v[0], f), lerp(u[1], v[1], f)] : lerp(u, v, f);
  }
  return o;
};
const DOWN = { crouch: 0.28 };
const END = [[1.7, { crouch: 0.12, R: [0.1, 0.55], L: [-0.1, 0.55] }], [2.1, {}]];

export const MOVE_TIME = 2.6;
export const MOVES = {
  one: (t) => ({ ...keys(t, [[0, {}], [0.5, DOWN], [0.72, { R: [0.1, 0.1], L: [-0.2, 0.7] }],
    [1.0, { R: [0.12, -1.1], L: [-0.3, 0.8] }], [1.1, { R: [0.1, -1.1], L: [-0.3, 0.8] }], [1.28, { R: [0.12, 0.1], L: [-0.3, 0.8] }], ...END]), lift: jump(t, 0.7, 1.4, 0.55) }),
  two: (t) => ({ ...keys(t, [[0, {}], [0.5, DOWN], [0.72, { R: [-0.2, 0], L: [0.2, 0] }],
    [1.0, { R: [-0.1, -1.1], L: [0.1, -1.1] }], [1.1, { R: [-0.1, -1.1], L: [0.1, -1.1] }], [1.28, { R: [0, 0.1], L: [0, 0.1] }], ...END]), lift: jump(t, 0.7, 1.4, 0.55) }),
  tomahawk: (t) => ({ ...keys(t, [[0, {}], [0.5, DOWN], [0.75, { R: [0.25, -0.2], L: [-0.4, 0.5] }],
    [0.92, { R: [-0.12, -0.55], L: [-0.5, 0.5] }], [1.08, { R: [-0.12, -0.55], L: [-0.5, 0.5] }],
    [1.2, { R: [0.08, -1.1], L: [-0.4, 0.6] }], [1.36, { R: [0.1, 0.1], L: [-0.3, 0.8] }], ...END]), lift: jump(t, 0.7, 1.5, 0.6) }),
  reverse: (t) => ({ ...keys(t, [[0, {}], [0.5, { ...DOWN, spin: 0.6 }], [0.85, { spin: Math.PI, R: [0, 0], L: [0, 0] }],
    [1.05, { spin: Math.PI, R: [-0.1, -1.1], L: [0.1, -1.1] }], [1.15, { spin: Math.PI, R: [-0.1, -1.1], L: [0.1, -1.1] }],
    [1.33, { spin: Math.PI, R: [0, 0.1], L: [0, 0.1] }], [1.75, { spin: Math.PI, crouch: 0.1 }], [2.4, {}]]), lift: jump(t, 0.72, 1.45, 0.55) }),
  windmill: (t) => {
    const k = keys(t, [[0, {}], [0.35, { crouch: 0.2, R: [0, 1.08] }], [1.25, { L: [-0.3, 0.8] }], ...END]);
    if (t > 0.35 && t < 1.3) {
      const a = Math.PI / 2 - (t - 0.35) / 0.95 * Math.PI * 3.35;
      k.R = [Math.cos(a) * 1.08, Math.sin(a) * 1.08];
    }
    return { ...k, lift: jump(t, 0.65, 1.42, 0.6) };
  },
  spin: (t) => ({ ...keys(t, [[0, {}], [0.5, DOWN], [0.62, { R: [-0.2, 0.3], L: [0.2, 0.3] }], [1.08, { spin: Math.PI * 2, R: [-0.05, -0.8], L: [0.05, -0.8] }],
    [1.2, { spin: Math.PI * 2, R: [-0.05, -1.1], L: [0.05, -1.1] }], [1.4, { spin: Math.PI * 2, R: [0, 0.1], L: [0, 0.1] }],
    [2.1, { spin: Math.PI * 2 }], [2.6, { spin: Math.PI * 2 }]]), lift: jump(t, 0.62, 1.5, 0.6) }),
  legs: (t) => ({ ...keys(t, [[0, {}], [0.5, DOWN], [0.82, { kneeL: 1, R: [-0.75, 1.32], L: [-0.4, 0.6] }],
    [0.98, { kneeL: 1, R: [-0.6, 1.3], L: [-0.35, 1.3] }], [1.24, { kneeL: 0.2, R: [0.2, 0.7], L: [-0.1, -1.1] }],
    [1.3, { R: [0.2, 0.7], L: [-0.1, -1.1] }], [1.48, { R: [0.2, 0.7], L: [-0.1, 0.1] }], ...END]), lift: jump(t, 0.62, 1.55, 0.7) }),
};

export const SHOT_TIME = 2.6;
/** One jump shot. power ~1 is this puppet's natural stroke, lean bends the forearm sideways. */
export function shotMove(t, power = 1, lean = 0) {
  const d = 0.2 / power, up = 0.95 + d;
  return keys(t, [[0, {}], [0.55, { crouch: 0.3 }], [0.95, { R: [0.02, -0.34], L: [0.5, -0.3] }],
    [up, { R: [0.03 + lean, -1.1], L: [0.4, -0.6] }], [up + 0.55, { R: [0.03 + lean, -1.1], L: [0.3, -0.3] }], [up + 0.95, {}], [SHOT_TIME, {}]]);
}

/** Dribbling with one hand, about 1.7 bounces a second. */
export const dribblePose = (t, hand = 'R', rate = 1.7) => {
  const y = 0.72 - 0.2 * Math.cos(t * rate * Math.PI * 2);
  return hand === 'R' ? { crouch: 0.2, R: [0.22, y], L: [-0.32, 0.5], eR: -1, eL: 1 } : { crouch: 0.2, L: [-0.22, y], R: [0.32, 0.5], eR: -1, eL: 1 };
};
/** Both hands up in front: give me the ball. */
export const CALL = { crouch: 0.15, R: [0.12, -0.12], L: [-0.12, -0.12], eR: 1, eL: -1 };
/** Defending: low, arms wide. */
export const GUARD = { crouch: 0.3, R: [0.62, 0.05], L: [-0.62, 0.05] };
export const HANDS_UP = { R: [0.12, -1.08], L: [-0.12, -1.08] };
/** A quick grab at the ball in front, starting from a guarding stance. */
export const reachPose = (u) => { const f = smooth(u / 0.13) * (1 - smooth((u - 0.25) / 0.25)); return { crouch: 0.3, R: [lerp(0.62, 0.2, f), lerp(0.05, 0.62, f)], L: [-0.62, 0.05] }; };
