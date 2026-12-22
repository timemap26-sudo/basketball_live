import { J, body, median, mid } from './geometry.js';

const LIMBS = [[J.elL, J.elL], [J.wrL, J.elL], [J.idxL, J.elL], [J.elR, J.elR], [J.wrR, J.elR], [J.idxR, J.elR], [J.knL, J.knL], [J.anL, J.knL], [J.knR, J.knR], [J.anR, J.knR]];
const FAST = 22;      // torso lengths a second: no hand moves faster than this
const REACH = 1.25;    // and however slow the camera, no dunk moves a hand further than this between two frames
const LIMB_HOLD = 0.2, BODY_HOLD = 0.3;

/**
 * Tracking sometimes throws an arm, or the whole body, somewhere else for a frame or two.
 * Those jumps are held back, so that standing still stays still. A jump that lasts is real: it is let
 * through with cut = true, which tells the detectors to start again from there.
 */
export class Steady {
  constructor() { this.prev = null; this.t = 0; this.bodyAt = null; this.limb = {}; this.hips = []; }

  update(raw, t) {
    if (!raw) return null;
    const was = this.prev, dt = t - this.t;
    if (!was || dt > 0.6) return this.accept(raw, t, !!was);
    const a = body(was), b = body(raw), reach = 0.4 * a.T + 9 * a.T * dt;
    const gap = Math.max(Math.hypot(a.sh.x - b.sh.x, a.sh.y - b.sh.y), Math.hypot(a.hip.x - b.hip.x, a.hip.y - b.hip.y));
    if (gap > reach || b.T / a.T > 1.45 || a.T / b.T > 1.45) {
      this.bodyAt ??= t;
      if (t - this.bodyAt < BODY_HOLD) return was;       // this.t stays: the allowance grows while we wait
      return this.accept(raw, t, true);
    }
    this.bodyAt = null;
    const p = raw.map((q) => ({ ...q, out: false })), limit = Math.min(0.15 + FAST * dt, REACH) * b.T;
    const c0 = mid(a.sh, a.hip), c1 = mid(b.sh, b.hip);
    this.hips.push({ t, y: b.hip.y });
    while (this.hips[0].t < t - 3) this.hips.shift();
    const off = median(this.hips.map((h) => h.y)) - b.hip.y > 0.15 * b.T;   // off the floor
    for (const [i, root] of LIMBS) {
      const q = p[i], o = was[i];
      // The hands left the top of the picture in a jump: they are up there, whatever the tracker guesses.
      if (q.up && off) { q.x = q.up.x; q.y = q.up.y; q.out = true; this.limb[i] = null; continue; }
      if (o.out && off) { this.limb[i] = null; continue; }                      // and back in: nothing to compare with
      const hx = o.x + c1.x - c0.x, hy = o.y + c1.y - c0.y;   // where it was, moved with the body
      const lost = (q.v ?? 1) < 0.3 && (p[root].v ?? 1) < 0.3;                       // neither this joint nor its root is seen: a guess
      const wild = Math.hypot(q.x - hx, q.y - hy) > limit;
      if (!lost && !wild) { this.limb[i] = null; continue; }
      this.limb[i] ??= t;
      if (lost || t - this.limb[i] < LIMB_HOLD) { q.x = hx; q.y = hy; } else this.limb[i] = null;
    }
    this.prev = p; this.t = t;
    return p;
  }

  accept(raw, t, cut) {
    this.prev = raw.map((q) => ({ ...q })); this.t = t; this.bodyAt = null; this.limb = {}; this.hips = [];
    if (!cut) return this.prev;
    const out = this.prev.slice(); out.cut = true;
    return out;
  }
}
