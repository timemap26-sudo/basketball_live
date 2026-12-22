import { J, ARM, angle, body, dist, mid, clamp } from './geometry.js';

/**
 * Watches one player's landmarks and reports releases.
 * update() returns null, or
 *   {type:'release', hand, x, y, speed, lean, elbow, knee}   when the ball leaves the hand
 *   {type:'follow', held, elbow}   0.35 s later; elbow is the straightest it got
 * speed is in torso lengths per second, lean in degrees off vertical (+ = right of screen).
 */
export class ShotDetector {
  constructor() { this.reset(); }

  reset() {
    this.state = 'wait'; // wait → ready → cool → wait
    this.hist = [];
    this.hand = 'R';
    this.follow = null;
    this.ball = null;
    this.releasedAt = -9;
    this.T = 0;
  }

  get holding() { return this.state === 'ready'; }

  update(p, t) {
    if (p.cut) this.reset();
    const b = body(p);
    this.T = this.T ? this.T + (b.T - this.T) * 0.12 : b.T;
    const T = this.T;
    const nose = p[J.nose];
    const last = this.hist[this.hist.length - 1];
    if (last && t - last.t > 0.5) this.hist = []; // tracking gap: old speeds mean nothing

    if (this.state !== 'cool') {
      const gap = p[J.wrL].y - p[J.wrR].y;
      if (gap > 0.3 * T) this.hand = 'R';
      else if (gap < -0.3 * T) this.hand = 'L';
    }
    const arm = ARM[this.hand];
    const wr = p[arm.wr], el = p[arm.el], sh = p[arm.sh];
    this.hist.push({ t, L: { ...p[J.wrL] }, R: { ...p[J.wrR] }, knee: kneeAngle(p) });
    while (this.hist[0].t < t - 1.1) this.hist.shift();

    const both = dist(p[J.wrL], p[J.wrR]) < 0.75 * T;
    this.ball = both ? mid(p[J.wrL], p[J.wrR]) : { x: wr.x, y: wr.y };
    this.ball.y -= 0.1 * T;

    let out = null;
    if (this.follow) {
      const a = ARM[this.follow.hand];
      this.follow.elbow = Math.max(this.follow.elbow, angle(p[a.sh], p[a.el], p[a.wr]));
    }
    if (this.follow && t >= this.follow.t + 0.35) {
      out = { type: 'follow', held: p[ARM[this.follow.hand].wr].y < nose.y + 0.1 * T, elbow: this.follow.elbow };
      this.follow = null;
    }

    const lowered = p[J.wrL].y > nose.y + 0.3 * T && p[J.wrR].y > nose.y + 0.3 * T;
    if (this.state === 'cool' && lowered && t - this.releasedAt > 0.5) this.state = 'wait';
    if (this.state === 'wait' && lowered) this.state = 'ready';
    if (this.state !== 'ready') return out;

    const elbow = angle(sh, el, wr);
    if (wr.y < nose.y - 0.1 * T && elbow > 140) {
      const { peak, now } = this.upSpeed(t, T);
      if (peak >= 1.8 && now < 0.7 * peak) { // the push has ended: this is where the ball leaves
        this.state = 'cool';
        this.releasedAt = t;
        this.follow = { t, hand: this.hand, elbow };
        const from = angleOff(el, wr), whole = angleOff(sh, wr);
        return {
          type: 'release', hand: this.hand, x: wr.x, y: wr.y - 0.12 * T, speed: peak,
          lean: clamp(from * 0.6 + whole * 0.4, -60, 60), elbow,
          knee: Math.min(...this.hist.map((h) => h.knee)),
        };
      }
    }
    return out;
  }

  /** Peak and current upward wrist speed over the last 0.35 s, each across at least 55 ms. */
  upSpeed(t, T) {
    const h = this.hist, k = this.hand;
    let peak = 0, now = 0;
    for (let i = 1; i < h.length; i++) {
      if (h[i].t < t - 0.35) continue;
      let j = i - 1;
      while (j > 0 && h[i].t - h[j].t < 0.055) j--;
      const dt = h[i].t - h[j].t;
      if (dt < 0.02) continue;
      now = (h[j][k].y - h[i][k].y) / dt / T;
      peak = Math.max(peak, now);
    }
    return { peak, now };
  }
}

function kneeAngle(p) {
  return Math.min(angle(p[J.hipL], p[J.knL], p[J.anL]), angle(p[J.hipR], p[J.knR], p[J.anR]));
}
const angleOff = (a, b) => Math.atan2(b.x - a.x, a.y - b.y) * 180 / Math.PI;

export const DISTANCES = {
  near: { name: '近距離', power: 0.85, pts: 2, scale: 1.12 },
  mid: { name: '中距離', power: 1, pts: 2, scale: 0.94 },
  three: { name: '三分球', power: 1.2, pts: 3, scale: 0.76 },
};
export const LEVELS = {
  easy: { name: '輕鬆', power: 0.4, lean: 30 },
  normal: { name: '標準', power: 0.27, lean: 20 },
  hard: { name: '嚴格', power: 0.17, lean: 13 },
};

/** A player's own natural stroke, learned from the first shot of the session. */
export function calibrate(shot) {
  return { speed: clamp(shot.speed, 2.2, 20), lean: clamp(shot.lean, -20, 20) };
}

/** Decide where the ball goes. dx/dz are misses in rim widths (dz<0 short, >0 long). */
export function resolveShot(shot, ref, distance, level) {
  const want = ref.speed * DISTANCES[distance].power;
  const tol = LEVELS[level];
  const p = (shot.speed / want - 1) / tol.power;
  const l = (shot.lean - ref.lean) / tol.lean;
  const err = Math.hypot(p, l);
  const made = err <= 1;
  let reason = 'good';
  if (!made) reason = Math.abs(p) >= Math.abs(l) ? (p < 0 ? 'short' : 'long') : (l < 0 ? 'left' : 'right');
  return { made, swish: err < 0.45, err, reason, dx: clamp(l, -2.2, 2.2) * 0.42, dz: clamp(p, -2.2, 2.2), power: shot.speed / ref.speed };
}

/** Form notes, worst first. Each check is about one habit a coach would name. */
export function formScore(shot, held, elbow = shot.elbow) {
  const parts = [
    { key: 'elbow', ok: elbow >= 152, tip: '手肘再伸直一點', good: '手肘有伸直' },
    { key: 'knee', ok: shot.knee <= 160, tip: '膝蓋先蹲再出手', good: '有用到腿的力量' },
    { key: 'line', ok: Math.abs(shot.lean) <= 15, tip: '前臂對準籃框', good: '出手方向很正' },
    { key: 'follow', ok: held, tip: '出手後手停在空中', good: '跟進動作漂亮' },
  ];
  return { score: parts.filter((x) => x.ok).length * 25, parts, tip: parts.find((x) => !x.ok)?.tip ?? null };
}
