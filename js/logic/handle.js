import { J, ARM, body, lerp } from './geometry.js';

/**
 * Dribbling, and asking for the ball.
 * update() returns null or {hand, cross}: a hand pushed down at waist height; cross = it changed hands.
 * calling is true while both hands have been up at chest height or higher for a moment.
 */
export class Handler {
  constructor() { this.reset(); }
  reset() {
    this.h = { L: null, R: null };
    this.hist = [];
    this.T = 0;
    this.last = { t: -9, hand: null };
    this.upSince = null;
    this.calling = false;
  }

  update(p, t) {
    const b = body(p);
    this.T = this.T ? this.T + (b.T - this.T) * 0.1 : b.T;
    const T = this.T, prev = this.hist[this.hist.length - 1];
    if (prev && t - prev.t > 0.5) this.reset(), this.T = T;
    this.hist.push({ t, L: p[J.wrL].y, R: p[J.wrR].y });
    while (this.hist[0].t < t - 0.4) this.hist.shift();

    const chest = b.sh.y + 0.38 * T;
    const up = p[J.wrL].y < chest && p[J.wrR].y < chest;
    this.upSince = up ? this.upSince ?? t : null;
    this.calling = up && t - this.upSince >= 0.18;

    let best = null;
    for (const k of ['R', 'L']) {
      const y = p[ARM[k].wr].y, s = this.h[k] ??= { top: y, low: y, armed: true };
      if (!s.armed) {
        s.low = Math.max(s.low, y);
        if (s.low - y > 0.09 * T) { s.armed = true; s.top = y; }
        continue;
      }
      s.top = Math.min(s.top, y);
      if (y < b.sh.y + 0.3 * T) s.high = true;          // this hand is coming down from a catch or a call
      if (y < b.sh.y + 0.3 * T) continue;               // above the chest it is a shot or a call, not a dribble
      const drop = (y - s.top) / T, speed = this.speed(k, t) / T;
      if (drop > 0.12 && speed > 0.8 && (!best || drop > best.drop)) best = { k, drop };
    }
    if (!best || t - this.last.t < 0.2) return null;
    // Both arms swing a little; only the hand that pushed is spent.
    const s = this.h[best.k];
    const high = s.high;
    s.armed = false; s.high = false; s.low = p[ARM[best.k].wr].y;
    // Lowering the arms after a catch may bounce the ball, but it is never half of a crossover.
    const cross = !high && this.last.hand !== null && this.last.hand !== best.k && t - this.last.t < 1.3;
    this.last = { t, hand: high ? null : best.k };
    return { hand: best.k, cross };
  }

  speed(k, t) {
    let i = this.hist.length - 2;
    if (i < 0) return 0;
    while (i > 0 && t - this.hist[i - 1].t <= 0.07) i--;
    const o = this.hist[i], n = this.hist[this.hist.length - 1];
    return (n[k] - o[k]) / Math.max(t - o.t, 0.016);
  }
}

/** A quick reach at someone else's ball: a hand thrown out or down below the chin. */
export class Swipe {
  constructor() { this.hist = []; this.at = -9; }
  update(p, t) {
    const b = body(p), rel = (i) => ({ x: (p[i].x - b.sh.x) / b.T, y: (p[i].y - b.sh.y) / b.T });
    if (this.hist.length && t - this.hist[this.hist.length - 1].t > 0.4) this.hist = [];
    this.hist.push({ t, L: rel(J.wrL), R: rel(J.wrR) });
    while (this.hist[0].t < t - 0.25) this.hist.shift();
    if (t - this.at < 0.45) return null;
    const n = this.hist.length;
    let i = n - 2;
    if (i < 0) return null;
    while (i > 0 && t - this.hist[i - 1].t <= 0.075) i--;
    for (const k of ['R', 'L']) {
      const a = this.hist[i][k], c = this.hist[n - 1][k], dt = Math.max(t - this.hist[i].t, 0.016);
      const vx = (c.x - a.x) / dt, vy = (c.y - a.y) / dt;
      if (Math.hypot(vx, vy) < 3 || Math.hypot(c.x - a.x, c.y - a.y) < 0.16) continue;
      if (c.y < -0.1 || vy < -0.6 * Math.abs(vx) - 0.2) continue;   // up is a block, not a steal
      this.at = t;
      return { hand: k };
    }
    return null;
  }
}

/** The ball between hand and floor. Positions are whatever space hand() and floor are given in. */
const DOWN = 0.17, UP = 0.21;
export class Bounce {
  constructor() { this.b = null; this.side = null; this.doneAt = -9; this.pos = null; this.hit = false; }

  push(hand, t) {
    if (this.b && t - this.b.t < DOWN) return;          // already on its way to the floor
    this.b = { t, hand, from: this.pos };
    this.hit = true;
  }

  /** Ball position, or null when it is simply in the hands. onFloor is called at each bounce. */
  at(t, hand, floor, onFloor) {
    const { b } = this;
    if (b) {
      const to = hand(b.hand), from = b.from ??= { ...to }, u = t - b.t, all = u / (DOWN + UP);
      if (all < 1) {
        const x = lerp(from.x, to.x, all);
        if (u < DOWN) return (this.pos = { x, y: lerp(from.y, floor, (u / DOWN) ** 1.5) });
        if (this.hit) { this.hit = false; onFloor?.(); }
        return (this.pos = { x, y: lerp(floor, to.y, 1 - (1 - (u - DOWN) / UP) ** 1.6) });
      }
      this.b = null; this.side = b.hand; this.doneAt = t;
    }
    // Stay in the dribbling hand between bounces rather than jumping to the other one.
    if (this.side && t - this.doneAt < 0.8) return (this.pos = hand(this.side));
    this.pos = null;
    return null;
  }
  stop() { this.b = null; this.side = null; this.pos = null; }
}
