import { J, body } from './geometry.js';

const HOLD = 1, SETTLE = 0.3;

/** Both hands over the head. */
export function handsUp(p) {
  const { T } = body(p), ok = (i, v) => (p[i].v ?? 1) > v;
  if (!ok(J.shL, 0.5) || !ok(J.shR, 0.5)) return false;
  // A hand out of the top of the picture is hard to see, so a seen elbow above its shoulder vouches for it.
  return [[J.shL, J.elL, J.wrL], [J.shR, J.elR, J.wrR]].every(([s, e, w]) => p[w].y < p[J.nose].y - 0.1 * T
    && (ok(w, 0.4) || (ok(e, 0.4) && p[e].y < p[s].y - 0.2 * T)));
}

/**
 * Waits for someone to raise both hands and keep them there for HOLD seconds.
 * The hands have to be seen down first: arms still up from cheering or from the last shot do not count.
 */
export class RaiseDetector {
  constructor() { this.t = null; this.level = 0; this.down = 0; this.ready = false; this.up = false; }

  /** 0 to 1; 1 means go. */
  update(poses, t) {
    const dt = this.t === null ? 0 : Math.min(0.2, t - this.t);
    this.t = t;
    this.up = poses.some(handsUp);
    if (!this.ready) {
      this.down = this.up || !poses.length ? 0 : this.down + dt;
      this.ready = this.down >= SETTLE;
      return 0;
    }
    this.level = Math.max(0, this.level + (this.up ? dt : -2 * dt)); // a lost frame costs a little, not everything
    return Math.min(1, this.level / HOLD);
  }
}
