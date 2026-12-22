// MediaPipe Pose landmark indexes. Points are in stage pixels, already mirrored,
// so a player facing the iPad has their right hand on the right of the screen.
export const J = {
  nose: 0, earL: 7, earR: 8, shL: 11, shR: 12, elL: 13, elR: 14, wrL: 15, wrR: 16,
  idxL: 19, idxR: 20, hipL: 23, hipR: 24, knL: 25, knR: 26, anL: 27, anR: 28,
};
export const ARM = {
  L: { sh: J.shL, el: J.elL, wr: J.wrL, idx: J.idxL },
  R: { sh: J.shR, el: J.elR, wr: J.wrR, idx: J.idxR },
};
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/** Inner angle at b, in degrees (180 = straight). */
export function angle(a, b, c) {
  const v1 = Math.atan2(a.y - b.y, a.x - b.x);
  const v2 = Math.atan2(c.y - b.y, c.x - b.x);
  let d = Math.abs(v1 - v2) * 180 / Math.PI;
  return d > 180 ? 360 - d : d;
}

export function median(list) {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** Body measures that every detector is normalised by. */
export function body(p) {
  const sh = mid(p[J.shL], p[J.shR]);
  const hip = mid(p[J.hipL], p[J.hipR]);
  return { sh, hip, T: Math.max(dist(sh, hip), dist(p[J.shL], p[J.shR]) * 1.1, 1) };
}
