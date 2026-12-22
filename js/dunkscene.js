import { J, clamp, lerp, mid, smooth } from './logic/geometry.js';
import { MOVES, pose } from './logic/moves.js';
import { drawBall, drawFigure, drawSideHoop } from './draw.js';

// The moment in each move when the hand meets the rim.
const HIT = { one: 1.165, two: 1.165, tomahawk: 1.26, reverse: 1.217, windmill: 1.272, spin: 1.275, legs: 1.367 };
const LEAP = 0.62, HANG = 0.4;
export const SCENE_TIME = 3.1;

/** A puppet runs in, dunks, hangs on the rim and lands. Used for the home page and the lessons. */
export function dunkScene(g, kind, u, { x, rimX, floor, T, shirt, num = '1', stand = false }) {
  const hit = HIT[kind], left = kind === 'legs', rim = { x: rimX, y: floor - 5.4 * T, w: T };
  const at = u < hit ? u : u < hit + HANG ? hit : u - HANG;
  const q = MOVES[kind](at), side = left ? 'L' : 'R';
  const rel = (v) => { const p = pose(MOVES[kind](v), { x: 0, y: 0, T }); return p[J['wr' + side]]; };
  const grip = rel(hit), goalX = rim.x - grip.x, goalY = floor - 1.66 * T + grip.y - rim.y;
  let px, fly;
  if (u < LEAP) {
    const r = u / LEAP; px = lerp(x - T * 0.9, lerp(x, goalX, 0.28), r); fly = 0;
    q.kneeL = 0.75 * Math.max(0, Math.sin(u * 17)); q.kneeR = 0.75 * Math.max(0, -Math.sin(u * 17)); q.crouch *= 0.4;
  } else if (u < hit) {
    const r = (u - LEAP) / (hit - LEAP); px = lerp(lerp(x, goalX, 0.28), goalX, r); fly = goalY * (1 - (1 - r) ** 2);
  } else {
    const d = u - hit - HANG; px = goalX + (d < 0 ? Math.sin((u - hit) * 8) * T * 0.08 : 0); fly = d < 0 ? goalY : Math.max(0, goalY - 9.5 * T * d * d * 1.6);
  }
  const p = pose(q, { x: px, y: floor - 1.66 * T - fly, T });
  const s = u - hit;
  const fx = {
    bend: s < 0 ? 0 : s < HANG ? 0.32 * smooth(s / 0.07) : 0.28 * Math.exp(-(s - HANG) * 5) * Math.cos((s - HANG) * 34),
    sway: s < 0 ? 0 : Math.sin(s * 13) * Math.exp(-s * 2.4), flash: s < 0 ? 0 : Math.exp(-s * 5),
    rattle: s < 0 ? 0 : Math.sin(s * 46) * Math.exp(-s * 4), floor: stand ? floor : null,
  };
  drawSideHoop(g, rim.x, rim.y, rim.w, 'back', fx);
  if (s >= 0) {
    const fallen = 4.5 * T * s + 11 * T * s * s, low = floor - T * 0.25, y = rim.y + fallen;
    const b = Math.max(0, s - 0.52);
    drawBall(g, rim.x - T * 0.5 * b, y < low ? y : low - Math.abs(Math.sin(b * 6)) * T * 1.3 * Math.exp(-b * 1.6), T * 0.25, s * 4);
  }
  drawSideHoop(g, rim.x, rim.y, rim.w, 'front', fx);
  g.fillStyle = `rgba(20,10,30,${0.28 - clamp(fly / (T * 12), 0, 0.16)})`;
  g.beginPath(); g.ellipse(px, floor + T * 0.06, T * 0.8, T * 0.1, 0, 0, 7); g.fill();
  drawFigure(g, p, T, { shirt, num });
  if (s < 0) {
    const a = p[J.wrL], c = p[J.wrR], near = Math.hypot(a.x - c.x, a.y - c.y) < 0.7 * T;
    const w = near ? mid(a, c) : a.y < c.y - 0.6 * T ? p[J.idxL] : p[J.idxR];
    drawBall(g, w.x, w.y - (near ? 0.08 * T : 0), T * 0.25, u * 3);
  }
}
